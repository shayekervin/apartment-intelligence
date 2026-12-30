import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";
import { registerAgentAccount } from "@/lib/auth/service";
import { createComparisonReportRecord, getPublicComparisonByShareToken } from "@/lib/services/comparisons";
import {
  createClientRecord, createTourRecord, getPublicTourPassportByToken,
  submitPublicTourPassportUpdate,
} from "@/lib/services/crm";
import { POST } from "@/app/api/tours/[passportToken]/passport/route";
import { seedSharedProperty } from "./helpers/system-fixtures";

const migration = "supabase/migrations/20261229010000_public_rights_and_passport.sql";
let propertyId: string;
let agent: Awaited<ReturnType<typeof registerAgentAccount>>;
let slot = 0;

beforeAll(async () => {
  vi.stubEnv("PAI_TEST_DB_URI", "memory://");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  await resetPgDatabaseForTests();
  agent = await registerAgentAccount({
    fullName: "Passport Agent", email: "passport@security.test", password: "PassportPassword123!",
  }, { skipCookie: true });
  propertyId = (await seedSharedProperty(agent.authUserId, {
    property_name: "Passport Test Court", address: "10 Fixture St", city: "Dallas", postal_code: "75201",
  })).id;
  const pg = await getPgDatabase();
  const run = randomUUID();
  const observation = randomUUID();
  await pg.query("INSERT INTO intake.runs(id,provider) VALUES($1,'direct')", [run]);
  await pg.query(`INSERT INTO intake.observations
    (id,run_id,provider,external_id,original,mapped,property_id,observed,state)
    VALUES($1,$2,'direct','passport-fixture','{}','{}',$3,now(),'linked')`, [observation, run, propertyId]);
  await pg.query(`INSERT INTO intake.facts(property_id,scope,field,val,observation,priority,confidence,observed)
    SELECT id,'identity','property_name',to_jsonb(property_name),$2,90,90,now()
    FROM public.properties WHERE id=$1`, [propertyId, observation]);
  await pg.exec(`INSERT INTO public.source_rights
    (source,field_group,can_store,can_locator_view,can_renter_display,evidence_ref)
    VALUES('direct','identity',true,true,true,'test-only permission')`);
});

beforeEach(async () => {
  const pg = await getPgDatabase();
  await pg.exec(`UPDATE intake.providers SET enabled=true,process_ok=true,store_ok=true,
    permanent_ok=true,display_ok=true,evidence='test-only permission',expires_at=null WHERE code='direct';
    UPDATE public.source_rights SET can_renter_display=true WHERE source='direct' AND field_group='identity';`);
  await pg.query("UPDATE public.properties SET property_status='ACTIVE' WHERE id=$1", [propertyId]);
});

afterAll(async () => {
  await resetPgDatabaseForTests();
  vi.unstubAllEnvs();
});

async function fixture() {
  const client = await createClientRecord(agent.authUserId, agent.profile.id, { full_name: "Passport Renter" });
  const tour = await createTourRecord(agent.authUserId, agent.profile.id, {
    client_id: client.id, property_id: propertyId,
    scheduled_at: new Date(Date.UTC(2099, 2, 1, 15 + slot++)).toISOString(),
  });
  return { client, tour, token: tour.passport_token! };
}

async function interactions(clientId: string) {
  return withTenantDb(agent.authUserId, async tx => (await tx.query(
    "SELECT * FROM public.interactions WHERE client_id=$1 ORDER BY created_at,id", [clientId],
  )).rows);
}

async function post(token: string, body: unknown) {
  return POST(new Request("http://localhost/api/tours/token/passport", {
    method: "POST", headers: { "content-type": "application/json", "x-real-ip": "192.0.2.75" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ passportToken: token }) });
}

it("local public comparison hydration enforces provider rights and active-property RLS", async () => {
  const { client } = await fixture();
  const comparison = await createComparisonReportRecord(agent.authUserId, agent.profile.id, {
    client_id: client.id, title: "Public rights", status: "SHARED", properties: [{ property_id: propertyId }],
  });
  const read = () => getPublicComparisonByShareToken(comparison.share_token);
  expect((await read())?.items.map(i => i.property.id)).toEqual([propertyId]);
  const pg = await getPgDatabase();
  await pg.exec("UPDATE public.source_rights SET can_renter_display=false WHERE source='direct' AND field_group='identity'");
  expect((await read())?.items).toEqual([]);
  // Locator permission is still valid: this specifically exercises the anon boundary.
  expect((await withTenantDb(agent.authUserId, tx => tx.query("SELECT id FROM public.properties WHERE id=$1", [propertyId]))).rows).toHaveLength(1);
  await pg.exec("UPDATE public.source_rights SET can_renter_display=true WHERE source='direct' AND field_group='identity'");
  expect((await read())?.items).toHaveLength(1);
  await pg.query("UPDATE public.properties SET property_status='INACTIVE' WHERE id=$1", [propertyId]);
  expect((await read())?.items).toEqual([]);
});

