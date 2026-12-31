import React from "react";
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

import {
  RenterChoiceCard,
  RenterConciergeExperience,
} from "@/components/concierge/renter-concierge-experience";
import { LocatorMatchCard } from "@/components/dashboard/ai-search-workspace";
import { registerAgentAccount } from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { lintFairHousingProse } from "@/lib/fair-housing-lint";
import {
  UNCONFIRMED_TIER_MAX_AGE_DAYS,
  VERIFIED_TIER_MAX_AGE_DAYS,
  emptyMatchCounts,
  formatMatchDenominator,
  hasGroundedProse,
} from "@/lib/provenance";
import {
  matchApartments,
  resetOpenAiClientForTests,
  searchProperties,
} from "@/lib/services/ai-locator";
import {
  MATCH_TIE_BREAK_CHAIN,
  classifyMatchTier,
  evaluateDeterministicMatches,
} from "@/lib/services/matching";
import { hydratePropertiesFromExecutor } from "@/lib/services/properties";
import { buildPropertyCaveats } from "@/lib/services/rationale";
import {
  renterChoice,
  renterMatchesWithCounts,
} from "@/lib/services/renter-choices";
import { formatDateShort } from "@/lib/utils";
import {
  extractedPreferencesSchema,
  matchRationaleSchema,
} from "@/lib/validations/schemas";
import type {
  FeeSchedule,
  MatchCounts,
  PropertyWithIntelligence,
  PublicAgentProfile,
  VerificationStatus,
} from "@/types/domain";
import { withSystemActor } from "./helpers/system-fixtures";

