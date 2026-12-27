import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { seedCommunities } from "../scripts/pilot-seed";
import { registerAgentAccount } from "@/lib/auth/service";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
import { renterConsent } from "@/lib/consent";
import {
  createClientRecord,
  createTourRecord,
  listLeads,
  updateTourRecord,
} from "@/lib/services/crm";
import { createCommissionRecord } from "@/lib/services/commissions";
import { upsertPropertyLocatorNotes } from "@/lib/services/properties";
import {
  commissionCreateSchema,
  tourCreateSchema,
  tourPassportUpdateSchema,
} from "@/lib/validations/schemas";

const account = (slug: string) =>
  registerAgentAccount(
    {
      fullName: slug + " Locator",
      agentSlug: slug,
      email: slug + "@example.invalid",
      password: randomBytes(24).toString("hex"),
    },
    { skipCookie: true },
  );
type Account = Awaited<ReturnType<typeof account>>;
let owner: Account, other: Account, admin: Account;
let client: string, phone: string, escort: string, independent: string;
const as = (user: Account, sql: string, args: unknown[] = []) =>
  withTenantDb(user.authUserId, (tx) => tx.query(sql, args));
const anon = (sql: string, args: unknown[] = []) =>
  withAnonDb((tx) => tx.query(sql, args));
const next = () => new Date(Date.now() + 86400000).toISOString();

beforeAll(async () => {
  vi.stubEnv("PAI_TEST_DB_URI", "memory://");
  owner = await account("one");
  other = await account("two");
  admin = await account("inventory");
  const db = await getPgDatabase();
  await db.query("insert into intake.admins values($1)", [admin.authUserId]);
  [phone, escort, independent] = await seedCommunities(admin.authUserId);
  client = (
    await createClientRecord(owner.authUserId, owner.profile.id, {
      full_name: "First Renter",
    })
  ).id;
});
afterAll(async () => {
  await resetPgDatabaseForTests();
  vi.unstubAllEnvs();
});

it("forces RLS and keeps catalog changes with reviewers and notes with their author", async () => {
  const db = await getPgDatabase();
  const roles =
    await db.query(`select relname from pg_class where relnamespace='public'::regnamespace
    and relkind='r' and relname<>'_schema_migrations' and (not relrowsecurity or not relforcerowsecurity)`);
  expect(roles.rows).toEqual([]);
  const update =
    "update public.properties set phone='214-555-0198' where id=$1 returning id";
  expect((await as(owner, update, [phone])).rows).toHaveLength(0);
  expect((await as(admin, update, [phone])).rows).toHaveLength(1);
  expect(
    (
      await as(
        other,
        "update public.floor_plans set pricing_min=1 where property_id=$1 returning id",
        [phone],
      )
    ).rows,
  ).toHaveLength(0);
  for (const [table, cols, values] of [
    [
      "properties",
      "property_name,slug,address,city,postal_code",
      "'Fixture','fixture','1 Example','Dallas','75201'",
    ],
    [
      "floor_plans",
      "property_id,floor_plan_name,bedrooms,bathrooms",
      "$1,'A2',2,2",
    ],
    ["property_pricing", "property_id,minimum_price", "$1,1"],
    [
      "property_sources",
      "property_id,source_name,source_type",
      "$1,'Test','LEASING_OFFICE'",
    ],
  ])
    await expect(
      as(
        other,
        `insert into public.${table} (${cols}) values (${values})`,
        values.includes("$1") ? [phone] : [],
      ),
    ).rejects.toThrow(/row-level security/i);
  await upsertPropertyLocatorNotes(owner.authUserId, phone, {
    send_commission_pct: 75,
    guest_card_rules: "alpha only",
  });
  await upsertPropertyLocatorNotes(other.authUserId, phone, {
    send_commission_pct: 25,
    guest_card_rules: "bravo only",
  });
  expect(
    (await as(owner, "select guest_card_rules from property_locator_notes"))
      .rows,
  ).toEqual([{ guest_card_rules: "alpha only" }]);
  expect(
    (
      await as(
        other,
        "update property_locator_notes set send_commission_pct=0 where agent_id=$1 returning id",
        [owner.profile.id],
      )
    ).rows,
  ).toEqual([]);
  await expect(
    as(
      other,
      "insert into property_locator_notes(agent_id,property_id) values($1,$2)",
      [owner.profile.id, escort],
    ),
  ).rejects.toThrow(/row-level security/i);
  for (const table of [
    "property_locator_notes",
    "commissions",
    "leads",
    "clients",
    "tours",
    "private.local_sessions",
    "_schema_migrations",
  ]) {
    await expect(anon("select * from " + table)).rejects.toThrow(
      /permission denied/i,
    );
  }
  await expect(anon("select public.pilot_referral_rules()")).rejects.toThrow();
});

