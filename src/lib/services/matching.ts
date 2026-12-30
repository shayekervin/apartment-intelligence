import { computeStretchDelta } from "@/lib/config/budget";
import { getAuthoritativeVerificationDate, groundRecordedProse, formatGroundedValue } from "@/lib/provenance";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
  FloorPlanRecord,
  MatchScoreBreakdown,
  PropertyWithIntelligence,
} from "@/types/domain";

/**
 * Known DFW employment & transit coordinates for deterministic commute distance estimation.
 */
const DFW_HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  "downtown dallas": { lat: 32.7791, lng: -96.8003, label: "Downtown Dallas" },
  downtown: { lat: 32.7791, lng: -96.8003, label: "Downtown Dallas" },
  uptown: { lat: 32.8029, lng: -96.7997, label: "Uptown Dallas" },
  "medical district": { lat: 32.8125, lng: -96.8407, label: "Dallas Medical District" },
  "las colinas": { lat: 32.8682, lng: -96.9378, label: "Las Colinas" },
  irving: { lat: 32.8682, lng: -96.9378, label: "Irving / Las Colinas" },
  "dfw airport": { lat: 32.8998, lng: -97.0403, label: "DFW Airport" },
  "legacy west": { lat: 33.0785, lng: -96.8257, label: "Legacy West / Plano" },
  plano: { lat: 33.0508, lng: -96.8211, label: "Plano" },
  frisco: { lat: 33.1087, lng: -96.8275, label: "Frisco" },
  addison: { lat: 32.9618, lng: -96.8292, label: "Addison" },
  "fort worth": { lat: 32.7555, lng: -97.3308, label: "Downtown Fort Worth" },
  "downtown fort worth": { lat: 32.7555, lng: -97.3308, label: "Downtown Fort Worth" },
};

function haversineMiles(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function estimatePeakCommuteMinutes(miles: number): number {
  // Conservative urban DFW drive estimate (~24 mph peak average + 4 min parking/access)
  return Math.round((miles / 24) * 60 + 4);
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
  properties: PropertyWithIntelligence[]
): ApartmentMatchResult[] {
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
    const effectiveBudgetCap = criteria.budget_soft ?? criteria.budget_max;
    const stretchOverBy = computeStretchDelta(
      relevantMinRent,
      criteria.budget_max,
      criteria.budget_soft
    );
    const isStretch = stretchOverBy !== null;

    if (effectiveBudgetCap !== null && effectiveBudgetCap !== undefined) {
      if (relevantMinRent === null) {
        breakdown.budget = 12;
        mismatchReasons.push(
          "Pricing is missing on record — must call leasing office before quoting"
        );
      } else if (relevantMinRent <= effectiveBudgetCap) {
        // Reward comfortable margin while honoring min budget if specified
        if (
          criteria.budget_min !== null &&
          criteria.budget_min !== undefined &&
          relevantMinRent < criteria.budget_min * 0.8
        ) {
          breakdown.budget = 20;
        } else {
          breakdown.budget = 25;
        }
      } else {
        hardPassed = false;
        const overBy = relevantMinRent - effectiveBudgetCap;
        mismatchReasons.push(
          `Starting rate (${formatGroundedValue(relevantMinRent, getAuthoritativeVerificationDate(property.sources))}) exceeds ${formatGroundedValue(effectiveBudgetCap)} max budget by ${formatGroundedValue(overBy)}`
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

    const bestPlan = candidatePlans[0];
    const priceText = bestPlan?.pricing_min
      ? `starting at ${formatGroundedValue(bestPlan.pricing_min, getAuthoritativeVerificationDate(property.sources))} (${bestPlan.floor_plan_name})`
      : property.min_rent
      ? `starting at ${formatGroundedValue(property.min_rent, getAuthoritativeVerificationDate(property.sources))}`
      : "pricing requires confirmation";

    const explanationParts: string[] = [
      `${property.property_name} in ${property.neighborhood ? `${property.neighborhood} (${property.city})` : property.city} offers ${bestPlan ? `${bestPlan.bedrooms}BR/${bestPlan.bathrooms}BA layouts` : "apartments"} ${priceText} [${property.effective_verification_status}].`,
    ];

    if (property.parking_information) {
      explanationParts.push(`Parking: ${property.parking_information}`);
    }
    if (mismatchReasons.length > 0) {
      explanationParts.push(`Note trade-offs: ${mismatchReasons.join("; ")}.`);
    }

    results.push({
      property_id: property.id,
      property,
      matching_floor_plans: candidatePlans,
      match_score: totalScore,
      match_explanation: groundRecordedProse(explanationParts.join(" "), getAuthoritativeVerificationDate(property.sources)),
      mismatch_reasons: mismatchReasons.map((reason) => groundRecordedProse(reason, getAuthoritativeVerificationDate(property.sources))),
      hard_requirement_passed: hardPassed,
      is_stretch: isStretch,
      stretch_over_by: stretchOverBy,
      score_breakdown: breakdown,
      verification_status: property.effective_verification_status,
      ai_provider: "deterministic-fallback",
    });
  }

  return results.sort((a, b) => {
    if (a.hard_requirement_passed !== b.hard_requirement_passed) {
      return a.hard_requirement_passed ? -1 : 1;
    }
    if (Boolean(a.is_stretch) !== Boolean(b.is_stretch)) {
      return a.is_stretch ? 1 : -1;
    }
    return b.match_score - a.match_score;
  });
}
