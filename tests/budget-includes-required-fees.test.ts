import { readFileSync } from "node:fs";
import {
  computeStretchDelta,
  effectiveMonthlyCost,
  formatStretchChipLabel,
  resolveMonthlyFeesStatus,
} from "@/lib/config/budget";
import { afterEach, expect, it, vi } from "vitest";
import { executeAndPersistAgentSearch, extractRenterPreferences, matchApartments, searchProperties } from "@/lib/services/ai-locator";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import * as propertiesService from "@/lib/services/properties";
import { buildPropertyCaveats } from "@/lib/services/rationale";
import { renterChoice } from "@/lib/services/renter-choices";
import * as supabaseService from "@/lib/supabase/server";
import { extractedPreferencesSchema, feeScheduleSchema } from "@/lib/validations/schemas";
import type { FeeSchedule, MatchCounts, PropertyWithIntelligence } from "@/types/domain";
import { emptyMatchCounts } from "@/lib/provenance";

const [base, cheaper]: PropertyWithIntelligence[] = JSON.parse(
  readFileSync("fixtures/t6-200-properties.json", "utf8")
);
const fees: FeeSchedule = { other_fees: [
  { label: "Required package", frequency: "monthly", amount: 120, required: true },
  { label: "Pet", frequency: "conditional", amount: 50 },
  { label: "Optional", frequency: "monthly", amount: 30, required: false },
  { label: "Application", frequency: "one_time", amount: 60 },
] };

function match(basis: string, schedule: FeeSchedule | null = fees, soft: number | null = null) {
  const criteria = extractedPreferencesSchema.parse({
    budget_max: 1650, budget_basis: basis, budget_soft: soft,
  });
  const property = {
    ...base, property_name: "Aviata West Love", fee_schedule: schedule,
    floor_plans: [{ ...base.floor_plans[0], pricing_min: 1575, pricing_max: 1575 }],
  };
  const results = evaluateDeterministicMatches(criteria, [property, {
    ...cheaper, fee_schedule: {},
    floor_plans: [{ ...cheaper.floor_plans[0], pricing_min: 1500 }],
  }]);
  const result = results.find(m => m.property_id === base.id)!;
  const labels = result.reason_chips.map(c => c.label).join(" ");
  return { criteria, result, labels, choice: renterChoice(result, criteria) };
}

it("does not label Aviata West Love under budget at $1,695", () => {
  expect(match("total_monthly").labels).not.toMatch(/under budget/i);
});
it("rejects a required monthly total over the hard cap", async () => {
  const { criteria, result } = match("total_monthly");
  expect(result.hard_requirement_passed).toBe(false);
  expect(result.score_breakdown.budget).toBe(10);
  const { matches } = await matchApartments(criteria, [result.property]);
  expect(matches).toHaveLength(0);
});
it("keeps a base-rent match and qualifies the savings", () => {
  const { result, labels } = match("base_rent");
  expect(result.hard_requirement_passed).toBe(true);
  expect(result.score_breakdown.budget).toBe(25);
  expect(labels).toMatch(/base rent/i);
  expect(labels).toContain("$75");
});
it("keeps an unknown-basis match with an all-in warning and no margin", () => {
  const { result, labels } = match("unknown");
  expect(result.hard_requirement_passed).toBe(true);
  expect(labels).toMatch(/1,695/);
  expect(labels).toMatch(/over|exceeds/i);
  expect(labels).not.toMatch(/under budget|\$75/i);
});
it("does not assume a missing schedule costs zero", () => {
  const { labels } = match("total_monthly", null);
  expect(labels).toMatch(/monthly fees not recorded/i);
  expect(labels).not.toMatch(/under budget|\$75/i);
});
it("counts only required monthly fees in property and plan stretch", () => {
  const { result, choice } = match("total_monthly", fees, 1800);
  expect(result.stretch_over_by).toBe(45);
  expect(choice.plans[0].stretch_over_by).toBe(45);
  expect(JSON.stringify(result.rationale.caveats)).toMatch(/conditional/i);
});
afterEach(() => vi.unstubAllEnvs());
it.each(["including required fees", "including fees", "all-in", "with fees", "plus fees", "total monthly", "rent only", "base rent", "before fees"])("extracts %s", async phrase => {
  vi.stubEnv("OPENAI_API_KEY", "");
  const { preferences } = await extractRenterPreferences(`$1,650 ${phrase}`);
  expect(preferences.budget_max).toBe(1650);
  expect(preferences.budget_basis).toBe(/rent|before/.test(phrase) ? "base_rent" : "total_monthly");
  expect(preferences.field_provenance?.budget_basis?.source_span).toBe(phrase);
});

