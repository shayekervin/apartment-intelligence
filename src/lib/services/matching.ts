import { computeStretchDelta, effectiveMonthlyCost } from "@/lib/config/budget";
import {
  extractCriteriaRecordFields,
  extractPropertyRecordFields,
  mergeRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  UNCONFIRMED_TIER_MAX_AGE_DAYS,
  VERIFIED_TIER_MAX_AGE_DAYS,
  classifyMatchTier,
  formatGroundedValue,
  getAuthoritativeVerificationDate,
  getLatestSourceCheckDate,
  groundRecordedProse,
} from "@/lib/provenance";

export {
  UNCONFIRMED_TIER_MAX_AGE_DAYS,
  VERIFIED_TIER_MAX_AGE_DAYS,
  classifyMatchTier,
  getLatestSourceCheckDate,
};
import {
  DFW_HUBS,
  buildMatchRationales,
  estimatePeakCommuteMinutes,
  haversineMiles,
} from "./rationale";
import {
  assignRanksAndReasonChips,
  getMatchDistanceMiles,
  getMatchRelevantMinRent,
  resolveDistanceHub,
} from "./reason-chips";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
  FloorPlanRecord,
  MatchScoreBreakdown,
  MatchTier,
  PropertyWithIntelligence,
} from "@/types/domain";

function tierOrder(tier: MatchTier | null | undefined): number {
  if (tier === "verified") return 0;
  if (tier === "unconfirmed") return 1;
  return 2;
}

/**
 * Documented deterministic tie-break chain applied after:
 * 1. hard_requirement_passed (desc)
 * 2. match_tier (verified before unconfirmed before excluded, regardless of score/stretch)
 * 3. is_stretch (asc — in-budget before stretch)
 * 4. match_score (desc)
 *
 * Tie-break chain:
 * 1. price asc (lowest matching floor plan pricing_min, fallback property.min_rent; nulls last)
 * 2. latest VERIFIED source's last_checked_at desc (via getAuthoritativeVerificationDate;
 *    never reads properties.last_verified_at; nulls last)
 * 3. distance asc (Haversine miles to resolved DFW hub; nulls last)
 * Final stability tie-breaker: property_id asc.
 */
export const MATCH_TIE_BREAK_CHAIN = [
  "price_asc",
  "latest_verified_source_last_checked_at_desc",
  "distance_asc",
] as const;

export function compareMatches(
  a: ApartmentMatchResult,
  b: ApartmentMatchResult,
  criteria: ExtractedSearchCriteria
): number {
  if (a.hard_requirement_passed !== b.hard_requirement_passed) {
    return a.hard_requirement_passed ? -1 : 1;
  }
  const tierDiff = tierOrder(a.match_tier) - tierOrder(b.match_tier);
  if (tierDiff !== 0) {
    return tierDiff;
  }
  if (Boolean(a.is_stretch) !== Boolean(b.is_stretch)) {
    return a.is_stretch ? 1 : -1;
  }
  if (b.match_score !== a.match_score) {
    return b.match_score - a.match_score;
  }

  // Tie-break 1: price asc (nulls last)
  const priceA =
    getMatchRelevantMinRent(a.property, a.matching_floor_plans).rent ??
    Number.POSITIVE_INFINITY;
  const priceB =
    getMatchRelevantMinRent(b.property, b.matching_floor_plans).rent ??
    Number.POSITIVE_INFINITY;
  if (priceA !== priceB) {
    return priceA - priceB;
  }

  // Tie-break 2: latest VERIFIED source's last_checked_at desc (nulls last)
  const dateA = getAuthoritativeVerificationDate(a.property.sources);
  const dateB = getAuthoritativeVerificationDate(b.property.sources);
  const parsedA = dateA ? Date.parse(dateA) : Number.NEGATIVE_INFINITY;
  const parsedB = dateB ? Date.parse(dateB) : Number.NEGATIVE_INFINITY;
  const msA = Number.isFinite(parsedA) ? parsedA : Number.NEGATIVE_INFINITY;
  const msB = Number.isFinite(parsedB) ? parsedB : Number.NEGATIVE_INFINITY;
  if (msA !== msB) {
    return msB - msA;
  }

  // Tie-break 3: distance asc (nulls last)
  const hub = resolveDistanceHub(criteria);
  const distA =
    getMatchDistanceMiles(a.property, hub) ?? Number.POSITIVE_INFINITY;
  const distB =
    getMatchDistanceMiles(b.property, hub) ?? Number.POSITIVE_INFINITY;
  if (Math.abs(distA - distB) > 1e-9) {
    return distA - distB;
  }

  // Final deterministic stability tie-breaker
  return a.property_id.localeCompare(b.property_id);
}