it("rejects cross-account client references and fabricated or rewritten consent receipts", async () => {
  expect((await listLeads(owner.authUserId))[0].consent_status).toBe("PENDING");
  for (const [table, extra, values] of [
    ["searches", ",search_name,search_criteria", ",'Test','{}'"],
    ["leads", ",source", ",'MANUAL'"],
    ["renter_preferences", "", ""],
    [
      "comparisons",
      ",title,share_token",
      ",'Test','test-only-synthetic-token'",
    ],
    ["tours", ",scheduled_at,property_id", ",now(),$3"],
  ]) {
    await expect(
      as(
        other,
        `insert into ${table}(agent_id,client_id${extra}) values($1,$2${values})`,
        [other.profile.id, client, ...(table === "tours" ? [phone] : [])],
      ),
    ).rejects.toThrow(/row-level security/i);
  }
  const submit = (
    yes: boolean,
    copy: string,
    transcript: string | null = null,
  ) =>
    anon(
      `select public.capture_public_concierge_lead(
    'one','Test Name','case@example.invalid',null,$1,$2,'{}','summary',$3,'[]') as payload`,
      [yes, copy, transcript],
    );
  await expect(submit(false, renterConsent(false))).rejects.toThrow(/consent/);
  await expect(
    submit(true, "Arbitrary client supplied agreement"),
  ).rejects.toThrow(/consent/);
  await expect(
    submit(true, renterConsent(false), "Transcript"),
  ).rejects.toThrow(/consent/);
  await submit(true, renterConsent(true), "Transcript");
  expect(
    (
      await as(
        owner,
        "select consent_text,consent_status from leads where source='RENTER_CONCIERGE'",
      )
    ).rows,
  ).toEqual([{ consent_text: renterConsent(true), consent_status: "GRANTED" }]);
  await expect(
    as(owner, "update leads set consent_text='rewrite'"),
  ).rejects.toThrow(/permission denied/i);
  await expect(
    as(
      owner,
      "insert into leads(agent_id,client_id,source,consent_status) values($1,$2,'MANUAL','GRANTED')",
      [owner.profile.id, client],
    ),
  ).rejects.toThrow(/row-level security/i);
  expect((await as(other, "select * from leads")).rows).toEqual([]);
});

it("requires property evidence, keeps canceled visits visible and rejects public administration", async () => {
  const input = { client_id: client, property_id: phone, scheduled_at: next() };
  expect(tourCreateSchema.parse(input).status).toBe("REQUESTED");
  expect(
    tourCreateSchema.safeParse({ ...input, status: "CONFIRMED" }).success,
  ).toBe(false);
  await expect(
    createTourRecord(owner.authUserId, owner.profile.id, {
      ...input,
      scheduled_at: "2000-01-01T15:00:00Z",
    }),
  ).rejects.toThrow(/today/);
  const tour = await createTourRecord(
    owner.authUserId,
    owner.profile.id,
    input,
  );
  expect(tour.status).toBe("REQUESTED");
  const confirm =
    "update tours set status='CONFIRMED',confirmation_note=$2,referral_method='SEND' where id=$1";
  await expect(as(owner, confirm, [tour.id, null])).rejects.toThrow(
    /confirmation/,
  );
  await expect(as(owner, confirm, [tour.id, "Phone evidence"])).rejects.toThrow(
    /guest card/,
  );
  await as(
    owner,
    "update tours set guest_card_registered=true,guest_card_confirmation_note='PRIVATE CARD' where id=$1",
    [tour.id],
  );
  await as(owner, confirm, [tour.id, "PRIVATE CALL"]);
  const read = () =>
    anon("select public.get_public_tour_passport_by_token($1) p", [
      tour.passport_token,
    ]);
  expect(JSON.stringify((await read()).rows)).not.toMatch(
    /PRIVATE|guest_card|leasing_contact|confirmed_at|referral_method|confirmation_note/,
  );
  expect(
    tourPassportUpdateSchema.safeParse({
      guest_card_confirmed: true,
      post_tour_rating: 4,
    }).success,
  ).toBe(false);
  await expect(
    anon("select public.submit_public_tour_passport_update($1,false,5,null)", [
      tour.passport_token,
    ]),
  ).rejects.toThrow();
  await expect(
    as(owner, "update tours set status='COMPLETED' where id=$1", [tour.id]),
  ).rejects.toThrow(/appointment starts/);
  await expect(
    as(
      owner,
      "update tours set scheduled_at=scheduled_at+interval '2 hours' where id=$1",
      [tour.id],
    ),
  ).rejects.toThrow(/fresh/);
  await updateTourRecord(owner.authUserId, tour.id, {
    status: "REQUESTED",
    scheduled_at: next(),
  });
  expect((await read()).rows[0].p).toMatchObject({ status: "REQUESTED" });
  const history =
    "select content from interactions where content like '%CONFIRMED → REQUESTED%PRIVATE CALL%'";
  expect((await as(owner, history)).rows).toHaveLength(1);
  expect((await as(other, history)).rows).toHaveLength(0);
  expect(JSON.stringify((await read()).rows)).not.toMatch(/PRIVATE/);
  await updateTourRecord(owner.authUserId, tour.id, { status: "CANCELLED" });
  expect((await read()).rows[0].p).toMatchObject({ status: "CANCELLED" });
  await expect(as(owner, confirm, [tour.id, "Previous call"])).rejects.toThrow(
    /cancellation/,
  );
  expect(
    (await listLeads(owner.authUserId)).find((l) => l.client_id === client)
      ?.tourStatus,
  ).toBe("CANCELLED");
});