it("preserves the fee-inclusive fixture through dashboard defaults", async () => {
  vi.stubEnv("OPENAI_API_KEY", "");
  const fixture = JSON.parse(readFileSync(
    "fixtures/intake/41-budget-including-required-fees.json", "utf8"
  ));
  const { criteria, gated } = await executeAndPersistAgentSearch("", "", {
    rawConversation: fixture.utterance,
    criteriaOverrides: { budget_basis: "unknown", field_provenance: {} },
  });
  expect(gated).toBe(true);
  expect(criteria).toMatchObject(fixture.expected);
  expect(criteria.field_provenance?.budget_basis?.source_span).toBe("including required fees");
});

it("qualifies all-in savings and excludes conditional fees", () => {
  const { labels } = match("total_monthly", {
    other_fees: [
      { label: "Package", frequency: "monthly", amount: 20 },
      { label: "Storage", frequency: "monthly", required: false, amount: 100 },
    ],
  });
  expect(labels).toContain("$55");
  expect(labels).toMatch(/all-in/i);
});

it("defaults to unknown and keeps a confirmed basis across turns", async () => {
  vi.stubEnv("OPENAI_API_KEY", "");
  const { preferences } = await extractRenterPreferences("$1,650");
  expect(preferences.budget_basis).toBe("unknown");
  const updated = await extractRenterPreferences("including fees", preferences);
  const next = await extractRenterPreferences("two bedrooms", updated.preferences);
  expect(next.preferences.budget_basis).toBe("total_monthly");
});

const monthlyExtras: FeeSchedule = { monthly_fees_status: "none", pet_rent: 30, parking_fee: 65 };
const plan = { pricing_min: 1575 };

it.each(["dog", "cat", "other"] as const)("includes pet rent for %s", pets_required => {
  const cost = effectiveMonthlyCost({ fee_schedule: monthlyExtras }, plan, "total_monthly", {
    pets_required,
  });
  expect(cost.total).toBe(1605);
  expect(cost.conditional).toEqual(["parking"]);
});

it.each(["none", "unknown"] as const)("keeps pet rent conditional for %s", pets_required => {
  const cost = effectiveMonthlyCost({ fee_schedule: monthlyExtras }, plan, "total_monthly", {
    pets_required, parking_required: true,
  });
  expect(cost.total).toBe(1640);
  expect(cost.conditional).toEqual(["pet rent"]);
});

it("charges required parking exactly once", () => {
  const cost = effectiveMonthlyCost({ fee_schedule: monthlyExtras }, plan, "total_monthly", {
    parking_required: true,
  });
  expect(cost.total).toBe(1640);
  expect(cost.conditional).toEqual(["pet rent"]);
});

it.each([false, null])("keeps parking conditional for parking_required=%s", parking_required => {
  const cost = effectiveMonthlyCost({ fee_schedule: monthlyExtras }, plan, "total_monthly", {
    pets_required: "dog", parking_required,
  });
  expect(cost.total).toBe(1605);
  expect(cost.conditional).toEqual(["parking"]);
});

it("keeps both charges conditional when criteria are unavailable", () => {
  const cost = effectiveMonthlyCost({ fee_schedule: monthlyExtras }, plan, "total_monthly");
  expect(cost.total).toBe(1575);
  expect(cost.conditional).toEqual(["pet rent", "parking"]);
});