it("hides the passport immediately when renter rights or provider display permission are revoked", async () => {
  const { token } = await fixture();
  expect((await getPublicTourPassportByToken(token))?.property.id).toBe(propertyId);
  const pg = await getPgDatabase();
  await pg.exec("UPDATE public.source_rights SET can_renter_display=false WHERE source='direct' AND field_group='identity'");
  expect(await getPublicTourPassportByToken(token)).toBeNull();
  // The write RPC must not return a property that the read RPC hides either.
  const result = await withAnonDb(tx => tx.query("SELECT public.submit_public_tour_passport_update($1,true,4,'Good') AS payload", [token]));
  expect(result.rows).toEqual([{ payload: null }]);
  await pg.exec("UPDATE public.source_rights SET can_renter_display=true WHERE source='direct' AND field_group='identity'");
  expect(await getPublicTourPassportByToken(token)).not.toBeNull();
  await pg.exec("UPDATE intake.providers SET display_ok=false WHERE code='direct'");
  expect(await getPublicTourPassportByToken(token)).toBeNull();
});

it("omits agent id on both read and update responses while preserving public branding", async () => {
  const { token } = await fixture();
  for (const passport of [await getPublicTourPassportByToken(token), await submitPublicTourPassportUpdate(token, { post_tour_rating: 5 })]) {
    expect(passport?.agent).not.toHaveProperty("id");
    expect(passport?.agent.full_name).toBe("Passport Agent");
    expect(JSON.stringify(passport)).not.toContain(agent.profile.id);
    expect(passport?.property.id).toBe(propertyId);
  }
});

it("rejects CANCELLED tours through the RPC and POST without changing data or interactions", async () => {
  const { token, tour, client } = await fixture();
  const pg = await getPgDatabase();
  await pg.query("UPDATE public.tours SET status='CANCELLED' WHERE id=$1", [tour.id]);
  const before = (await pg.query("SELECT * FROM public.tours WHERE id=$1", [tour.id])).rows;
  const timeline = await interactions(client.id);
  await expect(submitPublicTourPassportUpdate(token, { guest_card_confirmed: true, post_tour_rating: 5 })).rejects.toThrow(/cancelled/i);
  const response = await post(token, { post_tour_feedback: "Should not save" });
  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/cancelled/i);
  expect((await pg.query("SELECT * FROM public.tours WHERE id=$1", [tour.id])).rows).toEqual(before);
  expect(await interactions(client.id)).toEqual(timeline);
});

it("guest card confirmation cannot revert, including when a false submission changes feedback", async () => {
  const { token } = await fixture();
  const first = await submitPublicTourPassportUpdate(token, { guest_card_confirmed: true });
  for (const input of [{ guest_card_confirmed: false }, { guest_card_confirmed: false, post_tour_rating: 3 }, {}]) {
    const passport = await submitPublicTourPassportUpdate(token, input);
    expect(passport.guest_card_registered).toBe(true);
    expect(passport.guest_card_confirmation_note).toBe(first.guest_card_confirmation_note);
  }
});

it("empty and repeated POSTs do not multiply interactions; changed bodies are throttled without losing feedback", async () => {
  const { token, client } = await fixture();
  const baseline = (await interactions(client.id)).length;
  await submitPublicTourPassportUpdate(token, {});
  await submitPublicTourPassportUpdate(token, { guest_card_confirmed: false, post_tour_feedback: "  " });
  expect(await interactions(client.id)).toHaveLength(baseline);
  const body = { guest_card_confirmed: true, post_tour_rating: 4, post_tour_feedback: "Nice visit" };
  expect((await post(token, body)).status).toBe(200);
  const responses = await Promise.all(Array.from({ length: 8 }, () => post(token, body)));
  expect(responses.map(r => r.status)).toEqual(Array(8).fill(200));
  // PGlite serializes local calls; hosted lock contention needs a PostgreSQL preview check.
  await Promise.all(Array.from({ length: 8 }, (_, i) => submitPublicTourPassportUpdate(token, { post_tour_feedback: `Revision ${i}` })));
  expect((await getPublicTourPassportByToken(token))?.post_tour_feedback).toBe("Revision 7");
  expect(await interactions(client.id)).toHaveLength(baseline + 1);
  const pg = await getPgDatabase();
  await pg.query("UPDATE public.interactions SET created_at=now()-interval '2 minutes' WHERE client_id=$1", [client.id]);
  // An identical retry remains a no-op after the throttle expires.
  await submitPublicTourPassportUpdate(token, { post_tour_feedback: "Revision 7" });
  expect(await interactions(client.id)).toHaveLength(baseline + 1);
  await submitPublicTourPassportUpdate(token, { post_tour_feedback: "Later update" });
  expect(await interactions(client.id)).toHaveLength(baseline + 2);
});