it("limits attribution to the approved method, including direct writes, and separates commissions", async () => {
  for (const property of [escort, independent]) {
    const t = await createTourRecord(owner.authUserId, owner.profile.id, {
      client_id: client,
      property_id: property,
      scheduled_at: next(),
    });
    const confirm = {
      status: "CONFIRMED" as const,
      scheduled_at: new Date().toISOString(),
      confirmation_note: "Office confirmed",
    };
    await expect(
      updateTourRecord(owner.authUserId, t.id, {
        ...confirm,
        referral_method: "SEND",
      }),
    ).rejects.toThrow(/escort|referral/i);
    const method = property === escort ? "ESCORT" : null;
    await updateTourRecord(owner.authUserId, t.id, {
      ...confirm,
      referral_method: method,
    });
    await updateTourRecord(owner.authUserId, t.id, { status: "COMPLETED" });
    const deal = {
      client_id: client,
      property_id: property,
      tour_id: t.id,
      monthly_rent: 1550,
      commission_pct: 100,
      referral_type: "ESCORT" as const,
    };
    await expect(
      createCommissionRecord(owner.authUserId, owner.profile.id, {
        ...deal,
        tour_id: null,
      }),
    ).rejects.toThrow(/completed tour/);
    if (method) {
      const c = await createCommissionRecord(
        owner.authUserId,
        owner.profile.id,
        deal,
      );
      expect(c.agent_net_amount).toBe(1240);
      expect((await as(other, "select * from commissions")).rows).toEqual([]);
      expect(
        (
          await as(
            other,
            "update commissions set status='PAID' where id=$1 returning id",
            [c.id],
          )
        ).rows,
      ).toEqual([]);
      await expect(
        as(owner, "update commissions set referral_type='SEND' where id=$1", [
          c.id,
        ]),
      ).rejects.toThrow(/origin/);
    } else {
      await expect(
        createCommissionRecord(owner.authUserId, owner.profile.id, deal),
      ).rejects.toThrow(/approved referral/);
    }
  }
  expect(
    (await listLeads(owner.authUserId)).find((l) => l.client_id === client)
      ?.tours,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: "CANCELLED" }),
      expect.objectContaining({ status: "COMPLETED" }),
    ]),
  );
});

it("validates linked and external lease amounts, dates and origin", () => {
  const deal = {
    monthly_rent: 1500,
    commission_pct: 75,
    move_in_date: "2027-01-01",
    lease_end_date: "2028-01-01",
  };
  expect(commissionCreateSchema.safeParse(deal).success).toBe(true);
  for (const changes of [
    { client_id: client },
    { property_id: phone },
    { commission_pct: 0 },
    { lease_end_date: "2026-12-31" },
  ]) {
    expect(
      commissionCreateSchema.safeParse({ ...deal, ...changes }).success,
    ).toBe(false);
  }
});