function cloneProperty(
  base: PropertyWithIntelligence,
  overrides: Partial<PropertyWithIntelligence> & {
    id: string;
    property_name: string;
    status: VerificationStatus;
    checkedAt: string;
    rent?: number;
    bedrooms?: number;
    bathrooms?: number;
    availability_status?: "AVAILABLE" | "LIMITED" | "WAITLIST" | "UNKNOWN";
  }
): PropertyWithIntelligence {
  const {
    id,
    property_name,
    status,
    checkedAt,
    rent,
    bedrooms,
    bathrooms,
    availability_status,
    ...rest
  } = overrides;
  const plan0 = base.floor_plans[0];
  const src0 = base.sources[0];
  const floor_plans = rest.floor_plans ?? [
    {
      ...plan0,
      id: randomUUID(),
      property_id: id,
      bedrooms: bedrooms ?? plan0.bedrooms,
      bathrooms: bathrooms ?? plan0.bathrooms,
      pricing_min: rent === undefined ? plan0.pricing_min : rent,
      pricing_max: rent === undefined ? plan0.pricing_max : rent,
      availability_status: availability_status ?? plan0.availability_status,
    },
  ];
  const sources = rest.sources ?? [
    {
      ...src0,
      id: randomUUID(),
      property_id: id,
      verification_status: status,
      last_checked_at: checkedAt,
    },
  ];
  return {
    ...base,
    ...rest,
    id,
    slug: `${property_name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id.slice(0, 6)}`,
    property_name,
    is_demo_seed: false,
    effective_verification_status: status,
    floor_plans,
    sources,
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

describe("Tiered inventory matching (verified vs. unconfirmed)", () => {
  const FIXED_NOW = new Date("2026-12-30T12:00:00.000Z");
  const FRESH_2D = "2026-12-28T12:00:00.000Z";
  const STALE_10D = "2026-12-20T12:00:00.000Z";
  const NEEDS_20D = "2026-12-10T12:00:00.000Z";
  const OUTDATED_31D = "2026-11-29T12:00:00.000Z";

  let demoProperties: PropertyWithIntelligence[] = [];
  let publicAgent: PublicAgentProfile;

  const baseCriteria = extractedPreferencesSchema.parse({
    preferred_cities: ["Dallas"],
    bedroom_count: 1,
    bathroom_count: 1,
    budget_max: 1650,
    pets_required: "dog",
    pet_requirements: "40 lb dog",
    parking_required: true,
    move_in_month: 2,
    move_in_year: 2027,
    move_in_date: "February 2027",
  });

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const agent = await registerAgentAccount(
      {
        fullName: "Tiered Test Locator",
        email: "tiered-locator@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    publicAgent = {
      id: agent.profile.id,
      full_name: agent.profile.full_name,
      email: agent.profile.email,
      phone: agent.profile.phone,
      agent_slug: agent.profile.agent_slug,
      business_name: agent.profile.business_name,
      profile_image: agent.profile.profile_image,
      bio: agent.profile.bio,
      market_focus: agent.profile.market_focus,
    };

    demoProperties = await hydratePropertiesFromExecutor(await getPgDatabase(), {
      onlyActive: true,
    });
    expect(demoProperties.filter((p) => p.is_demo_seed)).toHaveLength(8);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("enforces SQL eligibility, OUTDATED exclusion, revoked rights, and tiered counts on real PGlite migrations", async () => {
    const db = await getPgDatabase();
    const uid = randomUUID();
    await db.query(
      "insert into auth.users(id,email,encrypted_password) values($1,'tier-admin@example.invalid','x')",
      [uid]
    );
    await db.query("insert into intake.admins(user_id) values($1)", [uid]);

    const sites = [
      { key: "75201:101freshst", name: "Fresh Verified Court", street: "101 Fresh Street", rent: 1400 },
      { key: "75201:102stalest", name: "Stale Verified Court", street: "102 Stale Street", rent: 1450 },
      { key: "75201:103needsst", name: "Needs Confirm Court", street: "103 Needs Street", rent: 1500 },
      { key: "75201:104oldst", name: "Aged Outdated Court", street: "104 Old Street", rent: 1350 },
      { key: "75201:105flagst", name: "Flagged Outdated Court", street: "105 Flag Street", rent: 1375 },
    ];

    for (const s of sites) {
      await db.query(
        `insert into intake.official_community_staging(
           site_key,property_name,address,city,state,postal_code,phone,website_url,
           operator_brand,source_url,source_type,checked_on,phone_type,review_status
         ) values($1,$2,$3,'Dallas','TX','75201','+12145550100','https://example.invalid',
                  'Test','https://example.invalid','official_community_website',current_date,
                  'published leasing contact; not phone-confirmed','held')`,
        [s.key, s.name, s.street]
      );
      await db.query(
        "insert into intake.independent_directory_release(site_key,batch) values($1,'tiered-test')",
        [s.key]
      );
      await db.query(
        `insert into intake.directory_fact_evidence
         select site_key,f,v,'https://example.invalid','https://example.invalid',current_date,'express_grant','Synthetic evidence'
         from intake.official_community_staging
         cross join lateral (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v)
         where site_key=$1`,
        [s.key]
      );
    }

    const callInventory = async (q: object) =>
      withSystemActor(uid, async (tx) => {
        const res = await tx.query<{ v: { property: string } }>(
          "select public.inventory_review($1::jsonb) v",
          [JSON.stringify(q)]
        );
        return res.rows[0].v;
      });

    const criteria = extractedPreferencesSchema.parse({
      preferred_cities: ["Dallas"],
      bedroom_count: 1,
      bathroom_count: 1,
      budget_max: 1475,
    });
    // Capture demo Dallas baseline before adding synthetic communities (4 Dallas demos are VERIFIED).
    const baselineCounts: MatchCounts = emptyMatchCounts();
    const baselineDemos = await searchProperties(criteria, { counts: baselineCounts });
    expect(baselineDemos.every((p) => p.is_demo_seed)).toBe(true);

    const expiry = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const ids: Record<string, string> = {};
    for (const s of sites) {
      const result = await callInventory({
        op: "verify",
        site: s.key,
        name: s.name,
        street: s.street,
        confirmed: true,
        layout: "A1",
        beds: 1,
        baths: 1,
        rent: s.rent,
        reference: "synthetic authorization ref",
        expiry,
      });
      ids[s.key] = result.property;
    }

    // Age plan_checks and matching property_sources together to simulate natural aging.
    const ageCheck = async (siteKey: string, interval: string, status: VerificationStatus) => {
      await db.query(
        `update intake.plan_checks set checked = now() - interval '${interval}' where site_key = $1`,
        [siteKey]
      );
      await db.query(
        `update public.property_sources ps
         set last_checked_at = c.checked, verification_status = $2
         from intake.plan_checks c
         where c.site_key = $1 and ps.id = c.source_id`,
        [siteKey, status]
      );
    };

    await ageCheck("75201:102stalest", "10 days", "VERIFIED");
    await ageCheck("75201:103needsst", "20 days", "NEEDS_CONFIRMATION");
    await ageCheck("75201:104oldst", "31 days", "VERIFIED");
    await ageCheck("75201:105flagst", "10 days", "VERIFIED");
    // A newer OUTDATED source must exclude Flagged Outdated Court even though its 10d check exists.
    await db.query(
      `insert into public.property_sources(property_id,source_name,source_type,verification_status,last_checked_at)
       values($1,'Manual Audit','MANUAL_ENTRY','OUTDATED',now() - interval '2 days')`,
      [ids["75201:105flagst"]]
    );

    const counts: MatchCounts = emptyMatchCounts();
    const candidates = (await searchProperties(criteria, { counts })).filter(
      (p) => !p.is_demo_seed
    );
    const byId = new Map(candidates.map((p) => [p.id, p]));

    expect(byId.has(ids["75201:101freshst"])).toBe(true);
    expect(byId.has(ids["75201:102stalest"])).toBe(true);
    expect(byId.has(ids["75201:103needsst"])).toBe(false); // rent 1500 > 1475 budget filter
    expect(byId.has(ids["75201:104oldst"])).toBe(false); // > 30 days OUTDATED
    expect(byId.has(ids["75201:105flagst"])).toBe(false); // latest source OUTDATED

    // Delta above demo baseline: 1 verified (1/1 in budget) and 2 unconfirmed (1/2 in budget); OUTDATED excluded.
    expect(counts.verified_evaluated_count - baselineCounts.verified_evaluated_count).toBe(1);
    expect(counts.verified_in_budget_count - baselineCounts.verified_in_budget_count).toBe(1);
    expect(counts.unconfirmed_evaluated_count - baselineCounts.unconfirmed_evaluated_count).toBe(2);
    expect(counts.unconfirmed_in_budget_count - baselineCounts.unconfirmed_in_budget_count).toBe(1);

    // Raise budget to admit Needs Confirm Court into the unconfirmed tier too.
    const wideCriteria = extractedPreferencesSchema.parse({
      preferred_cities: ["Dallas"],
      bedroom_count: 1,
      bathroom_count: 1,
      budget_max: 1600,
    });
    const wideCandidates = (await searchProperties(wideCriteria)).filter(
      (p) => !p.is_demo_seed
    );
    const wideMatched = await matchApartments(wideCriteria, wideCandidates, {
      limit: 10,
    });
    expect(wideMatched.matches.map((m) => m.property_id)).toEqual([
      ids["75201:101freshst"],
      ids["75201:102stalest"],
      ids["75201:103needsst"],
    ]);
    expect(wideMatched.matches.map((m) => m.match_tier)).toEqual([
      "verified",
      "unconfirmed",
      "unconfirmed",
    ]);

    const { matches, matchCounts } = await renterMatchesWithCounts(wideCriteria);
    expect(matches.some((m) => m.property_id === ids["75201:104oldst"])).toBe(false);
    expect(matches.some((m) => m.property_id === ids["75201:105flagst"])).toBe(false);
    const firstUnconfirmedIdx = matches.findIndex((m) => m.match_tier === "unconfirmed");
    if (firstUnconfirmedIdx !== -1) {
      expect(
        matches.slice(firstUnconfirmedIdx).every((m) => m.match_tier === "unconfirmed")
      ).toBe(true);
    }
    expect(matchCounts.verified_evaluated_count).toBeGreaterThanOrEqual(1);
    expect(matchCounts.unconfirmed_evaluated_count).toBeGreaterThanOrEqual(2);

    // Revoked provider rights exclude BOTH verified and unconfirmed properties.
    await db.query("insert into intake.runs(id,provider) values($1,'direct')", [uid]);
    await db.query(
      `insert into public.source_rights(source,field_group,can_store,can_locator_view,can_renter_display,can_ai_match,evidence_ref)
       values('direct','property',true,true,true,false,'synthetic permission')`
    );
    for (const targetKey of ["75201:101freshst", "75201:102stalest"] as const) {
      const obsId = randomUUID();
      await db.query(
        `insert into intake.observations(id,run_id,provider,external_id,observed,original,mapped,property_id,state)
         values($1,$2,'direct',$3,now(),'{}','{}',$4,'linked')`,
        [obsId, uid, `rights-${targetKey}`, ids[targetKey]]
      );
      await db.query(
        `insert into intake.facts(property_id,scope,field,val,observation,priority,confidence,observed)
         values($1,'property','amenities','[]',$2,90,85,now())`,
        [ids[targetKey], obsId]
      );
    }

    const afterAiMatchRevoked = (await searchProperties(wideCriteria)).filter(
      (p) => !p.is_demo_seed
    );
    expect(afterAiMatchRevoked.some((p) => p.id === ids["75201:101freshst"])).toBe(false);
    expect(afterAiMatchRevoked.some((p) => p.id === ids["75201:102stalest"])).toBe(false);
    expect(afterAiMatchRevoked.some((p) => p.id === ids["75201:103needsst"])).toBe(true);

    // Re-enable ai_match, then revoke renter_display.
    await db.exec(
      "update public.source_rights set can_ai_match=true, can_renter_display=false where source='direct' and field_group='property'"
    );
    const afterDisplayRevoked = (await searchProperties(wideCriteria)).filter(
      (p) => !p.is_demo_seed
    );
    expect(afterDisplayRevoked.some((p) => p.id === ids["75201:102stalest"])).toBe(false);

    // Re-enable rights, then revoke leasing authorization and withhold directory release on unconfirmed site.
    await db.exec(
      "update public.source_rights set can_renter_display=true where source='direct' and field_group='property'"
    );
    await callInventory({ op: "revoke", site: "75201:102stalest" });
    await db.query(
      "update intake.independent_directory_release set withheld_at=now() where site_key='75201:103needsst'"
    );
    const afterAuthRevoked = (await searchProperties(wideCriteria)).filter(
      (p) => !p.is_demo_seed
    );
    expect(afterAuthRevoked.some((p) => p.id === ids["75201:102stalest"])).toBe(false);
    expect(afterAuthRevoked.some((p) => p.id === ids["75201:103needsst"])).toBe(false);
    expect(afterAuthRevoked.some((p) => p.id === ids["75201:101freshst"])).toBe(true);
  });

  it("ranks every verified result above every unconfirmed result regardless of score or stretch, keeps weights and tie-breaks unchanged", () => {
    expect(MATCH_TIE_BREAK_CHAIN).toEqual([
      "price_asc",
      "latest_verified_source_last_checked_at_desc",
      "distance_asc",
    ]);

    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;
    const addison = demoProperties.find((p) => p.slug === "addison-circle-parkside-demo")!;
    expect(classifyMatchTier(addison, FIXED_NOW)).toBeNull();

    // Verified stretch property with deliberately lower score (missing requested amenity & farther neighborhood)
    const verifiedStretch = cloneProperty(base, {
      id: "50000000-0000-4000-8000-000000000001",
      property_name: "Verified Stretch Lower Score",
      neighborhood: "Far North",
      amenities: ["Pool"],
      status: "VERIFIED",
      checkedAt: FRESH_2D,
      rent: 1700,
    });
    // Stale VERIFIED (> 7d) with HIGHER score (exact neighborhood, all amenities, in budget)
    const staleVerifiedHighScore = cloneProperty(base, {
      id: "50000000-0000-4000-8000-000000000002",
      property_name: "Stale Verified High Score",
      neighborhood: "Uptown",
      amenities: ["Gym", "Covered Parking", "Pool"],
      status: "VERIFIED",
      checkedAt: STALE_10D,
      rent: 1550,
    });
    // NEEDS_CONFIRMATION with HIGHER score, cheaper rent for tie-break test within unconfirmed tier
    const needsConfirmCheaper = cloneProperty(base, {
      id: "50000000-0000-4000-8000-000000000003",
      property_name: "Needs Confirm Cheaper",
      neighborhood: "Uptown",
      amenities: ["Gym", "Covered Parking", "Pool"],
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1500,
    });
    // Second NEEDS_CONFIRMATION with identical score and higher rent to verify price_asc within unconfirmed tier
    const needsConfirmPricier = cloneProperty(base, {
      id: "50000000-0000-4000-8000-000000000004",
      property_name: "Needs Confirm Pricier",
      neighborhood: "Uptown",
      amenities: ["Gym", "Covered Parking", "Pool"],
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1575,
    });

    const criteria = extractedPreferencesSchema.parse({
      ...baseCriteria,
      preferred_neighborhoods: ["Uptown"],
      amenities: ["Gym"],
      budget_max: 1650,
      budget_soft: 1800,
    });

    const evaluated = evaluateDeterministicMatches(
      criteria,
      [needsConfirmPricier, needsConfirmCheaper, staleVerifiedHighScore, verifiedStretch],
      { now: FIXED_NOW }
    );

    const vMatch = evaluated.find((m) => m.property_id === verifiedStretch.id)!;
    const sMatch = evaluated.find((m) => m.property_id === staleVerifiedHighScore.id)!;
    const nCheapMatch = evaluated.find((m) => m.property_id === needsConfirmCheaper.id)!;
    const nPriceMatch = evaluated.find((m) => m.property_id === needsConfirmPricier.id)!;

    expect(vMatch.match_tier).toBe("verified");
    expect(vMatch.is_stretch).toBe(true);
    expect(sMatch.match_tier).toBe("unconfirmed");
    expect(nCheapMatch.match_tier).toBe("unconfirmed");
    expect(nPriceMatch.match_tier).toBe("unconfirmed");

    // Unconfirmed properties genuinely scored higher, yet STILL sort below verifiedStretch.
    expect(sMatch.match_score).toBeGreaterThan(vMatch.match_score);
    expect(nCheapMatch.match_score).toBeGreaterThan(vMatch.match_score);
    expect(nCheapMatch.match_score).toBe(nPriceMatch.match_score);
    // Verified stretch #1; then stale VERIFIED (moveIn=5 > NEEDS_CONFIRMATION moveIn=3); then cheaper NEEDS_CONFIRMATION before pricier.
    expect(evaluated.map((m) => m.property_id)).toEqual([
      verifiedStretch.id,
      staleVerifiedHighScore.id,
      needsConfirmCheaper.id,
      needsConfirmPricier.id,
    ]);

    // Verify component weight bounds remain untouched.
    for (const m of evaluated) {
      const b = m.score_breakdown;
      expect(b.budget).toBeLessThanOrEqual(25);
      expect(b.geography).toBeLessThanOrEqual(20);
      expect(b.bedrooms).toBeLessThanOrEqual(20);
      expect(b.bathrooms).toBeLessThanOrEqual(10);
      expect(b.amenities).toBeLessThanOrEqual(10);
      expect(b.parking).toBeLessThanOrEqual(5);
      expect(b.pets).toBeLessThanOrEqual(5);
      expect(b.moveIn).toBeLessThanOrEqual(5);
      expect(m.match_score).toBe(
        b.budget + b.geography + b.bedrooms + b.bathrooms + b.amenities + b.parking + b.pets + b.moveIn
      );
    }
  });

  it("applies hard filters (beds, base/fee-inclusive budget, pets, parking) to unconfirmed inventory", async () => {
    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;
    const requiredFeeSchedule: FeeSchedule = {
      other_fees: [{ label: "Required package", frequency: "monthly", amount: 120, required: true }],
    };

    const badBeds = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000001",
      property_name: "Unconfirmed Wrong Beds",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      bedrooms: 2,
      rent: 1400,
    });
    const badBaseBudget = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000002",
      property_name: "Unconfirmed Over Base Budget",
      status: "VERIFIED",
      checkedAt: STALE_10D,
      rent: 1750,
    });
    const badTotalBudget = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000003",
      property_name: "Unconfirmed Over Fee-Inclusive Budget",
      status: "VERIFIED",
      checkedAt: STALE_10D,
      rent: 1575,
      fee_schedule: requiredFeeSchedule, // 1575 + 120 = 1695 > 1650
    });
    const badPets = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000004",
      property_name: "Unconfirmed No Pets",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1400,
      pet_policy: "No pets allowed.",
    });
    const badParking = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000005",
      property_name: "Unconfirmed No Parking",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1400,
      parking_information: "No on-site parking available.",
      amenities: ["Gym"],
    });
    const passing = cloneProperty(base, {
      id: "60000000-0000-4000-8000-000000000006",
      property_name: "Unconfirmed Passing",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1500,
      fee_schedule: { trash_fee: 25 },
    });

    const totalMonthlyCriteria = extractedPreferencesSchema.parse({
      ...baseCriteria,
      budget_max: 1650,
      budget_basis: "total_monthly",
      parking_required: true,
    });

    const result = await matchApartments(
      totalMonthlyCriteria,
      [badBeds, badBaseBudget, badTotalBudget, badPets, badParking, passing],
      { now: FIXED_NOW }
    );
    expect(result.matches.map((m) => m.property_id)).toEqual([passing.id]);
    expect(result.matches[0].match_tier).toBe("unconfirmed");
  });

  it("emits check-date caveat via existing T5 rationale.caveats without truncation, ignoring properties.last_verified_at", () => {
    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;
    const staleVerified = cloneProperty(base, {
      id: "70000000-0000-4000-8000-000000000001",
      property_name: "Stale Verified With Fee Gaps",
      status: "VERIFIED",
      checkedAt: STALE_10D,
      last_verified_at: "2099-01-01T00:00:00.000Z",
      rent: 1600,
      fee_schedule: {
        trash_fee: 80, // 1600 + 80 = 1680 > 1650 on unknown basis
        pet_rent: 35, // conditional when pets_required is none
      },
    });
    const needsConfirm = cloneProperty(base, {
      id: "70000000-0000-4000-8000-000000000002",
      property_name: "Needs Confirm No Verified Source",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      last_verified_at: "2099-01-01T00:00:00.000Z",
      rent: 1500,
      fee_schedule: null,
    });

    const unknownCriteria = extractedPreferencesSchema.parse({
      ...baseCriteria,
      budget_max: 1650,
      budget_basis: "unknown",
      pets_required: "none",
    });

    for (const [prop, expectedDate] of [
      [staleVerified, formatDateShort(STALE_10D)],
      [needsConfirm, formatDateShort(NEEDS_20D)],
    ] as const) {
      const caveats = buildPropertyCaveats(prop, prop.floor_plans, unknownCriteria, {
        now: FIXED_NOW,
        limit: 2,
      });
      expect(caveats.length).toBeGreaterThanOrEqual(1);
      expect(caveats[0].source_field).toBe("property_sources.last_checked_at");
      expect(caveats[0].text).toContain(expectedDate);
      expect(caveats[0].text.toLowerCase()).toContain("confirm");
      expect(caveats[0].text).not.toContain("2099");
      expect(hasGroundedProse(caveats[0].text, [caveats[0].text])).toBe(true);
      expect(lintFairHousingProse(caveats[0].text).warnings).toHaveLength(0);
    }

    const evaluated = evaluateDeterministicMatches(
      unknownCriteria,
      [staleVerified, needsConfirm],
      { now: FIXED_NOW }
    );
    for (const m of evaluated) {
      const parsed = matchRationaleSchema.parse(m.rationale);
      expect(Object.keys(parsed).sort()).toEqual([
        "caveats",
        "criterion_results",
        "differentiators",
      ]);
      expect(parsed.caveats[0].source_field).toBe("property_sources.last_checked_at");
    }
  });

  it("renders visible tier labels outside caveats on renter/locator cards and reports tiered denominator counts", () => {
    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;
    const verifiedProp = cloneProperty(base, {
      id: "80000000-0000-4000-8000-000000000001",
      property_name: "Fresh Tier Home",
      status: "VERIFIED",
      checkedAt: FRESH_2D,
      rent: 1450,
    });
    const unconfirmedProp = cloneProperty(base, {
      id: "80000000-0000-4000-8000-000000000002",
      property_name: "Unconfirmed Tier Home",
      status: "NEEDS_CONFIRMATION",
      checkedAt: NEEDS_20D,
      rent: 1480,
    });

    const matches = evaluateDeterministicMatches(
      baseCriteria,
      [unconfirmedProp, verifiedProp],
      { now: FIXED_NOW }
    );
    const vChoice = renterChoice(matches[0], baseCriteria);
    const uChoice = renterChoice(matches[1], baseCriteria);

    expect(vChoice.match_tier).toBe("verified");
    expect(uChoice.match_tier).toBe("unconfirmed");
    for (const c of [vChoice, uChoice]) {
      expect(c).not.toHaveProperty("match_score");
      expect(c).not.toHaveProperty("score_breakdown");
      expect(c).not.toHaveProperty("sources");
      expect(c).not.toHaveProperty("locator_notes");
      expect(c).not.toHaveProperty("website_url");
    }

    const vHtml = renderToStaticMarkup(
      <RenterChoiceCard
        choice={vChoice}
        showStretch={true}
        saved={false}
        disablePick={false}
        tourSelected={false}
        onTogglePick={() => {}}
        onToggleTour={() => {}}
      />
    );
    expect(vHtml).toContain('data-match-tier="verified"');
    expect(vHtml).toContain("Confirmed this week");

    const uHtml = renderToStaticMarkup(
      <RenterChoiceCard
        choice={uChoice}
        showStretch={true}
        saved={false}
        disablePick={false}
        tourSelected={false}
        onTogglePick={() => {}}
        onToggleTour={() => {}}
      />
    );
    expect(uHtml).toContain('data-match-tier="unconfirmed"');
    expect(uHtml).toContain("Unconfirmed — confirm rate");
    expect(uHtml.indexOf("Unconfirmed — confirm rate")).toBeLessThan(
      uHtml.indexOf("Caveats to confirm")
    );
    expect(uHtml).toContain(formatDateShort(NEEDS_20D));

    const locatorCardHtml = renderToStaticMarkup(
      <LocatorMatchCard match={matches[1]} checked={false} onToggle={() => {}} />
    );
    expect(locatorCardHtml).toContain('data-match-tier="unconfirmed"');
    expect(locatorCardHtml).toContain("Unconfirmed — confirm rate");

    const counts: MatchCounts = {
      verified_evaluated_count: 5,
      verified_in_budget_count: 2,
      unconfirmed_evaluated_count: 2,
      unconfirmed_in_budget_count: 1,
      evaluated_count: 7,
      in_budget_count: 3,
    };
    expect(formatMatchDenominator(counts)).toBe(
      "2 of 5 verified · 1 of 2 unconfirmed in your budget"
    );

    const conciergeHtml = renderToStaticMarkup(
      <RenterConciergeExperience
        agent={publicAgent}
        initialSession={{
          criteria: baseCriteria,
          matches: [vChoice, uChoice],
          matchCounts: counts,
          shortlistIds: [],
          showStretch: false,
          step: 1,
          resumeToken: "tok",
          resumeExpiresAt: "2027-01-06T12:00:00.000Z",
        }}
      />
    );
    expect(conciergeHtml).toContain(
      "2 of 5 verified · 1 of 2 unconfirmed in your budget"
    );
    expect(conciergeHtml).toContain("Confirmed this week");
    expect(conciergeHtml).toContain("Unconfirmed — confirm rate");
    expect(conciergeHtml).toContain("Outdated records are excluded.");

    const emptyConciergeHtml = renderToStaticMarkup(
      <RenterConciergeExperience
        agent={publicAgent}
        initialSession={{
          criteria: baseCriteria,
          matches: [],
          matchCounts: emptyMatchCounts(),
          noResultsMessage: "No listings in Dallas match your budget and layout yet.",
          shortlistIds: [],
          showStretch: false,
          step: 1,
          resumeToken: "tok",
          resumeExpiresAt: "2027-01-06T12:00:00.000Z",
        }}
      />
    );
    expect(emptyConciergeHtml).toContain(
      "No listings in Dallas match your budget and layout yet."
    );

    const verifiedOnlyCounts: MatchCounts = {
      verified_evaluated_count: 5,
      verified_in_budget_count: 2,
      unconfirmed_evaluated_count: 0,
      unconfirmed_in_budget_count: 0,
      evaluated_count: 5,
      in_budget_count: 2,
    };
    expect(formatMatchDenominator(verifiedOnlyCounts)).toBe(
      "2 of 5 verified in your budget"
    );
    expect(formatMatchDenominator(verifiedOnlyCounts)).not.toContain("unconfirmed");

    const verifiedOnlyConciergeHtml = renderToStaticMarkup(
      <RenterConciergeExperience
        agent={publicAgent}
        initialSession={{
          criteria: baseCriteria,
          matches: [vChoice],
          matchCounts: verifiedOnlyCounts,
          shortlistIds: [],
          showStretch: false,
          step: 1,
          resumeToken: "tok",
          resumeExpiresAt: "2027-01-06T12:00:00.000Z",
        }}
      />
    );
    expect(verifiedOnlyConciergeHtml).toContain("2 of 5 verified in your budget");
  });

  it("caps authoritative verification age at 30 days and rejects null match_tier in renterChoice", async () => {
    expect(VERIFIED_TIER_MAX_AGE_DAYS).toBe(7);
    expect(UNCONFIRMED_TIER_MAX_AGE_DAYS).toBe(30);

    const base = demoProperties.find((p) => p.slug === "mckinney-trail-lofts-demo")!;
    const addison = demoProperties.find((p) => p.slug === "addison-circle-parkside-demo")!;
    const daysAgo = (days: number) =>
      new Date(FIXED_NOW.getTime() - days * 86_400_000).toISOString();

    const verified7d = cloneProperty(base, {
      id: "90000000-0000-4000-8000-000000000007",
      property_name: "Verified 7d Boundary",
      status: "VERIFIED",
      checkedAt: daysAgo(7),
      rent: 1450,
    });
    const verified8d = cloneProperty(base, {
      id: "90000000-0000-4000-8000-000000000008",
      property_name: "Verified 8d Boundary",
      status: "VERIFIED",
      checkedAt: daysAgo(8),
      rent: 1450,
    });
    const verified30d = cloneProperty(base, {
      id: "90000000-0000-4000-8000-000000000030",
      property_name: "Verified 30d Boundary",
      status: "VERIFIED",
      checkedAt: daysAgo(30),
      rent: 1450,
    });
    const verified31d = cloneProperty(base, {
      id: "90000000-0000-4000-8000-000000000031",
      property_name: "Verified 31d Expired",
      status: "VERIFIED",
      checkedAt: OUTDATED_31D,
      rent: 1450,
    });

    expect(classifyMatchTier(verified7d, FIXED_NOW)).toBe("verified");
    expect(classifyMatchTier(verified8d, FIXED_NOW)).toBe("unconfirmed");
    expect(classifyMatchTier(verified30d, FIXED_NOW)).toBe("unconfirmed");
    expect(classifyMatchTier(verified31d, FIXED_NOW)).toBeNull();

    const admitted = await matchApartments(
      baseCriteria,
      [verified7d, verified8d, verified30d, verified31d],
      { now: FIXED_NOW }
    );
    expect(admitted.matches.map((m) => m.property_id)).toEqual([
      verified7d.id,
      verified8d.id,
      verified30d.id,
    ]);

    const [expiredMatch] = evaluateDeterministicMatches(
      baseCriteria,
      [verified31d],
      { now: FIXED_NOW }
    );
    expect(expiredMatch.match_tier).toBeNull();
    expect(() => renterChoice(expiredMatch, baseCriteria)).toThrow(
      /match_tier/
    );

    const [outdatedMatch] = evaluateDeterministicMatches(
      baseCriteria,
      [addison],
      { now: FIXED_NOW }
    );
    expect(outdatedMatch.match_tier).toBeNull();
    expect(() => renterChoice(outdatedMatch, baseCriteria)).toThrow(
      /match_tier/
    );
  });
});
