import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { registerAgentAccount } from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests, withTenantDb } from "@/lib/db";
import {
  extractRenterPreferences,
  executeAndPersistAgentSearch,
  searchProperties,
} from "@/lib/services/ai-locator";
import {
  createComparisonReportRecord,
  getPublicComparisonByShareToken,
  submitPublicComparisonFeedback,
} from "@/lib/services/comparisons";
import { createClientRecord } from "@/lib/services/crm";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { upsertPropertyLocatorNotes } from "@/lib/services/properties";
import { renterChoice, renterMatches } from "@/lib/services/renter-choices";
import { seedCommunities } from "../scripts/pilot-seed";

beforeAll(() => {
  vi.stubEnv("PAI_TEST_DB_URI", "memory://");
  vi.stubEnv("PAI_PRIVATE_PILOT", "1");
});
afterAll(async () => {
  await resetPgDatabaseForTests();
  vi.unstubAllEnvs();
});

it("keeps home and work separate and interprets short replies in context", async () => {
  const { preferences, provider } = await extractRenterPreferences(
    "I want to live in Dallas, work in Plano and move in February 5, 2027. 1 bed, 1 bath, $1,400–$1,700.",
  );
  expect(provider).toBe("deterministic-fallback");
  expect(preferences).toMatchObject({
    preferred_cities: ["Dallas"],
    commute_destination: "Plano",
    bedroom_count: 1,
    bathroom_count: 1,
    move_in_date: "2027-02-05",
    budget_min: 1400,
    budget_max: 1700,
  });
  const { preferences: next } = await extractRenterPreferences(
    "1,600",
    preferences,
    [
      {
        role: "assistant",
        content: "What monthly base-rent ceiling should I use?",
      },
    ],
  );
  expect(next).toEqual({ ...preferences, budget_max: 1600 });
  const { preferences: noBeds } = await extractRenterPreferences(
    "Move in 2027-02-01 under $1,500",
    undefined,
    [{ role: "assistant", content: "Which bedroom layout do you want?" }],
  );
  expect(noBeds.bedroom_count).toBeNull();
  expect(noBeds.move_in_date).toBe("2027-02-01");
  expect(noBeds.budget_max).toBe(1500);
});

it("checks one layout at a time, keeps private facts out of reports and closes withdrawn links", async () => {
  const db = await getPgDatabase();
  const account = (name: string) =>
    registerAgentAccount(
      {
        fullName: name,
        password: randomBytes(18).toString("hex"),
        email: name + "@example.invalid",
      },
      { skipCookie: true },
    );
  const admin = await account("Reviewer");
  const agent = await account("Locator");
  await db.query("insert into intake.admins values ($1)", [admin.authUserId]);
  const [first, second] = await seedCommunities(admin.authUserId);
  const client = await createClientRecord(agent.authUserId, agent.profile.id, {
    full_name: "Test renter",
  });
  await expect(
    executeAndPersistAgentSearch(admin.authUserId, admin.profile.id, {
      clientId: client.id,
      rawConversation: "Dallas",
    }),
  ).rejects.toThrow(/client not found/i);
  await upsertPropertyLocatorNotes(agent.authUserId, first, {
    guest_card_rules: "PRIVATE_MARKER",
    send_commission_pct: 75,
  });
  await db.query(
    "update public.property_sources set verification_notes='PRIVATE_MARKER' where property_id=$1",
    [first],
  );
  await db.query(
    `insert into public.floor_plans(property_id,floor_plan_name,bedrooms,bathrooms,pricing_min,availability_status)
    values($1,'Unchecked',1,1,900,'AVAILABLE')`,
    [first],
  );
  const { preferences } = await extractRenterPreferences(
    "Dallas 1 bedroom 1 bath under $1,700, no pets.",
  );
  const matches = await renterMatches(preferences);
  expect(matches).toHaveLength(3);
  expect(matches.map((m) => renterChoice(m).plans[0].rent)).toEqual([
    1450, 1550, 1650,
  ]);
  expect(JSON.stringify(matches.map(renterChoice))).not.toMatch(
    /PRIVATE_MARKER|commission|guest_card|referral_policy/,
  );
  expect(
    await searchProperties({ ...preferences, preferred_cities: ["Plano"] }),
  ).toHaveLength(0);
  const [property] = await searchProperties({}, { propertyIds: [first] });
  const [plan] = property.floor_plans;
  const twoBath = { ...plan, id: "other", bathrooms: 2, pricing_min: 1950 };
  const composite = { ...property, floor_plans: [plan, twoBath] };
  const [mismatch] = evaluateDeterministicMatches(
    { ...preferences, bathroom_count: 2 },
    [composite],
  );
  expect(mismatch.hard_requirement_passed).toBe(false);
  expect(mismatch.matching_floor_plans).toEqual([]);
  expect(mismatch.match_explanation).not.toContain("1,450");
  const [petFree] = evaluateDeterministicMatches(preferences, [
    { ...composite, pet_policy: "No pets" },
  ]);
  expect(petFree.hard_requirement_passed).toBe(true);
  expect(petFree.matching_floor_plans).toEqual([plan]);

  const create = () =>
    createComparisonReportRecord(agent.authUserId, agent.profile.id, {
      title: "Fictional Dallas choices",
      client_id: client.id,
      properties: [{ property_id: first }, { property_id: second }],
    });
  const report = await create();
  const read = () => getPublicComparisonByShareToken(report.share_token);
  const original = await read();
  expect(
    original?.items[0].property.floor_plans.map((f) => f.floor_plan_name),
  ).toEqual(["A1"]);
  expect(JSON.stringify(original)).not.toMatch(
    /PRIVATE_MARKER|commission|guest_card|referral_policy|Unchecked/,
  );
  await withTenantDb(admin.authUserId, (tx) =>
    tx.query("select public.inventory_review($1::jsonb)", [
      JSON.stringify({
        op: "verify",
        site: "75201:910examplest",
        name: property.property_name,
        street: property.address,
        confirmed: true,
        layout: "A1",
        beds: 1,
        baths: 1,
        rent: 1525,
      }),
    ]),
  );
  const refreshed = await read();
  expect(refreshed?.items[0].estimated_monthly_note).toContain("1,525");
  expect(JSON.stringify(refreshed)).not.toContain("1,450");
  await db.exec(
    "update intake.plan_checks set checked=now()-interval '8 days' where site_key='75201:910examplest'",
  );
  expect(await read()).toBeNull();
  await expect(create()).rejects.toThrow(/community is no longer available/i);
  await expect(
    submitPublicComparisonFeedback(report.share_token, {
      comparison_property_id: report.items[1].id,
      renter_reaction: "LIKE",
    }),
  ).rejects.toThrow(/unavailable/i);
});
