import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GroundedValue } from "@/components/ui/grounded-value";
import { RenterChoiceCard } from "@/components/concierge/renter-concierge-experience";
import {
  emptyMatchCounts,
  formatCurrencyRange, formatGroundedValue, formatVerificationStatus,
  getAuthoritativeVerificationDate, groundRecordedProse, hasGroundedProse,
} from "@/lib/provenance";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import * as propertiesService from "@/lib/services/properties";
import * as supabaseService from "@/lib/supabase/server";
import {
  generateComparisonReport, generateConciergeReply, matchApartments,
  resetOpenAiClientForTests, searchProperties,
} from "@/lib/services/ai-locator";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { renterChoice, renterMatchesWithCounts } from "@/lib/services/renter-choices";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { MatchCounts, PropertySourceRecord, PropertyWithIntelligence } from "@/types/domain";

const date = "2026-12-28T12:00:00Z";
const sources = [
  { verification_status: "VERIFIED", last_checked_at: "2026-12-20T12:00:00Z" },
  { verification_status: "NEEDS_CONFIRMATION", last_checked_at: "2026-12-30T12:00:00Z" },
  { verification_status: "VERIFIED", last_checked_at: date },
  { verification_status: "OUTDATED", last_checked_at: "2026-12-31T12:00:00Z" },
] as PropertySourceRecord[];

describe("T4 shared provenance contract", () => {
  it("selects the latest VERIFIED source regardless of ordering and ignores invalid dates", () => {
    expect(getAuthoritativeVerificationDate(sources)).toBe(date);
    expect(getAuthoritativeVerificationDate([...sources].reverse())).toBe(date);
    expect(getAuthoritativeVerificationDate([...sources, { ...sources[0], last_checked_at: "invalid" }])).toBe(date);
    expect(getAuthoritativeVerificationDate(sources.filter(s => s.verification_status !== "VERIFIED"))).toBeNull();
    expect(getAuthoritativeVerificationDate([])).toBeNull();
    expect(getAuthoritativeVerificationDate([{ ...sources[0], last_checked_at: new Date(date) as unknown as string }])).toBe("2026-12-28T12:00:00.000Z");
    expect(propertiesService.computeVerificationSummary(sources).lastVerifiedAt).toBe(date);
  });

  it("renders exactly one provenance marker, collapses equal bounds, and handles zero/missing prices", () => {
    const recorded = renderToStaticMarkup(<GroundedValue value={1380} max={1380} verifiedAt={date} label="base rent" />);
    expect(recorded).toContain("Recorded base rent · Dec 28, 2026");
    expect(recorded).not.toMatch(/estimated|–/i);
    expect(recorded.match(/\$1,380/g)).toHaveLength(1);
    const estimated = renderToStaticMarkup(<GroundedValue value={1380} verifiedAt={null} />);
    expect(estimated).toContain("estimated");
    expect(estimated).not.toContain("recorded");
    expect(formatCurrencyRange(1380, 1500)).toBe("$1,380 – $1,500");
    expect(formatCurrencyRange(0, 0)).toBe("$0");
    expect(formatCurrencyRange(1380.1, 1380.2)).toBe("$1,380");
    expect(formatCurrencyRange(null, 1500)).toBe("Call for pricing");
    expect(formatGroundedValue(1380, "invalid")).toBe("$1,380/mo (estimated)");
    expect(formatVerificationStatus("VERIFIED", null)).toBe("NEEDS CONFIRMATION");
  });

  it("dates record-derived prose and rejects bare, unknown, undated, or repeated model prices", () => {
    const baseline = groundRecordedProse("Rent $1,380 – $1,380/mo (VERIFIED). Parking $35/mo.", date);
    expect(baseline).toBe("Rent $1,380/mo (recorded Dec 28, 2026) (VERIFIED · Dec 28, 2026). Parking $35/mo (recorded Dec 28, 2026).");
    expect(groundRecordedProse(baseline, date)).toBe(baseline);
    expect(hasGroundedProse(baseline, [baseline])).toBe(true);
    for (const text of [
      "Rent $1,380/mo.", "Rent $9,999/mo (recorded Dec 28, 2026).",
      "Rent $1,380/mo (recorded Dec 30, 2026).", "Rent (VERIFIED).",
      "Rent $1,380 – $1,380/mo (recorded Dec 28, 2026).", "Rent USD 1380.",
      "Rent 1380 dollars.", "Rent 1380 USD.", "Rent $ 1380.", "Rent $1.38k/mo (estimated).",
    ]) expect(hasGroundedProse(text, [baseline])).toBe(false);
  });
});