it("shares the throttle across a client's tours but not across clients", async () => {
  const first = await fixture();
  const second = await createTourRecord(agent.authUserId, agent.profile.id, {
    client_id: first.client.id, property_id: propertyId, scheduled_at: "2099-03-02T15:00:00Z",
  });
  const other = await fixture();
  const baseline = (await interactions(first.client.id)).length;
  const otherBaseline = (await interactions(other.client.id)).length;
  await Promise.all([first.token, second.passport_token!, other.token].map(token =>
    submitPublicTourPassportUpdate(token, { post_tour_rating: 5 })));
  expect(await interactions(first.client.id)).toHaveLength(baseline + 1);
  expect(await interactions(other.client.id)).toHaveLength(otherBaseline + 1);
});

it("changes only the two RPC bodies, preserves their response shapes except agent.id, and preserves all policies/grants", async () => {
  const { token } = await fixture();
  const pg = await getPgDatabase();
  const original = readFileSync("supabase/migrations/0007_locator_advantage_v2.sql", "utf8");
  const names = ["get_public_tour_passport_by_token", "submit_public_tour_passport_update"];
  // Restore only the original bodies (not the old grants), then exercise the migration.
  for (const name of names) {
    const start = original.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
    await pg.exec(original.slice(start, original.indexOf(`REVOKE ALL ON FUNCTION public.${name}`, start)));
  }
  const beforePayload = await getPublicTourPassportByToken(token);
  const snapshot = async () => ({
    functions: (await pg.query(`SELECT CASE WHEN n.nspname='public' AND p.proname=ANY($1)
      THEN (to_jsonb(p)-'prosrc'-'proargdefaults') ||
        jsonb_build_object('proargdefaults',pg_get_expr(p.proargdefaults,0))
      ELSE to_jsonb(p) END AS definition
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('public','private','intake') ORDER BY p.oid`, [names])).rows,
    policies: (await pg.query("SELECT * FROM pg_policy ORDER BY oid")).rows,
    relations: (await pg.query("SELECT oid,relacl,relrowsecurity,relforcerowsecurity FROM pg_class ORDER BY oid")).rows,
    columns: (await pg.query("SELECT attrelid,attnum,attacl FROM pg_attribute WHERE attacl IS NOT NULL ORDER BY attrelid,attnum")).rows,
    schemas: (await pg.query("SELECT oid,nspacl FROM pg_namespace ORDER BY oid")).rows,
  });
  try {
    const before = await snapshot();
    await pg.exec(readFileSync(migration, "utf8"));
    expect(await snapshot()).toEqual(before);
    const expected = JSON.parse(JSON.stringify(beforePayload));
    delete expected.agent.id;
    expect(await getPublicTourPassportByToken(token)).toEqual(expected);
  } finally {
    await pg.exec(readFileSync(migration, "utf8"));
  }
});

