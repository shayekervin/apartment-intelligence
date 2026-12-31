import type { ExtractedSearchCriteria } from "@/types/domain";
import { citiesHaveRenterListings } from "./renter-choices";

function cleanNames(names: readonly string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names ?? []) {
    const trimmed = name.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function formatPlaceList(names: string[]): string {
  const list = cleanNames(names);
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

export function buildNoResultsMessage(input: {
  cities: string[];
  neighborhoods: string[];
  anyCityHasListings: boolean;
}): string {
  const cities = cleanNames(input.cities);
  if (cities.length > 0) {
    const place = formatPlaceList(cities);
    return input.anyCityHasListings
      ? `No listings in ${place} match your budget and layout yet.`
      : `No listings in ${place} yet.`;
  }
  const neighborhoods = formatPlaceList(input.neighborhoods ?? []);
  return neighborhoods
    ? `No listings in ${neighborhoods} match your budget and layout yet.`
    : "No listings match your budget and layout yet.";
}

export async function resolveNoResultsMessage(
  criteria: Pick<ExtractedSearchCriteria, "preferred_cities" | "preferred_neighborhoods">,
  options?: { now?: Date }
): Promise<string> {
  const cities = cleanNames(criteria.preferred_cities);
  const anyCityHasListings =
    cities.length > 0 ? await citiesHaveRenterListings(cities, options) : false;
  return buildNoResultsMessage({
    cities,
    neighborhoods: criteria.preferred_neighborhoods ?? [],
    anyCityHasListings,
  });
}