/**
 * Deterministic, Fair-Housing-compliant apartment evaluation engine.
 * Evaluates ONLY objective housing attributes:
 * - Budget fit (0..25)
 * - Geographic & commute fit (0..20)
 * - Bedroom requirements (0..20)
 * - Bathroom requirements (0..10)
 * - Amenity fit (0..10)
 * - Parking fit (0..5)
 * - Pet requirements (0..5)
 * - Move-in & verification readiness (0..5)
 *
 * Hard requirement mismatches (budget over max, missing requested bedroom count,
 * pet policy prohibition) are always recorded explicitly in `mismatch_reasons`
 * and cannot be overridden by AI prose.
 */
export function evaluateDeterministicMatches(
  criteria: ExtractedSearchCriteria,
  properties: PropertyWithIntelligence[],
  options?: { now?: Date }
): ApartmentMatchResult[] {
  const now = options?.now ?? new Date();
  const results: ApartmentMatchResult[] = [];

  for (const property of properties) {
    if (property.property_status === "INACTIVE") {
      continue;
    }

    const mismatchReasons: string[] = [];
    let hardPassed = true;

    const breakdown: MatchScoreBreakdown = {
      budget: 0,
      geography: 0,
      bedrooms: 0,
      bathrooms: 0,
      amenities: 0,
      parking: 0,
      pets: 0,
      moveIn: 0,
    };

    // 1. Bedroom & Floor Plan selection (0..20)
    let candidatePlans: FloorPlanRecord[] = property.floor_plans;
    if (criteria.bedroom_count !== null && criteria.bedroom_count !== undefined) {
      const exactBeds = property.floor_plans.filter(
        (fp) => Math.floor(fp.bedrooms) === Math.floor(criteria.bedroom_count!)
      );
      if (exactBeds.length > 0) {
        candidatePlans = exactBeds;
        breakdown.bedrooms = 20;
      } else {
        hardPassed = false;
        const availableBeds = Array.from(
          new Set(property.floor_plans.map((f) => `${f.bedrooms}BR`))
        ).join(", ");
        mismatchReasons.push(
          `No ${criteria.bedroom_count}-bedroom floor plan on record (listed layouts: ${availableBeds || "none"})`
        );
        breakdown.bedrooms = 0;
      }
    } else {
      breakdown.bedrooms = 18;
    }

    // 2. Bathroom requirements (0..10)
    if (criteria.bathroom_count !== null && criteria.bathroom_count !== undefined) {
      const matchingBaths = candidatePlans.filter(
        (fp) => fp.bathrooms >= criteria.bathroom_count!
      );
      if (matchingBaths.length > 0) {
        candidatePlans = matchingBaths;
        breakdown.bathrooms = 10;
      } else {
        hardPassed = false;
        mismatchReasons.push(
          `Floor plans offer fewer than ${criteria.bathroom_count} bathrooms`
        );
        breakdown.bathrooms = 2;
      }
    } else {
      breakdown.bathrooms = 10;
    }

    // 3. Budget fit (0..25) — weights unchanged; filters on budget_soft when non-null else budget_max.
    const planMins = candidatePlans
      .map((fp) => fp.pricing_min)
      .filter((n): n is number => typeof n === "number");
    const relevantMinRent =
      planMins.length > 0 ? Math.min(...planMins) : property.min_rent;
    const { comparison: price } = effectiveMonthlyCost(
      property, { pricing_min: relevantMinRent }, criteria.budget_basis, criteria
    );
    const effectiveBudgetCap = criteria.budget_soft ?? criteria.budget_max;
    const stretchOverBy = computeStretchDelta(
      price,
      criteria.budget_max,
      criteria.budget_soft
    );
    const isStretch = stretchOverBy !== null;

    if (effectiveBudgetCap !== null && effectiveBudgetCap !== undefined) {
      if (price === null) {
        breakdown.budget = 12;
        if (
          criteria.budget_basis === "total_monthly" ||
          (relevantMinRent != null && relevantMinRent > effectiveBudgetCap)
        ) {
          hardPassed = false;
        }
        mismatchReasons.push(
          relevantMinRent == null
            ? "Pricing is missing on record — must call leasing office before quoting"
            : "Monthly fees not recorded — confirm total with leasing"
        );
      } else if (price <= effectiveBudgetCap) {
        // Reward comfortable margin while honoring min budget if specified
        if (
          criteria.budget_min !== null &&
          criteria.budget_min !== undefined &&
          price < criteria.budget_min * 0.8
        ) {
          breakdown.budget = 20;
        } else {
          breakdown.budget = 25;
        }
      } else {
        hardPassed = false;
        const overBy = Math.round((price - effectiveBudgetCap) * 100) / 100;
        const authDate = getAuthoritativeVerificationDate(property.sources);
        mismatchReasons.push(
          `${criteria.budget_basis === "total_monthly" ? "Total monthly cost" : "Starting rate"} (${formatGroundedValue(price, authDate, undefined, "/mo", { preserveDecimals: true })}) exceeds ${formatGroundedValue(effectiveBudgetCap, undefined, undefined, "/mo", { preserveDecimals: true })} max budget by ${formatGroundedValue(overBy, undefined, undefined, "/mo", { preserveDecimals: true })}`
        );
        breakdown.budget = overBy <= 150 ? 10 : 2;
      }
    } else {
      breakdown.budget = 20;
    }

    // 4. Geographic & Commute fit (0..20)
    const propCityLower = (property.city || "").trim().toLowerCase();
    const propNeighLower = (property.neighborhood || "").trim().toLowerCase();

    let geoPoints = 0;
    let geoEvaluated = false;

    if (criteria.preferred_cities.length > 0) {
      geoEvaluated = true;
      const cityMatch = criteria.preferred_cities.some((c) => {
        const target = c.trim().toLowerCase();
        if (!target || propCityLower.length === 0) return false;
        return (
          propCityLower.includes(target) || target.includes(propCityLower)
        );
      });
      if (cityMatch) {
        geoPoints += 12;
      } else {
        mismatchReasons.push(
          `Located in ${property.city} rather than requested city (${criteria.preferred_cities.join(", ")})`
        );
        geoPoints += 3;
      }
    }

    if (criteria.preferred_neighborhoods.length > 0) {
      geoEvaluated = true;
      const neighMatch = criteria.preferred_neighborhoods.some((n) => {
        const target = n.trim().toLowerCase();
        if (!target) return false;
        return (
          (propNeighLower.length > 0 &&
            (propNeighLower.includes(target) ||
              target.includes(propNeighLower))) ||
          (propCityLower.length > 0 && propCityLower.includes(target))
        );
      });
      geoPoints += neighMatch ? 8 : 2;
    }

    if (criteria.commute_destination) {
      geoEvaluated = true;
      const destLower = criteria.commute_destination.toLowerCase();
      const matchedHubKey = Object.keys(DFW_HUBS).find((k) =>
        destLower.includes(k)
      );
      if (
        matchedHubKey &&
        property.latitude !== null &&
        property.longitude !== null
      ) {
        const hub = DFW_HUBS[matchedHubKey];
        const miles = haversineMiles(
          property.latitude,
          property.longitude,
          hub.lat,
          hub.lng
        );
        const estMins = estimatePeakCommuteMinutes(miles);
        const maxMins = criteria.maximum_commute_minutes ?? 25;
        if (estMins <= maxMins) {
          geoPoints = Math.max(geoPoints, 18);
          if (estMins <= 15) geoPoints = 20;
        } else {
          mismatchReasons.push(
            `Estimated peak commute to ${hub.label} (~${estMins} min / ${miles.toFixed(1)} mi) exceeds ${maxMins}-minute target`
          );
          geoPoints = Math.min(geoPoints || 8, 8);
        }
      } else if (!geoPoints) {
        geoPoints = 14;
      }
    }

    breakdown.geography = geoEvaluated ? Math.min(20, geoPoints) : 18;

    // 5. Amenity fit (0..10)
    if (criteria.amenities.length > 0) {
      const propAmenityHay = `${property.amenities.join(" ")} ${property.description || ""} ${property.parking_information || ""}`.toLowerCase();
      let matchedCount = 0;
      const missingAmenities: string[] = [];

      for (const reqAmenity of criteria.amenities) {
        const token = reqAmenity.toLowerCase();
        const synonymHit =
          propAmenityHay.includes(token) ||
          (token.includes("fitness") && propAmenityHay.includes("gym")) ||
          (token.includes("gym") && propAmenityHay.includes("fitness")) ||
          (token.includes("washer") && propAmenityHay.includes("washer")) ||
          (token.includes("laundry") && propAmenityHay.includes("washer")) ||
          (token.includes("work") && propAmenityHay.includes("coworking"));

        if (synonymHit) {
          matchedCount++;
        } else {
          missingAmenities.push(reqAmenity);
        }
      }

      breakdown.amenities = Math.round(
        (matchedCount / criteria.amenities.length) * 10
      );
      if (missingAmenities.length > 0) {
        mismatchReasons.push(
          `Unconfirmed amenities on record: ${missingAmenities.join(", ")}`
        );
      }
    } else {
      breakdown.amenities = 10;
    }

    // 6. Parking fit (0..5) — weights unchanged; hard filter when parking_required = true.
    const parkHay = `${property.parking_information || ""} ${(property.amenities ?? []).join(" ")}`
      .toLowerCase()
      .trim();
    const explicitNoParking =
      /\b(?:no\s+(?:on[- ]?site\s+)?parking|street\s+parking\s+only|no\s+parking\s+available)\b/i.test(
        parkHay
      );
    const hasAnyParking =
      !explicitNoParking &&
      /\b(?:parking|garage|carport|lot|spot|space|reserved|valet|covered)\b/i.test(
        parkHay
      );
    const hasCovered =
      !explicitNoParking &&
      (parkHay.includes("cover") ||
        parkHay.includes("garage") ||
        parkHay.includes("carport"));
    const reqPark = (criteria.parking_requirements || "").trim().toLowerCase();
    const isNoPrefText =
      !reqPark || /\b(?:no\s+pref|none|not\s+needed)\b/i.test(reqPark);
    const wantsCovered =
      !isNoPrefText && (reqPark.includes("cover") || reqPark.includes("garage"));

    if (wantsCovered) {
      if (hasCovered) {
        breakdown.parking = 5;
      } else {
        hardPassed = false;
        mismatchReasons.push(
          `Requested "${criteria.parking_requirements}" parking is not confirmed on record`
        );
        breakdown.parking = 1;
      }
    } else if (criteria.parking_required === true) {
      if (hasAnyParking) {
        breakdown.parking = 5;
      } else {
        hardPassed = false;
        mismatchReasons.push("Required parking is not confirmed on record");
        breakdown.parking = 0;
      }
    } else {
      breakdown.parking = 5;
    }

    // 7. Pet requirements (0..5) — weights unchanged; honors pets_required enum.
    const petsNoneByEnum = criteria.pets_required === "none";
    const petsActiveByEnum =
      criteria.pets_required !== undefined &&
      criteria.pets_required !== null &&
      criteria.pets_required !== "none" &&
      criteria.pets_required !== "unknown";
    const petsActiveByText =
      Boolean(criteria.pet_requirements) &&
      !/\b(no\s+pets?|none|pet[- ]?free)\b/i.test(criteria.pet_requirements!);
    if (!petsNoneByEnum && (petsActiveByEnum || petsActiveByText)) {
      const petReq = (criteria.pet_requirements || "").toLowerCase();
      const petPolicy = (property.pet_policy || "").toLowerCase();
      if (!petPolicy) {
        breakdown.pets = 2;
        mismatchReasons.push("Pet policy details missing — verify with leasing");
      } else if (petPolicy.includes("no pets")) {
        hardPassed = false;
        breakdown.pets = 0;
        mismatchReasons.push("Property pet policy prohibits pets");
      } else {
        // Check weight caps if renter specified a weight > 50 lbs
        const weightMatch = petReq.match(/(\d{2,3})\s*(?:lb|pound)/);
        const capMatch = petPolicy.match(/under\s+(\d{2,3})\s*lb/);
        if (
          weightMatch &&
          capMatch &&
          Number(weightMatch[1]) > Number(capMatch[1])
        ) {
          hardPassed = false;
          breakdown.pets = 1;
          mismatchReasons.push(
            `Pet weight (${weightMatch[1]} lbs) exceeds community's ${capMatch[1]} lb limit`
          );
        } else {
          breakdown.pets = 5;
        }
      }
    } else {
      breakdown.pets = 5;
    }

    // 8. Move-in & Verification Readiness (0..5)
    const hasAvailablePlan = candidatePlans.some(
      (fp) =>
        fp.availability_status === "AVAILABLE" ||
        fp.availability_status === "LIMITED"
    );
    if (property.effective_verification_status === "OUTDATED") {
      breakdown.moveIn = 1;
      mismatchReasons.push(
        `Property pricing record is OUTDATED (${property.days_since_verified ?? "30+"} days since verification) — re-confirm before quoting`
      );
    } else if (
      property.effective_verification_status === "NEEDS_CONFIRMATION"
    ) {
      breakdown.moveIn = hasAvailablePlan ? 3 : 2;
      mismatchReasons.push(
        "Pricing & availability status is NEEDS CONFIRMATION with leasing office"
      );
    } else {
      breakdown.moveIn = hasAvailablePlan ? 5 : 3;
    }

    // Keep budget, location and hard constraints unchanged. A recent feed
    // sync is not a verification. Use the oldest contributing layout fact.
    const feed = property.sources.find((s) => s.feed_confidence != null);
    const reliability = candidatePlans.flatMap((plan) =>
      plan.feed_observed_at && plan.feed_confidence != null
        ? [{ time: plan.feed_observed_at, confidence: plan.feed_confidence }]
        : []
    );
    if (feed && reliability.length === 0) {
      reliability.push({ time: feed.last_checked_at, confidence: feed.feed_confidence! });
    }
    if (reliability.some((fact) => {
      const time = Date.parse(fact.time);
      return !Number.isFinite(time) || Date.now() - time > 7 * 86400000 || fact.confidence < 60;
    })) {
      breakdown.moveIn = Math.min(breakdown.moveIn, 1);
      mismatchReasons.push("A feed observation is stale or low confidence. Confirm rent and availability with leasing.");
    }

    const totalScore = Math.max(
      0,
      Math.min(
        100,
        breakdown.budget +
          breakdown.geography +
          breakdown.bedrooms +
          breakdown.bathrooms +
          breakdown.amenities +
          breakdown.parking +
          breakdown.pets +
          breakdown.moveIn
      )
    );

    const groundedMismatchReasons = mismatchReasons.map((reason) =>
      groundRecordedProse(reason, getAuthoritativeVerificationDate(property.sources))
    );
    warnFairHousingProse("match_mismatch_reasons", groundedMismatchReasons, {
      recordFields: mergeRecordFields(
        extractPropertyRecordFields(property),
        extractCriteriaRecordFields(criteria)
      ),
    });

    results.push({
      property_id: property.id,
      property,
      matching_floor_plans: candidatePlans,
      rank: 0,
      reason_chips: [],
      match_score: totalScore,
      match_explanation: "",
      rationale: {
        criterion_results: [],
        differentiators: [],
        caveats: [],
      },
      mismatch_reasons: groundedMismatchReasons,
      hard_requirement_passed: hardPassed,
      is_stretch: isStretch,
      stretch_over_by: stretchOverBy,
      score_breakdown: breakdown,
      verification_status: property.effective_verification_status,
      match_tier: classifyMatchTier(property, now),
      ai_provider: "deterministic-fallback",
    });
  }

  const sorted = results.sort((a, b) => compareMatches(a, b, criteria));

  return assignRanksAndReasonChips(
    criteria,
    buildMatchRationales(criteria, sorted, { now })
  );
}
