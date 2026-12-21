import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
} from "@/types/domain";
import { evaluateDeterministicMatches } from "./matching";
import { searchProperties } from "./ai-locator";

// Both intake modes and the final consent submission use the same inventory gate.
export async function renterMatches(criteria: ExtractedSearchCriteria) {
  const cities = criteria.preferred_cities
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
  const candidates = (await searchProperties(criteria)).filter(
    (p) => !cities.length || cities.includes(p.city.toLowerCase()),
  );
  return evaluateDeterministicMatches(criteria, candidates)
    .filter((m) => m.hard_requirement_passed && m.matching_floor_plans.length)
    .slice(0, 5);
}

// Explicit projection prevents contact, evidence and internal scoring fields from
// leaking to the browser as the underlying inventory model grows.
export function renterChoice(m: ApartmentMatchResult) {
  const p = m.property;
  return {
    id: m.property_id,
    name: p.property_name,
    city: p.city,
    address: p.address,
    amenities: p.amenities,
    parking: p.parking_information,
    pets: p.pet_policy,
    demo: p.is_demo_seed,
    warnings: m.mismatch_reasons,
    plans: m.matching_floor_plans
      .map((f) => ({
        name: f.floor_plan_name,
        beds: Number(f.bedrooms),
        baths: Number(f.bathrooms),
        rent: f.pricing_min,
        fees: f.quote?.fees ?? null,
        ready: f.quote?.ready ?? null,
        months: f.quote?.months ?? null,
        checked: f.checked_at ?? null,
        sqft: f.square_feet,
      })),
  };
}
export type RenterChoice = ReturnType<typeof renterChoice>;
