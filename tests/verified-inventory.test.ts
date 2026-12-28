import { withSystemActor } from "./helpers/system-fixtures";
import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
import { renterChoice } from "@/lib/services/renter-choices";
import { capturePublicConciergeLead } from "@/lib/services/concierge";
import { searchProperties } from "@/lib/services/ai-locator";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
afterAll(resetPgDatabaseForTests);
it("admits only authorized, current, same-plan inventory and honors withdrawal", async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const db = await getPgDatabase(),
    uid = randomUUID();
  await db.query(
    "insert into auth.users(id,email,encrypted_password) values($1,'example@example.invalid','x')",
    [uid],
  );
  await db.query("insert into intake.admins values($1)", [uid]);
  await db.exec(`insert into intake.official_community_staging values ('75201:10testst','Example Court','10 Test Street','Dallas','TX','75201','+12145550100','https://example.invalid','Test','https://example.invalid','official_community_website',current_date,'published leasing contact; not phone-confirmed','held');
 insert into intake.independent_directory_release(site_key,batch) values ('75201:10testst','test');
 insert into intake.directory_fact_evidence select site_key,f,v,'https://example.invalid','https://example.invalid',current_date,'express_grant','Test evidence' from intake.official_community_staging cross join lateral (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v);`);
  const call = (q: object, user = uid) =>
    (user === uid ? withSystemActor : withTenantDb)(
      user,
      async (tx) =>
        (
          await tx.query<{ v: any }>(
            "select public.inventory_review($1::jsonb) v",
            [JSON.stringify(q)],
          )
        ).rows[0].v,
    );
  const criteria = {
    preferred_cities: ["Dallas"],
    preferred_neighborhoods: [],
    commute_destination: null,
    maximum_commute_minutes: null,
    budget_min: null,
    budget_max: 1500,
    bedroom_count: 1,
    bathroom_count: 1,
    amenities: [],
    pet_requirements: null,
    parking_requirements: null,
    lifestyle_preferences: null,
    move_in_date: null,
    additional_requirements: null,
  };
  const real = async (c = criteria) =>
    (await searchProperties(c)).filter((p) => !p.is_demo_seed);
  const q = {
    op: "verify",
    site: "75201:10testst",
    name: "Example Court",
    street: "10 Test Street",
    confirmed: true,
    layout: "A1",
    beds: 1,
    baths: 1,
    rent: 1400,
  };
  const grant = {
    ...q,
    reference: "private evidence for test only",
    expiry: new Date(Date.now() + 86400000).toISOString(),
  };
  await expect(
    withAnonDb((tx) => tx.query("select public.inventory_review('{}')")),
  ).rejects.toThrow();
  await expect(call(grant, randomUUID())).rejects.toThrow();
  await expect(withTenantDb(uid, tx => tx.query("select public.inventory_review($1)", [grant])))
    .rejects.toThrow(/permission denied/);
  await expect(call(q)).rejects.toThrow();
  expect(await real()).toHaveLength(0);
  await expect(
    call({ ...grant, expiry: "2020-01-01T00:00:00Z" }),
  ).rejects.toThrow();
  await call(grant);
  const history = async () => (await db.query<{
    id: string; payload: { pricing_min: number }; superseded_by: string | null;
  }>(`select o.id,o.payload,o.superseded_by from public.fact_observation o
    join public.properties p on p.id=o.community_id
    where p.property_name='Example Court' and o.payload->>'floor_plan_name'='A1'
    order by o.confirmed_at,o.id`)).rows;
  const firstObservation = (await history())[0];
  await call({ ...q, layout: "A2", baths: 2, rent: 1800 });
  expect(await real({ ...criteria, bathroom_count: 2 })).toHaveLength(0);
  const active = await real();
  expect(active).toHaveLength(1);
  expect(active[0].floor_plans).toHaveLength(1);
  expect(JSON.stringify(active)).not.toContain("private evidence");
  expect(
    evaluateDeterministicMatches(criteria, active)[0].hard_requirement_passed,
  ).toBe(true);
  const choice = renterChoice(
    evaluateDeterministicMatches(criteria, active)[0],
  );
  expect(choice.plans.map((p) => p.rent)).toEqual([1400]);
  expect(choice).not.toHaveProperty("sources");
  expect(choice).not.toHaveProperty("website_url");
  await db.query(
    "insert into public.profiles(auth_user_id,full_name,email,agent_slug) values($1,'Demo','demo@example.invalid','demo')",
    [uid],
  );
  const capture = (ids: string[]) =>
    withAnonDb((tx) =>
      tx.query(
        `select public.capture_public_concierge_lead('demo','Test','test@example.invalid',null,true,'I consent to contact',$1,'summary',null,$2,$3,now()+interval '1 day')`,
        [
          JSON.stringify({ ...criteria, shortlist_ids: ids }),
          JSON.stringify([{ property_id: choice.id, match_score: 90 }]),
          choice.id,
        ],
      ),
    );
  await expect(
    withAnonDb((tx) =>
      tx.query(
        "select intake.capture_public_concierge_lead(null,null,null,null,true,null,null,null,null,null)",
      ),
    ),
  ).rejects.toThrow();
  await expect(capture([choice.id, choice.id])).rejects.toThrow(/unique/);
  await expect(
    capture([choice.id, randomUUID(), randomUUID(), randomUUID()]),
  ).rejects.toThrow(/three/);
  await expect(capture([randomUUID()])).rejects.toThrow(/Inventory changed/);
  await capture([choice.id]);
  expect(
    (await db.query("select shortlist_names from public.leads")).rows,
  ).toEqual([{ shortlist_names: ["Example Court"] }]);
  expect((await db.query("select status from public.clients")).rows).toEqual([
    { status: "New Lead" },
  ]);
  const lead = {
    agentSlug: "demo",
    fullName: "Test",
    email: "test@example.invalid",
    consentGranted: true as const,
    consentText: "I consent to contact",
    criteria: { ...criteria, preferred_cities: ["Unlisted City"] },
  };
  for (const preferredTourDate of [undefined, "2020-01-01", "2099-02-30"]) {
    await expect(
      capturePublicConciergeLead({
        ...lead,
        requestedTourPropertyId: choice.id,
        preferredTourDate,
      }),
    ).rejects.toThrow(/tour date/);
  }
  await expect(
    capturePublicConciergeLead({ ...lead, shortlistIds: [choice.id] }),
  ).rejects.toThrow(/Inventory changed/);
  expect((await capturePublicConciergeLead(lead)).tourId).toBeNull();
  expect((await call({ op: "list" }))[0].plans).toBe(2);
  await db.exec(
    "update intake.plan_checks set checked=now()-interval '8 days'",
  );
  expect(await real()).toHaveLength(0);
  await call({ ...q, rent: 1450 });
  expect((await real())[0].min_rent).toBe(1450);
  const secondObservation = (await history())[1];
  expect((await history())[0]).toEqual({ ...firstObservation, superseded_by: secondObservation.id });
  // A second recheck appends even when the quoted price has not changed.
  await call({ ...q, rent: 1450 });
  const observations = await history();
  expect(observations).toHaveLength(3);
  expect(observations.map((o) => o.payload.pricing_min)).toEqual([1400, 1450, 1450]);
  expect(observations[0]).toEqual({ ...firstObservation, superseded_by: secondObservation.id });
  expect(observations[1]).toEqual({ ...secondObservation, superseded_by: observations[2].id });
  expect(observations[2].superseded_by).toBeNull();
  await db.exec(
    "update intake.independent_directory_release set withheld_at=now()",
  );
  expect(await real()).toHaveLength(0);
  await db.exec(
    "update intake.independent_directory_release set withheld_at=null",
  );
  expect(await real()).toHaveLength(1);
  // A checked floor plan is still ineligible if a provider-derived property
  // fact is not licensed for both renter presentation and AI matching.
  await db.query(`insert into intake.runs(id,provider) values($1,'direct')`, [uid]);
  const feedObservation = randomUUID();
  await db.query(`insert into intake.observations(id,run_id,provider,external_id,observed,original,mapped,property_id,state)
    values($1,$2,'direct','fixture-rights-gate',now(),'{}','{}',$3,'linked')`, [feedObservation,uid,choice.id]);
  await db.query(`insert into intake.facts(property_id,scope,field,val,observation,priority,confidence,observed)
    values($1,'property','amenities','[]',$2,90,85,now())`, [choice.id, feedObservation]);
  await db.exec(`insert into public.source_rights(source,field_group,can_store,can_locator_view,can_renter_display,can_ai_match,evidence_ref)
    values('direct','property',true,true,true,false,'synthetic permission')`);
  expect(await real()).toHaveLength(0);
  await expect(capture([choice.id])).rejects.toThrow(/Inventory changed/);
  await db.exec("update public.source_rights set can_ai_match=true where source='direct' and field_group='property'");
  expect(await real()).toHaveLength(1);
  await db.exec("update public.source_rights set can_renter_display=false where source='direct' and field_group='property'");
  expect(await real()).toHaveLength(0);
  await db.exec("update public.source_rights set can_renter_display=true where source='direct' and field_group='property'");
  await call({ op: "revoke", site: q.site });
  await expect(capture([choice.id])).rejects.toThrow(/Inventory changed/);
  expect(
    (await db.query("select count(*)::int n from public.leads")).rows[0],
  ).toEqual({ n: 2 });
  expect(await real()).toHaveLength(0);
});