it("keeps Aviata at $1,695 even when a conditional entry is labeled Pet", () => {
  const cost = effectiveMonthlyCost({ fee_schedule: fees }, plan, "total_monthly", {
    pets_required: "dog", parking_required: true,
  });
  expect(cost.total).toBe(1695);
  expect(cost.conditional).toEqual(["Pet", "Optional"]);
});

it("uses the renter's combined charges in matching, explanations and plan stretch", () => {
  const property = match("total_monthly", monthlyExtras).result.property;
  const criteria = extractedPreferencesSchema.parse({
    budget_max: 1650, budget_basis: "total_monthly", pets_required: "dog", parking_required: true,
  });
  const [hard] = evaluateDeterministicMatches(criteria, [property]);
  expect(hard.score_breakdown.budget).toBe(10);
  expect(hard.hard_requirement_passed).toBe(false);
  const stretch = { ...criteria, budget_soft: 1800 };
  const [result] = evaluateDeterministicMatches(stretch, [property]);
  expect(result.stretch_over_by).toBe(20);
  expect(renterChoice(result, stretch).plans[0].stretch_over_by).toBe(20);
  expect(result.rationale.criterion_results.find(c => c.field === "budget")?.actual).toContain("$1,670");
  expect(JSON.stringify(result.rationale.caveats)).not.toMatch(/conditional fees/i);
  const [unknown] = evaluateDeterministicMatches({ ...criteria, budget_basis: "unknown" }, [property]);
  expect(unknown.reason_chips.some(c => c.label.includes("$1,670"))).toBe(true);
});

it.each<[string, FeeSchedule | null | undefined]>([
  ["null", null],
  ["undefined", undefined],
  ["empty object", {}],
  ["one-time fees only", { application_fee: 75, admin_fee: 175 }],
  ["pet and parking only without status", { pet_rent: 30, parking_fee: 65 }],
  ["zero trash without status", { trash_fee: 0 }],
  ["one-time other_fees only", { other_fees: [{ label: "Application", frequency: "one_time", amount: 60 }] }],
  ["optional-only other_fees", { other_fees: [{ label: "Storage", frequency: "monthly", required: false, amount: 50 }] }],
  ["partial trash marked unknown", { trash_fee: 25, monthly_fees_status: "unknown" }],
  ["status unknown only", { monthly_fees_status: "unknown" }],
])("never implies $0 mandatory monthly fees for %s", async (_label, schedule) => {
  expect(resolveMonthlyFeesStatus(schedule)).toBe("unknown");
  const cost = effectiveMonthlyCost({ fee_schedule: schedule }, { pricing_min: 1500 }, "total_monthly");
  expect(cost.monthlyFeesStatus).toBe("unknown");
  expect(cost.requiredMonthlyFees).toBeNull();
  expect(cost.total).toBeNull();
  expect(cost.comparison).toBeNull();

  const criteria = extractedPreferencesSchema.parse({ budget_max: 1650, budget_basis: "total_monthly" });
  const property: PropertyWithIntelligence = {
    ...base,
    property_name: "Partial Fee Test",
    fee_schedule: schedule ?? null,
    floor_plans: [{ ...base.floor_plans[0], pricing_min: 1500, pricing_max: 1500, availability_status: "AVAILABLE" }],
  };
  const [result] = evaluateDeterministicMatches(criteria, [property]);
  expect(result.hard_requirement_passed).toBe(false);
  expect(result.mismatch_reasons.join(" ")).toMatch(/monthly fees not recorded/i);
  const chipLabels = result.reason_chips.map((c) => c.label).join(" ");
  expect(chipLabels).toMatch(/monthly fees not recorded/i);
  expect(chipLabels).not.toMatch(/under budget|lowest rent in your budget/i);
  const { matches } = await matchApartments(criteria, [property]);
  expect(matches).toHaveLength(0);
  const caveats = buildPropertyCaveats(property, property.floor_plans, criteria);
  expect(caveats.some((c) => /fee schedule is not on file|mandatory monthly fees are not recorded/i.test(c.text))).toBe(true);
});

