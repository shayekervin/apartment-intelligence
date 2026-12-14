import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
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
    withTenantDb(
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
  await expect(call(q)).rejects.toThrow();
  expect(await real()).toHaveLength(0);
  await expect(call({...grant,expiry:"2020-01-01T00:00:00Z"})).rejects.toThrow();
  await call(grant);
  await call({ ...q, layout: "A2", baths: 2, rent: 1800 });
  expect(await real({ ...criteria, bathroom_count: 2 })).toHaveLength(0);
  const active = await real();
  expect(active).toHaveLength(1);
  expect(active[0].floor_plans).toHaveLength(1);
  expect(JSON.stringify(active)).not.toContain("private evidence");
  expect(
    evaluateDeterministicMatches(criteria, active)[0].hard_requirement_passed,
  ).toBe(true);
  expect((await call({ op: "list" }))[0].plans).toBe(2);
  await db.exec(
    "update intake.plan_checks set checked=now()-interval '8 days'",
  );
  expect(await real()).toHaveLength(0);
  await call({ ...q, rent: 1450 });
  expect((await real())[0].min_rent).toBe(1450);
  await db.exec("update intake.independent_directory_release set withheld_at=now()");
  expect(await real()).toHaveLength(0);
  await db.exec("update intake.independent_directory_release set withheld_at=null");
  expect(await real()).toHaveLength(1);
  await call({ op: "revoke", site: q.site });
  expect(await real()).toHaveLength(0);
});