it("suppresses expression with no staging row and with unmapped, pre-backfill, A and C rows on comparisons and tour passports", async () => {
  const pg = await getPgDatabase();
  const { client, token } = await fixture();
  await pg.exec(`
    -- Simulate a live media column as well as photos stored on older snapshots.
    alter table public.properties add column if not exists photos jsonb;
    alter table public.floor_plans add column if not exists artwork_url text;
  `);
  await pg.query(`update public.properties set
    description='Copied marketing description', photos='["Copied live photo"]' where id=$1`, [propertyId]);
  await pg.query(`insert into public.floor_plans(property_id,floor_plan_name,bedrooms,bathrooms,pricing_min,availability_status,artwork_url)
    values ($1,'Copied plan title',2,1,1725,'AVAILABLE','Copied artwork')`, [propertyId]);
  await pg.query(`update public.property_sources set source_name='Copied name',
    verification_notes='Copied notes' where property_id=$1`, [propertyId]);
  await pg.query(`insert into public.property_pricing(property_id,minimum_price,special_offer)
    values ($1,1725,'Copied special')`, [propertyId]);
  const report = await createComparisonReportRecord(agent.authUserId, agent.profile.id, {
    client_id: client.id, title: "Link test", status: "SHARED", properties: [{ property_id: propertyId }],
  });
  const locator = {
    agent_notes: "Ask for a courtyard unit", pros: ["Near transit"], cons: ["Limited parking"],
    estimated_monthly_note: "Estimate includes parking", verified_move_in_fees_note: "Deposit confirmed",
  };
  await pg.query(`update public.comparison_properties set
    agent_notes=$2, pros=$3, cons=$4, estimated_monthly_note=$5, verified_move_in_fees_note=$6,
    shared_snapshot = jsonb_set(shared_snapshot, '{floor_plans,0,artwork_url}', '"Copied snapshot artwork"') || '{"photos":["Copied image"],"description":"Copied prose","active_special":"Copied deal"}'::jsonb
    where comparison_id=$1`, [report.id, locator.agent_notes, locator.pros, locator.cons,
      locator.estimated_monthly_note, locator.verified_move_in_fees_note]);
  async function expectFactsOnly() {
    const item = (await getPublicComparisonByShareToken(report.share_token))?.items[0];
    expect(item).toMatchObject(locator);
    expect(item?.property.property_name).toBe("Passport Test Court");
    expect(item?.property.floor_plans[0]).toMatchObject({ bedrooms: 2, bathrooms: 1, pricing_min: 1725 });
    expect(item?.shared_snapshot?.floor_plans[0]).toMatchObject({ bedrooms: 2, bathrooms: 1, pricing_min: 1725 });
    expect(item?.property.description).toBeNull();
    expect(item?.property).not.toHaveProperty("photos");
    expect(item?.shared_snapshot).not.toHaveProperty("photos");
    expect(item?.property.sources[0].verification_notes).toBeNull();
    expect(item?.property.active_special).toBeNull();
    expect(item?.property.pricing_records[0].special_offer).toBeNull();
    expect(JSON.stringify(item)).not.toContain("Copied");
    const passport = await getPublicTourPassportByToken(token);
    expect(passport?.property.property_name).toBe("Passport Test Court");
    expect(passport?.property).not.toHaveProperty("description");
    expect(passport?.property).not.toHaveProperty("photos");
    expect(JSON.stringify(passport)).not.toContain("Copied");
  }
  // Exercise an existing share before any staging identity exists, even by address.
  expect((await pg.query("select 1 from intake.official_community_staging where site_key='75201:10fixturest'")).rows).toHaveLength(0);
  const raw = await withAnonDb(async tx => (await tx.query(
    "select public.get_public_comparison_by_token($1)->'raw_items'->0 as item", [report.share_token]
  )).rows[0].item);
  expect(raw).toMatchObject({ ...locator, expression_blocked: true });
  expect(JSON.stringify(raw)).not.toContain("Copied");
  await expectFactsOnly();

  await pg.exec(`
    insert into intake.official_community_staging
      (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
    values ('75201:10fixturest','Passport Test Court','10 Fixture St','Dallas','TX','75201',
      '+12145550100','https://other.invalid','Test','https://cortland.com','official_community_website',
      current_date,'published leasing contact; not phone-confirmed');
    insert into intake.independent_directory_release(site_key,batch) values ('75201:10fixturest','link-test');
    insert into intake.directory_fact_evidence(site_key,fact,value,verification_url,access_review_url,verified_on,basis,decision_note)
      select s.site_key,f,v,'https://other.invalid/check','https://other.invalid/review',current_date,
        'independent_public_source','Independent test evidence'
      from intake.official_community_staging s cross join lateral
      (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v)
      where site_key='75201:10fixturest';
  `);
  await pg.query("update public.properties set directory_site_key='75201:10fixturest' where id=$1", [propertyId]);
  for (const [host, tier] of [["cortland.com", "A"], ["www.greystar.com", "C"], ["unmapped.invalid", null]]) {
    const updated = await pg.query(`update intake.official_community_staging
      set source_url=$1, expression_blocked=false where site_key='75201:10fixturest'
      returning source_tier, expression_blocked`, ["https://" + host]);
    expect(updated.rows).toEqual([{ source_tier: tier, expression_blocked: true }]);
    await expectFactsOnly();
  }
  await pg.exec(`
    alter table intake.official_community_staging disable trigger classify_directory_source;
    update intake.official_community_staging set expression_blocked=null where site_key='75201:10fixturest';
    alter table intake.official_community_staging enable trigger classify_directory_source;
  `);
  await expectFactsOnly();
  // Inventory created before directory identity imports has no explicit key.
  await pg.query("update public.properties set directory_site_key=null where id=$1", [propertyId]);
  const legacy = (await getPublicComparisonByShareToken(report.share_token))?.items[0];
  expect(legacy?.property.property_name).toBe("Passport Test Court");
  expect(JSON.stringify(legacy)).not.toContain("Copied");
  expect((await pg.query<{description: string}>("select description from public.properties where id=$1", [propertyId])).rows[0].description)
    .toBe("Copied marketing description");
});