it.each<[string, FeeSchedule]>([
  ["status none", { monthly_fees_status: "none" }],
  ["status none with one-time fees", { monthly_fees_status: "none", application_fee: 75, admin_fee: 175 }],
  ["status verified with zero trash and amenity", { monthly_fees_status: "verified", trash_fee: 0, amenity_fee: 0 }],
])("accepts verified zero mandatory monthly fees for %s", (_label, schedule) => {
  expect(feeScheduleSchema.safeParse(schedule).success).toBe(true);
  expect(resolveMonthlyFeesStatus(schedule)).toBe("none");
  const cost = effectiveMonthlyCost({ fee_schedule: schedule }, { pricing_min: 1500 }, "total_monthly");
  expect(cost.requiredMonthlyFees).toBe(0);
  expect(cost.total).toBe(1500);
  expect(cost.comparison).toBe(1500);

  const criteria = extractedPreferencesSchema.parse({ budget_max: 1650, budget_basis: "total_monthly" });
  const property: PropertyWithIntelligence = {
    ...base,
    fee_schedule: schedule,
    floor_plans: [{ ...base.floor_plans[0], pricing_min: 1500, pricing_max: 1500, availability_status: "AVAILABLE" }],
  };
  const lowerVerified: PropertyWithIntelligence = {
    ...cheaper,
    fee_schedule: { monthly_fees_status: "none" },
    floor_plans: [{ ...cheaper.floor_plans[0], pricing_min: 1400, pricing_max: 1400, availability_status: "AVAILABLE" }],
  };
  const [single] = evaluateDeterministicMatches(criteria, [property]);
  expect(single.hard_requirement_passed).toBe(true);
  expect(single.score_breakdown.budget).toBe(25);
  expect(single.reason_chips.map((c) => c.label).join(" ")).toMatch(/lowest rent in your budget/i);
  const results = evaluateDeterministicMatches(criteria, [property, lowerVerified]);
  const result = results.find((m) => m.property_id === property.id)!;
  expect(result.reason_chips.map((c) => c.label).join(" ")).toMatch(/\$150\/mo.*under budget/i);
});

it("rejects contradictory monthly_fees_status in Zod and fails closed in effectiveMonthlyCost", () => {
  const contradictoryNone: FeeSchedule = { monthly_fees_status: "none", trash_fee: 25 };
  const contradictoryVerified: FeeSchedule = { monthly_fees_status: "verified", application_fee: 75 };
  expect(feeScheduleSchema.safeParse(contradictoryNone).success).toBe(false);
  expect(feeScheduleSchema.safeParse(contradictoryVerified).success).toBe(false);
  expect(effectiveMonthlyCost({ fee_schedule: contradictoryNone }, { pricing_min: 1500 }, "total_monthly")).toMatchObject({
    monthlyFeesStatus: "unknown",
    requiredMonthlyFees: null,
    total: null,
    comparison: null,
  });
  expect(effectiveMonthlyCost({ fee_schedule: contradictoryVerified }, { pricing_min: 1500 }, "total_monthly")).toMatchObject({
    monthlyFeesStatus: "unknown",
    requiredMonthlyFees: null,
    total: null,
    comparison: null,
  });
});

