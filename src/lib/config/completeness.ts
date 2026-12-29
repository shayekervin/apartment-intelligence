import type { ExtractedSearchCriteria } from "@/types/domain";

export type RequiredMatchField =
  | "bedroom_count"
  | "budget_max"
  | "move_in_month"
  | "move_in_year"
  | "pets_required";

export const REQUIRED_FOR_MATCH = [
  "bedroom_count",
  "budget_max",
  "move_in_month",
  "move_in_year",
  "pets_required",
] as const satisfies readonly RequiredMatchField[];

export function getMissingRequiredFields(
  criteria: Partial<ExtractedSearchCriteria>
): RequiredMatchField[] {
  const missing: RequiredMatchField[] = [];
  if (criteria.bedroom_count === null || criteria.bedroom_count === undefined) {
    missing.push("bedroom_count");
  }
  if (criteria.budget_max === null || criteria.budget_max === undefined) {
    missing.push("budget_max");
  }
  if (criteria.move_in_month === null || criteria.move_in_month === undefined) {
    missing.push("move_in_month");
  }
  if (criteria.move_in_year === null || criteria.move_in_year === undefined) {
    missing.push("move_in_year");
  }
  if (!criteria.pets_required || criteria.pets_required === "unknown") {
    missing.push("pets_required");
  }
  return missing;
}

export function isCompleteForMatch(
  criteria: Partial<ExtractedSearchCriteria>
): boolean {
  return getMissingRequiredFields(criteria).length === 0;
}

/**
 * Formats missing required fields in deterministic label order, collapsing
 * missing month + year into "move-in date".
 */
export function formatMissingFieldLabels(
  missing: readonly RequiredMatchField[]
): string[] {
  const set = new Set<RequiredMatchField>(missing);
  const labels: string[] = [];

  if (set.has("bedroom_count")) {
    labels.push("bedrooms");
  }
  if (set.has("budget_max")) {
    labels.push("budget");
  }
  if (set.has("pets_required")) {
    labels.push("pets");
  }
  const missingMonth = set.has("move_in_month");
  const missingYear = set.has("move_in_year");
  if (missingMonth && missingYear) {
    labels.push("move-in date");
  } else if (missingMonth) {
    labels.push("move-in month");
  } else if (missingYear) {
    labels.push("move-in year");
  }

  return labels;
}

export function formatProvisionalBanner(
  missing: readonly RequiredMatchField[]
): string | null {
  if (missing.length === 0) return null;
  const labels = formatMissingFieldLabels(missing);
  return `Provisional \u2014 missing: ${labels.join(", ")}`;
}

/**
 * Returns the single highest-priority required question (hard fields before soft).
 */
export function getNextRequiredQuestion(
  missing: readonly RequiredMatchField[]
): string | null {
  const set = new Set<RequiredMatchField>(missing);
  if (set.has("bedroom_count")) {
    return "Are you looking for a studio, 1-bedroom, or 2+ bedroom layout?";
  }
  if (set.has("budget_max")) {
    return "What monthly base-rent ceiling would you like to stay under?";
  }
  if (set.has("move_in_month")) {
    return "What month and year are you planning to move in?";
  }
  if (set.has("move_in_year")) {
    return "Which year are you planning to move in?";
  }
  if (set.has("pets_required")) {
    return "Will you be moving with any pets so we can check breed and weight policies?";
  }
  return null;
}
