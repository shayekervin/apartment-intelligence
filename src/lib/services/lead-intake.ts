import {
  warnFairHousingProse,
  type FairHousingRecordFields,
} from "@/lib/fair-housing-lint";
import type {
  LeadRecord,
  LeadSuggestedNextAction,
  LeadSummaryField,
  LeadVerificationGap,
} from "@/types/domain";

export type LeadListItem = Omit<LeadRecord, "intake_transcript" | "consent_text"> & {
  summary: { label: string; value: string }[];
  structuredSummary?: LeadSummaryField[];
  suggestedNextAction?: LeadSuggestedNextAction | null;
  openTaskCount?: number;
  lastActivityAt?: string | null;
  lastActivityType?: string | null;
  verificationGaps?: LeadVerificationGap[];
  tourStatus: "REQUESTED" | "CONFIRMED" | null;
  tourPropertyName?: string | null;
};

type IntakeFields = {
  budget_min?: unknown; budget_max?: unknown; budget_soft?: unknown;
  bedroom_count?: unknown; bathroom_count?: unknown;
  move_in_date?: unknown; move_in_month?: unknown; move_in_year?: unknown; move_in_flexible?: unknown;
  preferred_locations?: unknown; preferred_cities?: unknown;
  preferred_neighborhoods?: unknown; pet_requirements?: unknown; pets_required?: unknown;
  parking_requirements?: unknown; parking_required?: unknown;
  amenities?: unknown; commute_destination?: unknown; maximum_commute_minutes?: unknown;
  additional_requirements?: unknown;
};

function short(v: unknown, limit = 75): string {
  if (typeof v !== "string" || /(?:^|\n)\s*(?:renter|ai assistant|assistant|user)\s*:/i.test(v)) return "";
  const s = v.replace(/\s+/g, " ").trim();
  if (s.length <= limit) return s;
  const edge = s.slice(0, limit - 1);
  const space = edge.lastIndexOf(" ");
  return (space >= limit / 2 ? edge.slice(0, space) : edge) + "…";
}
function number(v: unknown): number | null {
  if (typeof v !== "number" && !(typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v))) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function list(...values: unknown[]) {
  const xs = values.flatMap((v) => Array.isArray(v) ? v : []).map((v) => short(v, 38)).filter(Boolean);
  return xs.filter((s, i) => xs.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);
}
function limited(items: string[], max: number) {
  return items.slice(0, max).join(", ") + (items.length > max ? ` +${items.length - max} more` : "");
}

export function summarizeLeadIntake(client: IntakeFields, preferences: IntakeFields = {}): { label: string; value: string }[] {
  const get = (key: keyof IntakeFields) => preferences[key] ?? client[key];
  const money = (v: number) => "$" + v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const min = number(get("budget_min")), max = number(get("budget_max")), soft = number(get("budget_soft"));
  const baseBudget = max !== null
    ? min !== null && min < max ? `${money(min)}–${money(max)}/mo` : `Up to ${money(max)}/mo`
    : min !== null ? `From ${money(min)}/mo` : "";
  const budget =
    max !== null && soft !== null && soft > max
      ? `${baseBudget} (soft up to ${money(soft)}/mo)`
      : baseBudget;
  const beds = number(get("bedroom_count")), baths = number(get("bathroom_count"));
  const moveInMonth = number(get("move_in_month"));
  const moveInYear = number(get("move_in_year"));
  const moveInFlexible = get("move_in_flexible") === true;
  const structuredMoveIn =
    moveInMonth !== null && moveInYear !== null
      ? `${moveInMonth}/${moveInYear}${moveInFlexible ? " (flexible)" : ""}`
      : "";
  const localeDate = short(get("move_in_date"), 42) || structuredMoveIn;
  const areas = list(preferences.preferred_neighborhoods, preferences.preferred_cities);
  const destination = short(preferences.commute_destination, 60);
  const commute = number(preferences.maximum_commute_minutes);
  const rawPetEnum = get("pets_required");
  const structuredPet =
    typeof rawPetEnum === "string" &&
    (rawPetEnum === "none" || rawPetEnum === "dog" || rawPetEnum === "cat" || rawPetEnum === "other")
      ? rawPetEnum === "none"
        ? "No pets"
        : rawPetEnum
      : "";
  const pets = short(preferences.pet_requirements, 70) || structuredPet;
  const structuredParking = get("parking_required") === true ? "Required" : "";
  const parking = short(preferences.parking_requirements, 60) || structuredParking;
  const needs = [pets && `Pets: ${pets}`, parking && `Parking: ${parking}`, limited(list(preferences.amenities), 3)].filter(Boolean).join(" · ");
  const items = [
    { label: "Budget & timing", value: [budget, localeDate && `Move-in: ${localeDate}`].filter(Boolean).join(" · ") },
    { label: "Layout", value: [beds === 0 ? "Studio" : beds !== null ? `${beds} bed` : "", baths !== null ? `${baths} bath` : ""].filter(Boolean).join(" · ") },
    { label: "Areas", value: limited(areas.length ? areas : list(client.preferred_locations), 4) },
    { label: "Must-haves", value: needs },
    { label: "Commute", value: [destination, commute !== null && `Up to ${commute} min`].filter(Boolean).join(" · ") },
    { label: "Other needs", value: short(preferences.additional_requirements, 100) },
  ].filter(({ value }) => Boolean(value));

  const recordFields: FairHousingRecordFields = {
    "renter_preferences.preferred_cities": list(preferences.preferred_cities, client.preferred_cities),
    "renter_preferences.preferred_neighborhoods": list(preferences.preferred_neighborhoods, client.preferred_neighborhoods),
    "clients.preferred_locations": list(client.preferred_locations),
    "renter_preferences.commute_destination": typeof get("commute_destination") === "string" ? (get("commute_destination") as string) : null,
    "renter_preferences.pet_requirements": typeof get("pet_requirements") === "string" ? (get("pet_requirements") as string) : null,
    "renter_preferences.parking_requirements": typeof get("parking_requirements") === "string" ? (get("parking_requirements") as string) : null,
    "renter_preferences.amenities": list(preferences.amenities, client.amenities),
    "renter_preferences.move_in_date": typeof get("move_in_date") === "string" ? (get("move_in_date") as string) : null,
    "renter_preferences.additional_requirements": typeof get("additional_requirements") === "string" ? (get("additional_requirements") as string) : null,
  };
  warnFairHousingProse(
    "lead_intake_summary",
    items.map((item) => item.value),
    { recordFields }
  );

  return items;
}
