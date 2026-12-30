import { readFileSync } from "node:fs";
import { effectiveMonthlyCost } from "@/lib/config/budget";
import { afterEach, expect, it, vi } from "vitest";
import { executeAndPersistAgentSearch, extractRenterPreferences, matchApartments } from "@/lib/services/ai-locator";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { renterChoice } from "@/lib/services/renter-choices";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { FeeSchedule, PropertyWithIntelligence } from "@/types/domain";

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

const monthlyExtras = { pet_rent: 30, parking_fee: 65 };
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
