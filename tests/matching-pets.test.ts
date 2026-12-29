import { afterAll, beforeAll, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import type { ExtractedSearchCriteria, PropertyWithIntelligence } from "@/types/domain";

const criteria: ExtractedSearchCriteria = {
  preferred_cities: [], preferred_neighborhoods: [], commute_destination: null,
  maximum_commute_minutes: null, budget_min: null, budget_max: null,
  bedroom_count: null, bathroom_count: null, amenities: [], pet_requirements: null,
  parking_requirements: null, lifestyle_preferences: null, move_in_date: null,
  additional_requirements: null,
};
let property: PropertyWithIntelligence;
beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  await resetPgDatabaseForTests();
  const db = await getPgDatabase();
  const seed = (await db.query<PropertyWithIntelligence>(
    "select * from public.properties where id='11111111-1111-4111-8111-111111111101'",
  )).rows[0];
  property = {
    ...seed, pet_policy: "No pets allowed", floor_plans: [], sources: [], pricing_records: [],
    effective_verification_status: "VERIFIED", last_verified_at: null, days_since_verified: null,
    min_rent: null, max_rent: null, active_special: null, verified_fee_notes: null,
  };
});
afterAll(resetPgDatabaseForTests);

it.each(["No pets", "no pet", "NONE", "pet-free", "pet free", "petfree"])(
  "%s receives full pet points with no warning against a no-pets property", pet_requirements => {
    const [match] = evaluateDeterministicMatches({ ...criteria, pet_requirements }, [property]);
    expect(match.hard_requirement_passed).toBe(true);
    expect(match.score_breakdown.pets).toBe(5);
    expect(match.mismatch_reasons).toEqual([]);
    expect(match.match_explanation).not.toContain("Property pet policy prohibits pets");
  },
);

it("1 dog, 40 lbs still hard-fails against the same no-pets property", () => {
  const [match] = evaluateDeterministicMatches({ ...criteria, pet_requirements: "1 dog, 40 lbs" }, [property]);
  expect(match.hard_requirement_passed).toBe(false);
  expect(match.score_breakdown.pets).toBe(0);
  expect(match.mismatch_reasons).toEqual(["Property pet policy prohibits pets"]);
});
