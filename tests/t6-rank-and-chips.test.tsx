import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import ClientDetailPage from "@/app/dashboard/clients/[id]/page";
import DashboardSearchPage from "@/app/dashboard/search/page";
import { RenterChoiceCard } from "@/components/concierge/renter-concierge-experience";
import {
  AiSearchWorkspace,
  LocatorMatchCard,
} from "@/components/dashboard/ai-search-workspace";
import { ClientDetailView } from "@/components/dashboard/client-detail-view";
import { LocatorAiAssistant } from "@/components/dashboard/locator-ai-assistant";
import {
  MatchRankAndChips,
  ScoreDebugBreakdown,
} from "@/components/ui/match-rank-chips";
import * as authService from "@/lib/auth/service";
import { registerAgentAccount } from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { hasGroundedProse } from "@/lib/provenance";
import {
  executeAndPersistAgentSearch,
  matchApartments,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import { createClientRecord, getClientProfileBundle } from "@/lib/services/crm";
import {
  MATCH_TIE_BREAK_CHAIN,
  compareMatches,
  evaluateDeterministicMatches,
} from "@/lib/services/matching";
import { hydratePropertiesFromExecutor } from "@/lib/services/properties";
import {
  MAX_REASON_CHIPS,
  assignRanksAndReasonChips,
} from "@/lib/services/reason-chips";
import { renterChoice } from "@/lib/services/renter-choices";
import {
  extractedPreferencesSchema,
  matchReasonChipsSchema,
} from "@/lib/validations/schemas";
import type { PropertyWithIntelligence } from "@/types/domain";

const BANNED_FAIR_HOUSING =
  /\b(quiet|family-friendly|young professionals|safe|up-and-coming|diverse)\b/i;

function chipLabelSet(chips: ReadonlyArray<{ label: string }>): Set<string> {
  return new Set(chips.map((c) => c.label.trim().toLowerCase()));
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function cloneWithOverrides(
  base: PropertyWithIntelligence,
  overrides: Partial<PropertyWithIntelligence> & {
    rent?: number;
    bedrooms?: number;
    bathrooms?: number;
    availability_status?: "AVAILABLE" | "LIMITED" | "WAITLIST" | "UNKNOWN";
    verified_checked_at?: string;
  }
): PropertyWithIntelligence {
  const {
    rent,
    bedrooms,
    bathrooms,
    availability_status,
    verified_checked_at,
    ...rest
  } = overrides;
  const plan0 = base.floor_plans[0];
  const src0 = base.sources[0];
  const nextPlans = rest.floor_plans ?? [
    {
      ...plan0,
      property_id: rest.id ?? base.id,
      bedrooms: bedrooms ?? plan0.bedrooms,
      bathrooms: bathrooms ?? plan0.bathrooms,
      pricing_min: rent === undefined ? plan0.pricing_min : rent,
      pricing_max: rent === undefined ? plan0.pricing_max : rent,
      availability_status: availability_status ?? plan0.availability_status,
    },
  ];
  const nextSources = rest.sources ?? [
    {
      ...src0,
      property_id: rest.id ?? base.id,
      verification_status: "VERIFIED",
      last_checked_at: verified_checked_at ?? src0.last_checked_at,
    },
  ];
  return {
    ...base,
    ...rest,
    floor_plans: nextPlans,
    sources: nextSources,
    min_rent:
      rest.min_rent !== undefined
        ? rest.min_rent
        : rent === undefined
          ? base.min_rent
          : rent,
    max_rent:
      rest.max_rent !== undefined
        ? rest.max_rent
        : rent === undefined
          ? base.max_rent
          : rent,
  };
}

function assertValidChips(
  chips: ReadonlyArray<{ label: string; source_field: string; kind: string }>
) {
  expect(chips.length).toBeGreaterThanOrEqual(1);
  expect(chips.length).toBeLessThanOrEqual(MAX_REASON_CHIPS);
  const parsed = matchReasonChipsSchema.parse(chips);
  for (const chip of parsed) {
    expect(chip.source_field.trim().length).toBeGreaterThan(0);
    expect(hasGroundedProse(chip.label, [chip.label])).toBe(true);
    expect(chip.label).not.toMatch(/\(VERIFIED\)/);
    expect(chip.label).not.toMatch(BANNED_FAIR_HOUSING);
  }
}

describe("T6 rank plus reason chips, score retired from UI", () => {
  let demoProperties: PropertyWithIntelligence[] = [];
  let fixture200: PropertyWithIntelligence[] = [];
  let agentA = { authUserId: "", profileId: "" };
  let agentB = { authUserId: "", profileId: "" };

  const baseCriteria = extractedPreferencesSchema.parse({
    preferred_cities: ["Dallas"],
    bedroom_count: 1,
    bathroom_count: 1,
    budget_max: 2000,
    commute_destination: "Downtown Dallas",
    maximum_commute_minutes: 30,
    pets_required: "dog",
    pet_requirements: "40 lb dog",
    parking_required: true,
    parking_requirements: "covered parking",
    amenities: ["Gym", "Covered Parking"],
    move_in_date: "February 2027",
    move_in_month: 2,
    move_in_year: 2027,
  });

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const a = await registerAgentAccount(
      {
        fullName: "T6 Locator Alpha",
        email: "t6-alpha@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    agentA = { authUserId: a.authUserId, profileId: a.profile.id };

    const b = await registerAgentAccount(
      {
        fullName: "T6 Locator Beta",
        email: "t6-beta@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    agentB = { authUserId: b.authUserId, profileId: b.profile.id };

    demoProperties = await hydratePropertiesFromExecutor(await getPgDatabase(), {
      onlyActive: true,
    });
    expect(demoProperties.filter((p) => p.is_demo_seed).length).toBe(8);

    const rawFixture = fs.readFileSync(
      path.join(process.cwd(), "fixtures", "t6-200-properties.json"),
      "utf8"
    );
    fixture200 = JSON.parse(rawFixture) as PropertyWithIntelligence[];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("keeps scoring weights unchanged and derives ordinal ranks and expected reason chips on seeded demo communities", () => {
    const matches = evaluateDeterministicMatches(baseCriteria, demoProperties);
    expect(matches).toHaveLength(8);

    // Every match preserves exact component sum and unchanged max weights.
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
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
      expect(m.rank).toBe(i + 1);
      expect(m.match_score).toBe(expectedTotal);
      expect(b.budget).toBeLessThanOrEqual(25);
      expect(b.geography).toBeLessThanOrEqual(20);
      expect(b.bedrooms).toBeLessThanOrEqual(20);
      expect(b.bathrooms).toBeLessThanOrEqual(10);
      expect(b.amenities).toBeLessThanOrEqual(10);
      expect(b.parking).toBeLessThanOrEqual(5);
      expect(b.pets).toBeLessThanOrEqual(5);
      expect(b.moveIn).toBeLessThanOrEqual(5);
      assertValidChips(m.reason_chips);
    }

    // Passing Dallas demo set should surface the expected example chips.
    const dallasDemos = demoProperties.filter(
      (p) => p.city === "Dallas" && p.effective_verification_status === "VERIFIED"
    );
    const dallasMatches = evaluateDeterministicMatches(baseCriteria, dallasDemos);
    const allLabels = dallasMatches.flatMap((m) =>
      m.reason_chips.map((c) => c.label.toLowerCase())
    );
    expect(allLabels).toContain("monthly fees not recorded");
    expect(allLabels).toContain("lowest rent in results");
    expect(allLabels).toContain("closest to downtown");
    expect(allLabels).toContain("gym on record");
  });

  it("filters hard-failed matches BEFORE slicing top 8 in matchApartments", async () => {
    const base = demoProperties.find(
      (p) => p.slug === "mckinney-trail-lofts-demo"
    )!;

    // Case 1: 3 passing + 10 failing -> returns ONLY 3 (never pads with hard-fails).
    const passing3 = [1, 2, 3].map((n) =>
      cloneWithOverrides(base, {
        id: `10000000-0000-4000-8000-00000000000${n}`,
        slug: `pass-${n}`,
        property_name: `Passing Community ${n}`,
        rent: 1400 + n * 25,
      })
    );
    const failing10 = Array.from({ length: 10 }, (_, idx) =>
      cloneWithOverrides(base, {
        id: `20000000-0000-4000-8000-0000000000${String(idx + 1).padStart(2, "0")}`,
        slug: `fail-${idx + 1}`,
        property_name: `Failing Community ${idx + 1}`,
        rent: 2600 + idx * 50,
      })
    );

    const res3 = await matchApartments(baseCriteria, [...failing10, ...passing3]);
    expect(res3.matches).toHaveLength(3);
    expect(res3.matches.every((m) => m.hard_requirement_passed)).toBe(true);
    expect(res3.matches.map((m) => m.rank)).toEqual([1, 2, 3]);

    // Case 2: 10 passing + 5 failing -> returns exactly 8, all passing.
    const passing10 = Array.from({ length: 10 }, (_, idx) =>
      cloneWithOverrides(base, {
        id: `30000000-0000-4000-8000-0000000000${String(idx + 1).padStart(2, "0")}`,
        slug: `pass10-${idx + 1}`,
        property_name: `Passing Ten ${idx + 1}`,
        rent: 1350 + idx * 30,
      })
    );
    const res8 = await matchApartments(baseCriteria, [
      ...failing10.slice(0, 5),
      ...passing10,
    ]);
    expect(res8.matches).toHaveLength(8);
    expect(res8.matches.every((m) => m.hard_requirement_passed)).toBe(true);
    expect(res8.matches.map((m) => m.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("enforces the documented tie-break chain: price asc, latest VERIFIED source last_checked_at desc, distance asc", () => {
    expect(MATCH_TIE_BREAK_CHAIN).toEqual([
      "price_asc",
      "latest_verified_source_last_checked_at_desc",
      "distance_asc",
    ]);

    const base = demoProperties.find(
      (p) => p.slug === "mckinney-trail-lofts-demo"
    )!;
    const sameChecked = "2026-12-27T12:00:00.000Z";
    const newerChecked = "2026-12-29T12:00:00.000Z";
    const olderChecked = "2026-12-20T12:00:00.000Z";

    // 1. Price asc (nulls last)
    const pLow = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000001",
      slug: "tie-price-low",
      property_name: "Low Price",
      rent: 1400,
      verified_checked_at: sameChecked,
    });
    const pHigh = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000002",
      slug: "tie-price-high",
      property_name: "High Price",
      rent: 1550,
      verified_checked_at: newerChecked,
    });
    const priceTie = evaluateDeterministicMatches(baseCriteria, [pHigh, pLow]);
    expect(priceTie[0].match_score).toBe(priceTie[1].match_score);
    expect(priceTie.map((m) => m.property_id)).toEqual([pLow.id, pHigh.id]);

    // 2. Latest VERIFIED source's last_checked_at desc (ignores properties.last_verified_at & non-VERIFIED sources)
    const pStaleVerifiedButFakeHistory = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000003",
      slug: "tie-date-older-verified",
      property_name: "Older Verified Fake History",
      rent: 1500,
      last_verified_at: "2099-01-01T12:00:00.000Z",
      sources: [
        {
          ...base.sources[0],
          property_id: "40000000-0000-4000-8000-000000000003",
          verification_status: "VERIFIED",
          last_checked_at: olderChecked,
        },
        {
          ...base.sources[0],
          id: "41000000-0000-4000-8000-000000000003",
          property_id: "40000000-0000-4000-8000-000000000003",
          verification_status: "NEEDS_CONFIRMATION",
          last_checked_at: "2026-12-30T12:00:00.000Z",
        },
      ],
    });
    const pNewerVerified = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000004",
      slug: "tie-date-newer-verified",
      property_name: "Newer Verified",
      rent: 1500,
      last_verified_at: "2020-01-01T12:00:00.000Z",
      verified_checked_at: newerChecked,
    });
    const dateTie = evaluateDeterministicMatches(baseCriteria, [
      pStaleVerifiedButFakeHistory,
      pNewerVerified,
    ]);
    expect(dateTie[0].match_score).toBe(dateTie[1].match_score);
    expect(dateTie.map((m) => m.property_id)).toEqual([
      pNewerVerified.id,
      pStaleVerifiedButFakeHistory.id,
    ]);

    // 3. Distance asc to resolved hub (Downtown Dallas: 32.7791, -96.8003; nulls last)
    const pNear = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000005",
      slug: "tie-dist-near",
      property_name: "Near Downtown",
      rent: 1500,
      verified_checked_at: sameChecked,
      latitude: 32.782,
      longitude: -96.801,
    });
    const pFar = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000006",
      slug: "tie-dist-far",
      property_name: "Farther Downtown",
      rent: 1500,
      verified_checked_at: sameChecked,
      latitude: 32.815,
      longitude: -96.801,
    });
    const pNoCoords = cloneWithOverrides(base, {
      id: "40000000-0000-4000-8000-000000000007",
      slug: "tie-dist-null",
      property_name: "No Coordinates",
      rent: 1500,
      verified_checked_at: sameChecked,
      latitude: null,
      longitude: null,
    });
    const distTie = evaluateDeterministicMatches(baseCriteria, [
      pNoCoords,
      pFar,
      pNear,
    ]);
    expect(distTie[0].match_score).toBe(distTie[1].match_score);
    expect(distTie.map((m) => m.property_id)).toEqual([
      pNear.id,
      pFar.id,
      pNoCoords.id,
    ]);
    // Direct comparator sanity check (nulls last)
    expect(compareMatches(distTie[0], distTie[2], baseCriteria)).toBeLessThan(0);
  });

  it("ensures no two adjacent items share all reason chips across the 200-record fixture and stays stable across re-renders and input order", async () => {
    expect(fixture200).toHaveLength(200);

    const run1 = evaluateDeterministicMatches(baseCriteria, fixture200);
    expect(run1).toHaveLength(200);

    for (let i = 0; i < run1.length; i++) {
      expect(run1[i].rank).toBe(i + 1);
      assertValidChips(run1[i].reason_chips);
      if (i > 0) {
        const prevSet = chipLabelSet(run1[i - 1].reason_chips);
        const currSet = chipLabelSet(run1[i].reason_chips);
        expect(setsEqual(prevSet, currSet)).toBe(false);
      }
    }

    // Reversed input order must yield identical rank, order, and reason chips.
    const reversed = [...fixture200].reverse();
    const run2 = evaluateDeterministicMatches(baseCriteria, reversed);
    expect(
      run2.map((m) => ({
        id: m.property_id,
        rank: m.rank,
        chips: m.reason_chips,
      }))
    ).toEqual(
      run1.map((m) => ({
        id: m.property_id,
        rank: m.rank,
        chips: m.reason_chips,
      }))
    );

    // matchApartments returns top 8 hard-passing items with distinct adjacent chips.
    const top8 = await matchApartments(baseCriteria, fixture200);
    expect(top8.matches).toHaveLength(8);
    expect(top8.matches.every((m) => m.hard_requirement_passed)).toBe(true);
    for (let i = 0; i < top8.matches.length; i++) {
      expect(top8.matches[i].rank).toBe(i + 1);
      assertValidChips(top8.matches[i].reason_chips);
      if (i > 0) {
        expect(
          setsEqual(
            chipLabelSet(top8.matches[i - 1].reason_chips),
            chipLabelSet(top8.matches[i].reason_chips)
          )
        ).toBe(false);
      }
    }

    // Re-running assignRanksAndReasonChips is strictly idempotent.
    const reAssigned = assignRanksAndReasonChips(baseCriteria, top8.matches);
    expect(reAssigned.map((m) => m.reason_chips)).toEqual(
      top8.matches.map((m) => m.reason_chips)
    );
  });

  it("hides numeric score on renter and default locator UIs, retains match_score in API/persistence, and restricts ?debug=score to the owning locator", async () => {
    const client = await createClientRecord(agentA.authUserId, agentA.profileId, {
      full_name: "T6 Visibility Client",
    });

    const searchResult = await executeAndPersistAgentSearch(
      agentA.authUserId,
      agentA.profileId,
      {
        clientId: client.id,
        rawConversation:
          "1BR in Dallas under $2,000 with dog and covered parking for February 2027",
        criteriaOverrides: baseCriteria,
        forceMatch: true,
      }
    );
    expect(searchResult.matches.length).toBeGreaterThan(0);

    // API / service response still contains match_score & score_breakdown.
    const topMatch = searchResult.matches[0];
    expect(typeof topMatch.match_score).toBe("number");
    expect(topMatch.score_breakdown).toBeDefined();
    expect(topMatch.rank).toBe(1);
    assertValidChips(topMatch.reason_chips);

    // Persistence round-trip via getClientProfileBundle preserves rank, chips, score, breakdown.
    const bundleA = await getClientProfileBundle(agentA.authUserId, client.id);
    expect(bundleA).not.toBeNull();
    const persistedMatches = bundleA!.searches[0].matches;
    expect(persistedMatches.map((m) => m.match_rank)).toEqual(
      persistedMatches.map((_, idx) => idx + 1)
    );
    expect(persistedMatches[0].reason_chips).toEqual(topMatch.reason_chips);
    expect(persistedMatches[0].match_score).toBe(topMatch.match_score);
    expect(persistedMatches[0].score_breakdown).toEqual(topMatch.score_breakdown);

    // Cross-tenant isolation: Agent B cannot read Agent A's client bundle.
    const bundleB = await getClientProfileBundle(agentB.authUserId, client.id);
    expect(bundleB).toBeNull();

    // Renter projection + RenterChoiceCard: rank & chips only, zero score leakage.
    const choice = renterChoice(topMatch, baseCriteria);
    expect(choice.rank).toBe(1);
    expect(choice.reason_chips).toEqual(topMatch.reason_chips);
    expect(choice).not.toHaveProperty("match_score");
    expect(choice).not.toHaveProperty("score_breakdown");

    const renterHtml1 = renderToStaticMarkup(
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
    const renterHtml2 = renderToStaticMarkup(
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
    expect(renterHtml1).toBe(renterHtml2);
    expect(renterHtml1).toContain("#1");
    expect(renterHtml1).toContain(choice.reason_chips[0].label);
    expect(renterHtml1).not.toContain("/100");
    expect(renterHtml1).not.toContain("Fit Index");
    expect(renterHtml1).not.toContain("score-debug-breakdown");

    // Locator desk default UI: hides numeric score, renders rank + chips stably.
    const locatorCard1 = renderToStaticMarkup(
      <LocatorMatchCard match={topMatch} checked={false} onToggle={() => {}} />
    );
    const locatorCard2 = renderToStaticMarkup(
      <LocatorMatchCard match={topMatch} checked={false} onToggle={() => {}} />
    );
    expect(locatorCard1).toBe(locatorCard2);
    expect(locatorCard1).toContain("#1");
    expect(locatorCard1).toContain(topMatch.reason_chips[0].label);
    expect(locatorCard1).not.toContain("/100");
    expect(locatorCard1).not.toContain("Fit Index");
    expect(locatorCard1).not.toContain("score-debug-breakdown");

    const workspaceHtml = renderToStaticMarkup(
      <AiSearchWorkspace clients={[bundleA!.client]} recentSearches={[]} />
    );
    expect(workspaceHtml).not.toContain("Fit Index");
    expect(workspaceHtml).not.toContain("Find &amp; Score");
    expect(workspaceHtml).toContain("Find Matching Apartments");

    const assistantHtml = renderToStaticMarkup(
      <LocatorAiAssistant
        open={true}
        onClose={() => {}}
        clients={[bundleA!.client]}
        debugScore={false}
      />
    );
    expect(assistantHtml).not.toContain("/100");
    expect(assistantHtml).not.toContain("score-debug-breakdown");

    const serializedBundleA = JSON.parse(
      JSON.stringify(bundleA!)
    ) as NonNullable<typeof bundleA>;

    const detailDefault1 = renderToStaticMarkup(
      <ClientDetailView initialBundle={serializedBundleA} properties={[]} />
    );
    const detailDefault2 = renderToStaticMarkup(
      <ClientDetailView initialBundle={serializedBundleA} properties={[]} />
    );
    expect(detailDefault1).toBe(detailDefault2);
    expect(detailDefault1).toContain("#1");
    expect(detailDefault1).toContain(topMatch.reason_chips[0].label);
    expect(detailDefault1).not.toContain("/100");
    expect(detailDefault1).not.toContain("Fit Index");
    expect(detailDefault1).not.toContain("score-debug-breakdown");

    // Owning locator with ?debug=score sees the component breakdown.
    const locatorDebugHtml = renderToStaticMarkup(
      <LocatorMatchCard
        match={topMatch}
        checked={false}
        onToggle={() => {}}
        debugScore={true}
      />
    );
    expect(locatorDebugHtml).toContain("score-debug-breakdown");
    expect(locatorDebugHtml).toContain(`${topMatch.match_score}/100`);
    for (const label of [
      "Budget",
      "Geography",
      "Bedrooms",
      "Bathrooms",
      "Amenities",
      "Parking",
      "Pets",
      "Move-in",
    ]) {
      expect(locatorDebugHtml).toContain(label);
    }

    const detailDebugHtml = renderToStaticMarkup(
      <ClientDetailView
        initialBundle={serializedBundleA}
        properties={[]}
        debugScore={true}
      />
    );
    expect(detailDebugHtml).toContain("score-debug-breakdown");
    expect(detailDebugHtml).toContain(`${topMatch.match_score}/100`);

    // Verify Server Component prop wiring for ?debug=score ownership gating.
    const sessionSpy = vi
      .spyOn(authService, "requireAgentSession")
      .mockResolvedValue({
        authUserId: agentA.authUserId,
        profile: { id: agentA.profileId } as never,
      });

    const searchDefaultEl = (await DashboardSearchPage({
      searchParams: Promise.resolve({ clientId: client.id }),
    })) as React.ReactElement<{ debugScore?: boolean }>;
    expect(searchDefaultEl.props.debugScore).toBe(false);

    const searchDebugEl = (await DashboardSearchPage({
      searchParams: Promise.resolve({ clientId: client.id, debug: "score" }),
    })) as React.ReactElement<{ debugScore?: boolean }>;
    expect(searchDebugEl.props.debugScore).toBe(true);

    const detailDefaultEl = (await ClientDetailPage({
      params: Promise.resolve({ id: client.id }),
      searchParams: Promise.resolve({}),
    })) as React.ReactElement<{ debugScore?: boolean }>;
    expect(detailDefaultEl.props.debugScore).toBe(false);

    const detailDebugEl = (await ClientDetailPage({
      params: Promise.resolve({ id: client.id }),
      searchParams: Promise.resolve({ debug: "score" }),
    })) as React.ReactElement<{ debugScore?: boolean }>;
    expect(detailDebugEl.props.debugScore).toBe(true);

    sessionSpy.mockResolvedValue({
      authUserId: agentB.authUserId,
      profile: { id: agentB.profileId } as never,
    });
    await expect(
      ClientDetailPage({
        params: Promise.resolve({ id: client.id }),
        searchParams: Promise.resolve({ debug: "score" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");

    const chipStandalone = renderToStaticMarkup(
      <MatchRankAndChips rank={1} chips={topMatch.reason_chips} />
    );
    expect(chipStandalone).toContain("data-match-rank=\"1\"");

    const breakdownStandalone = renderToStaticMarkup(
      <ScoreDebugBreakdown
        matchScore={topMatch.match_score}
        breakdown={topMatch.score_breakdown}
      />
    );
    expect(breakdownStandalone).toContain("Score debug breakdown");
  });
});