describe("T4 seeded render and search integration", () => {
  let properties: PropertyWithIntelligence[];
  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();
    properties = await propertiesService.hydratePropertiesFromExecutor(await getPgDatabase(), { onlyActive: true });
    expect(properties.length).toBeGreaterThan(1);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("uses source dates despite conflicting observation history across renter cards and generated prose", async () => {
    const verifiedBase = properties.find((p) => p.effective_verification_status === "VERIFIED")!;
    const property = { ...verifiedBase, sources, last_verified_at: "2099-01-01T12:00:00Z" };
    const criteria = extractedPreferencesSchema.parse({ budget_max: 1800 });
    const matches = evaluateDeterministicMatches(criteria, [property]);
    const choice = renterChoice(matches[0], criteria);
    expect(choice.verification_date).toBe(date);
    const html = renderToStaticMarkup(<RenterChoiceCard choice={choice} showStretch={true} saved={false} disablePick={false} tourSelected={false} onTogglePick={() => {}} onToggleTour={() => {}} />);
    expect(html).toContain("recorded Dec 28, 2026");
    expect(html).not.toContain("2099");
    const report = await generateComparisonReport(criteria, [property]);
    const reply = await generateConciergeReply({
      agent: { full_name: "Demo locator", market_focus: "DFW" },
      message: "Show my matches", history: [], criteria, matches, followUpQuestions: [],
    });
    const rendered = [matches[0].match_explanation, ...matches[0].mismatch_reasons,
      report.items[0].estimated_monthly_note, report.items[0].verified_move_in_fees_note,
      ...report.items[0].pros, ...report.items[0].cons, reply.reply];
    for (const text of rendered) {
      expect(hasGroundedProse(text, [text])).toBe(true);
      expect(text).not.toMatch(/\(VERIFIED\)|2099/);
    }
  });

  it("counts eligible communities before budget filtering and preserves counts through scoring/top-N", async () => {
    // Use the actual seed records with the existing inventory RPC mocked as authorized.
    // No new property facts or prices are invented.
    const inventory = properties.map(p => ({ ...p, is_demo_seed: false }));
    const allowed = Object.fromEntries(inventory.flatMap(p => p.floor_plans.map(f => [f.id, p.id])));
    vi.spyOn(supabaseService, "isSupabaseServerConfigured").mockReturnValue(true);
    vi.spyOn(supabaseService, "createSupabaseServerClient").mockResolvedValue({
      rpc: async () => ({ data: allowed, error: null }),
    } as unknown as NonNullable<Awaited<ReturnType<typeof supabaseService.createSupabaseServerClient>>>);
    vi.spyOn(propertiesService, "hydratePropertiesFromSupabase").mockResolvedValue(inventory);
    const criteria = extractedPreferencesSchema.parse({ budget_max: 1400 });
    const hasOpenPlan = (p: PropertyWithIntelligence) =>
      p.floor_plans.some(f => f.availability_status === "AVAILABLE" && f.pricing_min != null);
    const hasAffordablePlan = (p: PropertyWithIntelligence) =>
      p.floor_plans.some(f => f.availability_status === "AVAILABLE" && f.pricing_min != null && f.pricing_min <= criteria.budget_max!);
    const verifiedEligible = inventory.filter(p => p.effective_verification_status === "VERIFIED" && hasOpenPlan(p));
    const verifiedAffordable = verifiedEligible.filter(hasAffordablePlan);
    const unconfirmedEligible = inventory.filter(p => p.effective_verification_status === "NEEDS_CONFIRMATION" && hasOpenPlan(p));
    const unconfirmedAffordable = unconfirmedEligible.filter(hasAffordablePlan);
    const outdated = inventory.filter(p => p.effective_verification_status === "OUTDATED");
    expect(outdated.length).toBeGreaterThan(0);
    const counts: MatchCounts = emptyMatchCounts();
    const candidates = await searchProperties(criteria, { counts });
    expect(counts).toEqual({
      verified_evaluated_count: verifiedEligible.length,
      verified_in_budget_count: verifiedAffordable.length,
      unconfirmed_evaluated_count: unconfirmedEligible.length,
      unconfirmed_in_budget_count: unconfirmedAffordable.length,
      evaluated_count: verifiedEligible.length + unconfirmedEligible.length,
      in_budget_count: verifiedAffordable.length + unconfirmedAffordable.length,
    });
    expect(candidates.some(p => p.effective_verification_status === "OUTDATED")).toBe(false);
    expect(counts.evaluated_count).toBeGreaterThan(candidates.length);
    const result = await matchApartments(criteria, candidates, { limit: 1 });
    expect(result.matches).toHaveLength(1);
    expect(counts.evaluated_count).toBeGreaterThan(result.matches.length);
    const renterResult = await renterMatchesWithCounts(criteria);
    expect(renterResult.matchCounts).toEqual(counts);
    // Soft-budget stretch expands candidates but never changes the hard-budget numerator.
    const softCounts: MatchCounts = emptyMatchCounts();
    await searchProperties({ ...criteria, budget_soft: 1600 }, { counts: softCounts });
    expect(softCounts).toEqual(counts);
  });
});