it("excludes unknown-fee plans from searchProperties under total_monthly", async () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const planId = base.floor_plans[0].id;
  const partialProperty: PropertyWithIntelligence = {
    ...base,
    is_demo_seed: false,
    property_status: "ACTIVE",
    catalog_research_only: false,
    effective_verification_status: "VERIFIED",
    sources: [{ ...base.sources[0], verification_status: "VERIFIED", last_checked_at: "2026-12-28T12:00:00Z", feed_confidence: null }],
    fee_schedule: { application_fee: 75, admin_fee: 175 },
    floor_plans: [{ ...base.floor_plans[0], id: planId, pricing_min: 1500, pricing_max: 1500, availability_status: "AVAILABLE" }],
  };
  vi.spyOn(supabaseService, "isSupabaseServerConfigured").mockReturnValue(true);
  vi.spyOn(supabaseService, "createSupabaseServerClient").mockResolvedValue({
    rpc: vi.fn().mockResolvedValue({ data: { [planId]: partialProperty.id }, error: null }),
  } as unknown as NonNullable<Awaited<ReturnType<typeof supabaseService.createSupabaseServerClient>>>);
  vi.spyOn(propertiesService, "hydratePropertiesFromSupabase").mockResolvedValue([partialProperty]);

  const counts: MatchCounts = emptyMatchCounts();
  const criteria = extractedPreferencesSchema.parse({ budget_max: 1650, budget_basis: "total_monthly" });
  const results = await searchProperties(criteria, { counts, now });
  expect(results).toHaveLength(0);
  expect(counts.verified_evaluated_count).toBe(1);
  expect(counts.verified_in_budget_count).toBe(0);
  expect(counts.in_budget_count).toBe(0);
  vi.restoreAllMocks();
});

it("preserves exact decimal cents across cost math, mismatch reasons, stretch deltas, and savings chips", () => {
  const decimalFees: FeeSchedule = {
    monthly_fees_status: "verified",
    amenity_fee: 15,
    other_fees: [
      { label: "Pest control", frequency: "monthly", amount: 5, required: true },
      { label: "Pest admin", frequency: "monthly", amount: 2.5, required: true },
      { label: "Stormwater", frequency: "monthly", amount: 2.75, required: true },
    ],
  };
  const cost = effectiveMonthlyCost({ fee_schedule: decimalFees }, { pricing_min: 1575 }, "total_monthly");
  expect(cost.monthlyFeesStatus).toBe("verified");
  expect(cost.requiredMonthlyFees).toBe(25.25);
  expect(cost.total).toBe(1600.25);

  // $1,650.40 total vs $1,650 hard cap
  const tinyOverFees: FeeSchedule = {
    monthly_fees_status: "verified",
    other_fees: [{ label: "Utility admin", frequency: "monthly", amount: 50.4, required: true }],
  };
  const hardCriteria = extractedPreferencesSchema.parse({ budget_max: 1650, budget_basis: "total_monthly" });
  const overProp: PropertyWithIntelligence = {
    ...base,
    fee_schedule: tinyOverFees,
    floor_plans: [{ ...base.floor_plans[0], pricing_min: 1600, pricing_max: 1600, availability_status: "AVAILABLE" }],
  };
  const [overResult] = evaluateDeterministicMatches(hardCriteria, [overProp]);
  expect(overResult.hard_requirement_passed).toBe(false);
  expect(overResult.mismatch_reasons.join(" ")).toContain("$1,650.40");
  expect(overResult.mismatch_reasons.join(" ")).toContain("$0.40");

  // Stretch band preserves exact decimal delta
  expect(computeStretchDelta(1650.4, 1650, 1800)).toBe(0.4);
  expect(formatStretchChipLabel(0.4)).toBe("stretch, +$0.40 over");
  const stretchCriteria = { ...hardCriteria, budget_soft: 1800 };
  const [stretchResult] = evaluateDeterministicMatches(stretchCriteria, [overProp]);
  expect(stretchResult.stretch_over_by).toBe(0.4);
  expect(renterChoice(stretchResult, stretchCriteria).plans[0].stretch_over_by).toBe(0.4);

  // Under-budget savings preserves $52.50 instead of rounding to $53
  const underFees: FeeSchedule = {
    monthly_fees_status: "verified",
    other_fees: [{ label: "Trash admin", frequency: "monthly", amount: 22.5, required: true }],
  };
  const underProp: PropertyWithIntelligence = {
    ...base,
    fee_schedule: underFees,
    floor_plans: [{ ...base.floor_plans[0], pricing_min: 1575, pricing_max: 1575, availability_status: "AVAILABLE" }],
  };
  const [underResult] = evaluateDeterministicMatches(hardCriteria, [underProp]);
  expect(underResult.reason_chips.map((c) => c.label).join(" ")).toContain("$52.50/mo");
});
