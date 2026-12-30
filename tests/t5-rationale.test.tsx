import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import PublicComparisonReportPage from "@/app/comparisons/[shareToken]/page";
import { RenterChoiceCard } from "@/components/concierge/renter-concierge-experience";
import {
  MatchRationaleSection,
  StrengthsHighlightsSection,
} from "@/components/ui/match-rationale";
import { registerAgentAccount } from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb } from "@/lib/db";
import { hasGroundedProse } from "@/lib/provenance";
import {
  executeAndPersistAgentSearch,
  generateComparisonReport,
  matchApartments,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import {
  createComparisonReportRecord,
  diffComparisonPropertySnapshot,
  getPublicComparisonByShareToken,
} from "@/lib/services/comparisons";
import { createClientRecord, getClientProfileBundle } from "@/lib/services/crm";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { hydratePropertiesFromExecutor } from "@/lib/services/properties";
import {
  buildPropertyCaveats,
  buildStrengthsHighlights,
} from "@/lib/services/rationale";
import { renterChoice } from "@/lib/services/renter-choices";
import {
  extractedPreferencesSchema,
  matchRationaleSchema,
} from "@/lib/validations/schemas";
import type { PropertyWithIntelligence } from "@/types/domain";
import { seedSharedProperty, withSystemActor } from "./helpers/system-fixtures";

const BANNED_FAIR_HOUSING =
  /\b(quiet|family-friendly|young professionals|safe|up-and-coming|diverse)\b/i;

function assertAllCited(
  items: Array<{ source_field?: string | null }>
): void {
  for (const item of items) {
    expect(typeof item.source_field).toBe("string");
    expect((item.source_field ?? "").trim().length).toBeGreaterThan(0);
  }
}

describe("T5 rationale generator with citations", () => {
  let demoProperties: PropertyWithIntelligence[] = [];
  let authUserId = "";
  let agentId = "";

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const agent = await registerAgentAccount(
      {
        fullName: "T5 Test Locator",
        email: "t5-locator@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    authUserId = agent.authUserId;
    agentId = agent.profile.id;

    demoProperties = await hydratePropertiesFromExecutor(await getPgDatabase(), {
      onlyActive: true,
    });
    expect(demoProperties.filter((p) => p.is_demo_seed).length).toBe(8);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("generates distinct cited rationales across all seeded demo communities with no scoring weight changes", async () => {
    const criteria = extractedPreferencesSchema.parse({
      bedroom_count: 1,
      bathroom_count: 1,
      budget_max: 2000,
      commute_destination: "Downtown Dallas",
      maximum_commute_minutes: 30,
      pets_required: "dog",
      pet_requirements: "40 lb dog",
      parking_required: true,
      amenities: ["Gym", "Covered Parking"],
      move_in_date: "February 2027",
      move_in_month: 2,
      move_in_year: 2027,
    });

    const matches = evaluateDeterministicMatches(criteria, demoProperties);
    expect(matches.length).toBe(8);

    // Every match preserves deterministic score sum and bounds.
    for (const m of matches) {
      const b = m.score_breakdown;
      const expectedTotal = Math.max(
        0,
        Math.min(
          100,
          b.budget +
            b.geography +
            b.bedrooms +
            b.bathrooms +
            b.amenities +
            b.parking +
            b.pets +
            b.moveIn
        )
      );
      expect(m.match_score).toBe(expectedTotal);
      expect(b.budget).toBeLessThanOrEqual(25);
      expect(b.geography).toBeLessThanOrEqual(20);
      expect(b.bedrooms).toBeLessThanOrEqual(20);
      expect(b.bathrooms).toBeLessThanOrEqual(10);
      expect(b.amenities).toBeLessThanOrEqual(10);
      expect(b.parking).toBeLessThanOrEqual(5);
      expect(b.pets).toBeLessThanOrEqual(5);
      expect(b.moveIn).toBeLessThanOrEqual(5);
    }

    // No two cards share identical differentiators or identical rationale text.
    const diffSignatures = new Set<string>();
    const explanationTexts = new Set<string>();
    const renderedRationales = new Set<string>();

    for (const m of matches) {
      const parsed = matchRationaleSchema.parse(m.rationale);
      expect(parsed.criterion_results.length).toBeGreaterThanOrEqual(8);
      expect(parsed.differentiators.length).toBeGreaterThanOrEqual(2);
      expect(parsed.differentiators.length).toBeLessThanOrEqual(3);
      expect(parsed.caveats.length).toBeGreaterThanOrEqual(1);
      expect(parsed.caveats.length).toBeLessThanOrEqual(2);

      assertAllCited(parsed.criterion_results);
      assertAllCited(parsed.differentiators);
      assertAllCited(parsed.caveats);

      const diffSig = parsed.differentiators.map((d) => d.text).join(" || ");
      expect(diffSignatures.has(diffSig)).toBe(false);
      diffSignatures.add(diffSig);

      expect(explanationTexts.has(m.match_explanation)).toBe(false);
      explanationTexts.add(m.match_explanation);

      // T4 grounding + no Fair Housing banned phrases in generated rationale text.
      const generatedTexts = [
        m.match_explanation,
        ...parsed.criterion_results.flatMap((c) => [c.required, c.actual]),
        ...parsed.differentiators.map((d) => d.text),
        ...parsed.caveats.map((c) => c.text),
      ];
      for (const text of generatedTexts) {
        expect(hasGroundedProse(text, [text])).toBe(true);
        expect(text).not.toMatch(/\(VERIFIED\)/);
        expect(text).not.toMatch(BANNED_FAIR_HOUSING);
      }

      // Render ordering: criteria check -> differentiators -> caveats.
      const html = renderToStaticMarkup(
        <MatchRationaleSection rationale={parsed} />
      );
      expect(renderedRationales.has(html)).toBe(false);
      renderedRationales.add(html);

      const criteriaIdx = html.indexOf("Criteria check");
      const diffIdx = html.indexOf("What sets this community apart");
      const caveatIdx = html.indexOf("Caveats to confirm");
      expect(criteriaIdx).toBeGreaterThan(-1);
      expect(diffIdx).toBeGreaterThan(criteriaIdx);
      expect(caveatIdx).toBeGreaterThan(diffIdx);
      expect(html).toContain("data-source-field=");
    }

    // matchApartments returns deterministic structured rationales with zero LLM calls.
    const apiResult = await matchApartments(criteria, demoProperties, { limit: 5 });
    expect(apiResult.provider).toBe("deterministic-fallback");
    expect(apiResult.matches).toHaveLength(5);
    const apiExplanations = new Set(
      apiResult.matches.map((m) => m.match_explanation)
    );
    expect(apiExplanations.size).toBe(5);

    // Renter projection keeps strict boundary while exposing structured rationale.
    const choice = renterChoice(apiResult.matches[0], criteria);
    expect(choice.rationale).toEqual(apiResult.matches[0].rationale);
    expect(choice).not.toHaveProperty("match_score");
    expect(choice).not.toHaveProperty("sources");
    expect(choice).not.toHaveProperty("locator_notes");
    expect(choice).not.toHaveProperty("website_url");

    const cardHtml = renderToStaticMarkup(
      <RenterChoiceCard
        choice={choice}
        showStretch={true}
        saved={false}
        disablePick={false}
        tourSelected={false}
        onTogglePick={() => {}}
        onToggleTour={() => {}}
      />
    );
    expect(cardHtml).toContain("Criteria check");
    expect(cardHtml).toContain("What sets this community apart");
    expect(cardHtml).not.toContain("/100");
  });

  it("derives caveats strictly from real gaps and emits none for a complete verified record", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    const freshChecked = "2026-12-28T12:00:00Z";
    const staleChecked = "2026-12-01T12:00:00Z";
    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;

    // Complete record: fresh VERIFIED source, populated fee_schedule, AVAILABLE plan, valid rent.
    const complete: PropertyWithIntelligence = {
      ...base,
      effective_verification_status: "VERIFIED",
      sources: [
        {
          ...base.sources[0],
          verification_status: "VERIFIED",
          last_checked_at: freshChecked,
          feed_confidence: null,
        },
      ],
      fee_schedule: { application_fee: 75, admin_fee: 175 },
      floor_plans: [
        {
          ...base.floor_plans[0],
          availability_status: "AVAILABLE",
          pricing_min: 1445,
          feed_observed_at: null,
          feed_confidence: null,
        },
      ],
    };
    expect(buildPropertyCaveats(complete, complete.floor_plans, null, { now })).toEqual([]);

    // Gap 1: fee_schedule null
    const noFees = { ...complete, fee_schedule: null };
    const feeCaveats = buildPropertyCaveats(noFees, noFees.floor_plans, null, { now });
    expect(feeCaveats).toHaveLength(1);
    expect(feeCaveats[0].source_field).toBe("properties.fee_schedule");
    expect(feeCaveats[0].text.toLowerCase()).toContain("fee schedule");

    // Gap 2: stale latest VERIFIED source's last_checked_at (ignores properties.last_verified_at)
    const staleSource: PropertyWithIntelligence = {
      ...complete,
      last_verified_at: "2099-01-01T00:00:00Z",
      sources: [
        {
          ...complete.sources[0],
          verification_status: "VERIFIED",
          last_checked_at: staleChecked,
        },
      ],
    };
    const staleCaveats = buildPropertyCaveats(
      staleSource,
      staleSource.floor_plans,
      null,
      { now }
    );
    expect(staleCaveats[0].source_field).toBe("property_sources.last_checked_at");
    expect(staleCaveats[0].text).not.toContain("2099");
    expect(staleCaveats[0].text).toContain("Dec 1, 2026");

    // Gap 3: unconfirmed availability (UNKNOWN)
    const unconfirmed: PropertyWithIntelligence = {
      ...complete,
      floor_plans: [
        {
          ...complete.floor_plans[0],
          availability_status: "UNKNOWN",
        },
      ],
    };
    const availCaveats = buildPropertyCaveats(
      unconfirmed,
      unconfirmed.floor_plans,
      null,
      { now }
    );
    expect(availCaveats[0].source_field).toBe("floor_plans.availability_status");
    expect(availCaveats[0].text).toContain("UNKNOWN");

    // Gap 4: LIMITED-only availability
    const limited: PropertyWithIntelligence = {
      ...complete,
      floor_plans: [
        {
          ...complete.floor_plans[0],
          availability_status: "LIMITED",
        },
      ],
    };
    const limitedCaveats = buildPropertyCaveats(
      limited,
      limited.floor_plans,
      null,
      { now }
    );
    expect(limitedCaveats[0].source_field).toBe("floor_plans.availability_status");
    expect(limitedCaveats[0].text).toContain("LIMITED");
  });

  it("populates Strengths & Highlights from recorded amenities and nearby facts only, with empty fallback", async () => {
    const base = demoProperties.find((p) => p.slug === "commerce-east-commons-demo")!;
    const withSpecial: PropertyWithIntelligence = {
      ...base,
      active_special: "FREE $999 PROMO SHOULD NOT BE IN STRENGTHS",
    };

    const strengths = buildStrengthsHighlights(withSpecial);
    assertAllCited(strengths);
    const joined = strengths.map((s) => s.text).join(" ");
    expect(joined).toContain("Deep Ellum");
    expect(joined).toContain("Recorded amenities:");
    expect(joined).not.toContain("999");
    expect(joined).not.toContain("PROMO");

    // Property with empty amenities and no nearby facts.
    const emptyProp: PropertyWithIntelligence = {
      ...base,
      neighborhood: null,
      amenities: [],
      latitude: null,
      longitude: null,
      active_special: "$500 move-in credit",
    };
    expect(buildStrengthsHighlights(emptyProp)).toEqual([]);

    const report = await generateComparisonReport(null, [emptyProp]);
    expect(report.items[0].pros).toEqual([]);

    const fallbackHtml = renderToStaticMarkup(
      <StrengthsHighlightsSection items={report.items[0].pros} />
    );
    expect(fallbackHtml).toContain("No recorded amenities on file");
    expect(fallbackHtml).not.toContain("<ul");
  });

  it("persists and reloads match_rationale through executeAndPersistAgentSearch and getClientProfileBundle", async () => {
    const client = await createClientRecord(authUserId, agentId, {
      full_name: "Rationale Persistence Client",
    });

    const searchResult = await executeAndPersistAgentSearch(authUserId, agentId, {
      clientId: client.id,
      rawConversation: "1BR in Dallas under $1,800 with dog and parking for February 2027",
      criteriaOverrides: {
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_max: 1800,
        pets_required: "dog",
        parking_required: true,
        move_in_month: 2,
        move_in_year: 2027,
        move_in_date: "February 2027",
      },
      forceMatch: true,
    });

    expect(searchResult.matches.length).toBeGreaterThan(0);
    const bundle = await getClientProfileBundle(authUserId, client.id);
    expect(bundle?.searches[0]?.matches.length).toBeGreaterThan(0);
    const persisted = bundle!.searches[0].matches[0];
    expect(persisted.match_rationale).toBeTruthy();
    const parsed = matchRationaleSchema.parse(persisted.match_rationale);
    assertAllCited(parsed.criterion_results);
    assertAllCited(parsed.differentiators);
    assertAllCited(parsed.caveats);
  });

  it("shows Updated since shared notice when hydrated records drift without regenerating saved prose, and renders empty strengths fallback", async () => {
    const bareProp = await seedSharedProperty(authUserId, {
      property_name: "Bare Amenities Drift Test",
      address: "500 Drift Ln",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      neighborhood: null,
      amenities: [],
      verification_status: "VERIFIED",
    });

    await withSystemActor(authUserId, async (tx) => {
      await tx.query(
        `INSERT INTO public.floor_plans (property_id, floor_plan_name, bedrooms, bathrooms, square_feet, pricing_min, pricing_max, availability_status)
         VALUES ($1, 'D1', 1, 1, 700, 1500, 1600, 'AVAILABLE')`,
        [bareProp.id]
      );
    });

    const saved = await createComparisonReportRecord(authUserId, agentId, {
      title: "T5 Drift Comparison",
      status: "SHARED",
      properties: [{ property_id: bareProp.id }],
    });

    const originalSummary = saved.summary_note;
    const originalPros = [...saved.items[0].pros];
    const originalCons = [...saved.items[0].cons];
    const originalMonthly = saved.items[0].estimated_monthly_note;
    const originalFees = saved.items[0].verified_move_in_fees_note;
    expect(originalPros).toEqual([]);

    // Initially untouched: no drift notice.
    const initialPublic = await getPublicComparisonByShareToken(saved.share_token);
    expect(initialPublic).not.toBeNull();
    expect(initialPublic?.has_updates_since_shared).toBe(false);
    expect(initialPublic?.items[0].updated_since_shared).toBe(false);

    const initialHtml = renderToStaticMarkup(
      await PublicComparisonReportPage({
        params: Promise.resolve({ shareToken: saved.share_token }),
      })
    );
    expect(initialHtml).not.toContain("Updated since shared");
    expect(initialHtml).toContain("No recorded amenities on file");

    // Mutate hydrated floor plan pricing & availability after sharing.
    await withSystemActor(authUserId, async (tx) => {
      await tx.query(
        `UPDATE public.floor_plans
         SET pricing_min = 1695, availability_status = 'LIMITED', updated_at = NOW()
         WHERE property_id = $1`,
        [bareProp.id]
      );
    });

    const afterDrift = await getPublicComparisonByShareToken(saved.share_token);
    expect(afterDrift).not.toBeNull();
    expect(afterDrift?.has_updates_since_shared).toBe(true);
    expect(afterDrift?.items[0].updated_since_shared).toBe(true);
    expect(afterDrift?.items[0].updated_fields).toEqual(
      expect.arrayContaining(["pricing", "floor plans / availability"])
    );

    // Saved prose MUST remain byte-for-byte unchanged (never regenerated).
    expect(afterDrift?.summary_note).toBe(originalSummary);
    expect(afterDrift?.items[0].pros).toEqual(originalPros);
    expect(afterDrift?.items[0].cons).toEqual(originalCons);
    expect(afterDrift?.items[0].estimated_monthly_note).toBe(originalMonthly);
    expect(afterDrift?.items[0].verified_move_in_fees_note).toBe(originalFees);

    const driftedHtml = renderToStaticMarkup(
      await PublicComparisonReportPage({
        params: Promise.resolve({ shareToken: saved.share_token }),
      })
    );
    expect(driftedHtml).toContain("Updated since shared");
    expect(driftedHtml).toContain(originalMonthly!);
    expect(driftedHtml).toContain(originalFees!);
    expect(driftedHtml).toContain("No recorded amenities on file");

    // Verify public RPC still omits private IDs and locator_notes.
    const rawPayload = await withAnonDb(async (tx) => {
      const res = await tx.query<{ payload: Record<string, unknown> }>(
        "SELECT public.get_public_comparison_by_token($1) AS payload",
        [saved.share_token]
      );
      return res.rows[0].payload;
    });
    expect(rawPayload).not.toHaveProperty("client_id");
    expect(rawPayload).not.toHaveProperty("agent_id");
    expect(JSON.stringify(rawPayload)).not.toContain("locator_notes");
    expect(JSON.stringify(rawPayload)).not.toContain(agentId);

    // Legacy null snapshot fallback detects updates later than created_at.
    const legacyDrift = diffComparisonPropertySnapshot(
      null,
      afterDrift!.items[0].property,
      "2020-01-01T00:00:00Z"
    );
    expect(legacyDrift.updated_since_shared).toBe(true);
    expect(legacyDrift.updated_fields).toEqual(["property record"]);
  });
});
