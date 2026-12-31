import {
  emptyMatchCounts,
  getAuthoritativeVerificationDate,
} from "@/lib/provenance";
import type { MatchCounts, MatchTier } from "@/types/domain";
import { computeStretchDelta, effectiveMonthlyCost } from "@/lib/config/budget";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
} from "@/types/domain";
import { evaluateDeterministicMatches } from "./matching";
import { searchProperties } from "./ai-locator";
import { buildMatchRationales } from "./rationale";
import { assignRanksAndReasonChips } from "./reason-chips";

// Both intake modes and the final consent submission use the same inventory gate.
export async function renterMatches(
  criteria: ExtractedSearchCriteria,
  options?: { now?: Date }
) {
  return (await renterMatchesWithCounts(criteria, options)).matches;
}

export async function renterMatchesWithCounts(
  criteria: ExtractedSearchCriteria,
  options?: { now?: Date }
) {
  const matchCounts: MatchCounts = emptyMatchCounts();
  const cities = criteria.preferred_cities
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
  const candidates = (
    await searchProperties(criteria, { counts: matchCounts, now: options?.now })
  ).filter(
    (p) => !cities.length || cities.includes(p.city.toLowerCase()),
  );
  const filtered = evaluateDeterministicMatches(criteria, candidates, {
    now: options?.now,
  })
    .filter(
      (m) =>
        m.hard_requirement_passed &&
        m.match_tier !== null &&
        m.matching_floor_plans.length
    )
    .slice(0, 5);
  const matches = assignRanksAndReasonChips(
    criteria,
    buildMatchRationales(criteria, filtered, { now: options?.now })
  );
  return { matches, matchCounts };
}

// Separate read-only inventory check used only to explain an empty result set.
// It ignores layout and budget so that a city with listings is not reported as empty.
export async function citiesHaveRenterListings(
  cities: string[],
  options?: { now?: Date }
): Promise<boolean> {
  const requested = cities.map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (!requested.length) return false;
  const inventory = await searchProperties(
    {
      preferred_cities: [],
      preferred_neighborhoods: [],
      commute_destination: null,
      maximum_commute_minutes: null,
      budget_min: null,
      budget_max: null,
      budget_soft: null,
      bedroom_count: null,
      bathroom_count: null,
      amenities: [],
      pet_requirements: null,
      parking_requirements: null,
      lifestyle_preferences: null,
      move_in_date: null,
      additional_requirements: null,
    },
    { now: options?.now }
  );
  return inventory.some(
    (p) =>
      requested.includes((p.city || "").toLowerCase()) &&
      p.floor_plans.some(
        (f) => f.availability_status === "AVAILABLE" && f.pricing_min != null
      )
  );
}

// Explicit projection prevents contact, evidence and internal scoring fields from
// leaking to the browser as the underlying inventory model grows.
export function renterChoice(
  m: ApartmentMatchResult,
  criteria?: Pick<
    ExtractedSearchCriteria,
    "budget_max" | "budget_soft" | "budget_basis" | "pets_required" | "parking_required"
  >,
) {
  const p = m.property;
  const planMins = m.matching_floor_plans
    .map((f) => f.pricing_min)
    .filter((n): n is number => typeof n === "number");
  const minPlanRent = planMins.length > 0 ? Math.min(...planMins) : null;
  const tier: MatchTier | null = m.match_tier;
  if (tier !== "verified" && tier !== "unconfirmed") {
    throw new Error(
      `Cannot project ineligible match (${m.property_id}) without a valid match_tier.`
    );
  }
  return {
    id: m.property_id,
    name: p.property_name,
    rank: m.rank,
    reason_chips: m.reason_chips,
    match_tier: tier,
    verification_date: getAuthoritativeVerificationDate(p.sources),
    city: p.city,
    address: p.address,
    amenities: p.amenities,
    parking: p.parking_information,
    pets: p.pet_policy,
    demo: p.is_demo_seed,
    warnings: m.mismatch_reasons,
    rationale: m.rationale,
    is_stretch: Boolean(m.is_stretch),
    stretch_over_by: m.stretch_over_by ?? null,
    plans: m.matching_floor_plans
      .map((f) => {
        const planDelta = criteria
          ? computeStretchDelta(
              effectiveMonthlyCost(p, f, criteria.budget_basis, criteria).comparison,
              criteria.budget_max,
              criteria.budget_soft,
            )
          : m.is_stretch && f.pricing_min !== null && f.pricing_min === minPlanRent
            ? (m.stretch_over_by ?? null)
            : null;
        return {
          name: f.floor_plan_name,
          beds: Number(f.bedrooms),
          baths: Number(f.bathrooms),
          rent: f.pricing_min,
          sqft: f.square_feet,
          is_stretch: planDelta !== null,
          stretch_over_by: planDelta,
        };
      })
      .sort((a, b) => (a.rent ?? Infinity) - (b.rent ?? Infinity)),
  };
}
export type RenterChoice = ReturnType<typeof renterChoice>;
