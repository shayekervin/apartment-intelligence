import type { LeadRecord, TourStatus } from "@/types/domain";

export type LeadListItem = Omit<LeadRecord, "intake_transcript" | "consent_text"> & {
  summary: { label: string; value: string }[];
  tourStatus: TourStatus | null;
  tours?: {status: TourStatus; propertyName: string | null}[];
  tourPropertyName?: string | null;
};

type IntakeFields = {
  budget_min?: unknown; budget_max?: unknown; bedroom_count?: unknown; bathroom_count?: unknown;
  move_in_date?: unknown; preferred_locations?: unknown; preferred_cities?: unknown;
  preferred_neighborhoods?: unknown; pet_requirements?: unknown; parking_requirements?: unknown;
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

export function summarizeLeadIntake(client: IntakeFields, preferences: IntakeFields = {}): LeadListItem["summary"] {
  const get = (key: keyof IntakeFields) => preferences[key] ?? client[key];
  const money = (v: number) => "$" + v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const min = number(get("budget_min")), max = number(get("budget_max"));
  const budget = max !== null
    ? min !== null && min < max ? `${money(min)}–${money(max)}/mo` : `Up to ${money(max)}/mo`
    : min !== null ? `From ${money(min)}/mo` : "";
  const beds = number(get("bedroom_count")), baths = number(get("bathroom_count"));
  const localeDate = short(get("move_in_date"), 42);
  const areas = list(preferences.preferred_neighborhoods, preferences.preferred_cities);
  const destination = short(preferences.commute_destination, 60);
  const commute = number(preferences.maximum_commute_minutes);
  const pets = short(preferences.pet_requirements, 70), parking = short(preferences.parking_requirements, 60);
  const needs = [pets && `Pets: ${pets}`, parking && `Parking: ${parking}`, limited(list(preferences.amenities), 3)].filter(Boolean).join(" · ");
  return [
    { label: "Budget & timing", value: [budget, localeDate && `Move-in: ${localeDate}`].filter(Boolean).join(" · ") },
    { label: "Layout", value: [beds === 0 ? "Studio" : beds !== null ? `${beds} bed` : "", baths !== null ? `${baths} bath` : ""].filter(Boolean).join(" · ") },
    { label: "Areas", value: limited(areas.length ? areas : list(client.preferred_locations), 4) },
    { label: "Must-haves", value: needs },
    { label: "Commute", value: [destination, commute !== null && `Up to ${commute} min`].filter(Boolean).join(" · ") },
    { label: "Other needs", value: short(preferences.additional_requirements, 100) },
  ].filter(({ value }) => Boolean(value));
}
