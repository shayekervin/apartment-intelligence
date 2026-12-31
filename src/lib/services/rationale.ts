import { effectiveMonthlyCost } from "@/lib/config/budget";
import {
  extractCriteriaRecordFields,
  extractPropertyRecordFields,
  mergeRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  classifyMatchTier,
  formatGroundedValue,
  formatVerificationStatus,
  getAuthoritativeVerificationDate,
  getLatestSourceCheckDate,
  groundRecordedProse,
} from "@/lib/provenance";
import { formatDateShort } from "@/lib/utils";
import { matchRationaleSchema } from "@/lib/validations/schemas";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
  FloorPlanRecord,
  MatchRationale,
  PropertyWithIntelligence,
  RationaleCitedItem,
  RationaleCriterionResult,
} from "@/types/domain";

/**
 * Known DFW employment & transit coordinates for deterministic commute distance estimation.
 */
export const DFW_HUBS: Record<string, { lat: number; lng: number; label: string }> = {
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

export function haversineMiles(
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

export function estimatePeakCommuteMinutes(miles: number): number {
  // Conservative urban DFW drive estimate (~24 mph peak average + 4 min parking/access)
  return Math.round((miles / 24) * 60 + 4);
}

export function estimateCommuteToHub(
  property: Pick<PropertyWithIntelligence, "latitude" | "longitude">,
  commuteDestination: string | null | undefined
): { label: string; miles: number; minutes: number } | null {
  if (!commuteDestination || property.latitude === null || property.longitude === null) {
    return null;
  }
  const destLower = commuteDestination.toLowerCase();
  const matchedHubKey = Object.keys(DFW_HUBS).find((k) => destLower.includes(k));
  if (!matchedHubKey) return null;
  const hub = DFW_HUBS[matchedHubKey];
  const miles = haversineMiles(property.latitude, property.longitude, hub.lat, hub.lng);
  return {
    label: hub.label,
    miles,
    minutes: estimatePeakCommuteMinutes(miles),
  };
}

function getRelevantMinRent(
  property: PropertyWithIntelligence,
  candidatePlans: FloorPlanRecord[]
): { rent: number | null; sourceField: string } {
  const planMins = candidatePlans
    .map((fp) => fp.pricing_min)
    .filter((n): n is number => typeof n === "number");
  if (planMins.length > 0) {
    return { rent: Math.min(...planMins), sourceField: "floor_plans.pricing_min" };
  }
  const anyPlanMin = property.floor_plans
    .map((fp) => fp.pricing_min)
    .filter((n): n is number => typeof n === "number");
  if (property.min_rent !== null) {
    return {
      rent: property.min_rent,
      sourceField:
        anyPlanMin.length > 0 ? "floor_plans.pricing_min" : "property_pricing.minimum_price",
    };
  }
  return { rent: null, sourceField: "floor_plans.pricing_min" };
}

function getParkingEvaluation(
  property: PropertyWithIntelligence,
  criteria?: Partial<ExtractedSearchCriteria> | null
) {
  const parkHay = `${property.parking_information || ""} ${(property.amenities ?? []).join(" ")}`
    .toLowerCase()
    .trim();
  const explicitNoParking =
    /\b(?:no\s+(?:on[- ]?site\s+)?parking|street\s+parking\s+only|no\s+parking\s+available)\b/i.test(
      parkHay
    );
  const hasAnyParking =
    !explicitNoParking &&
    /\b(?:parking|garage|carport|lot|spot|space|reserved|valet|covered)\b/i.test(parkHay);
  const hasCovered =
    !explicitNoParking &&
    (parkHay.includes("cover") ||
      parkHay.includes("garage") ||
      parkHay.includes("carport"));
  const reqPark = (criteria?.parking_requirements || "").trim().toLowerCase();
  const isNoPrefText = !reqPark || /\b(?:no\s+pref|none|not\s+needed)\b/i.test(reqPark);
  const wantsCovered =
    !isNoPrefText && (reqPark.includes("cover") || reqPark.includes("garage"));
  return {
    hasAnyParking,
    hasCovered,
    reqPark,
    isNoPrefText,
    wantsCovered,
    sourceField: property.parking_information
      ? "properties.parking_information"
      : "properties.amenities",
  };
}

function getPetEvaluation(
  property: PropertyWithIntelligence,
  criteria?: Partial<ExtractedSearchCriteria> | null
) {
  const petsNoneByEnum = criteria?.pets_required === "none";
  const petsActiveByEnum =
    criteria?.pets_required !== undefined &&
    criteria?.pets_required !== null &&
    criteria?.pets_required !== "none" &&
    criteria?.pets_required !== "unknown";
  const petsActiveByText =
    Boolean(criteria?.pet_requirements) &&
    !/\b(no\s+pets?|none|pet[- ]?free)\b/i.test(criteria!.pet_requirements!);
  const active = !petsNoneByEnum && (petsActiveByEnum || petsActiveByText);
  const petReq = (criteria?.pet_requirements || "").toLowerCase();
  const petPolicyRaw = property.pet_policy?.trim() || "";
  const petPolicy = petPolicyRaw.toLowerCase();
  const weightMatch = petReq.match(/(\d{2,3})\s*(?:lb|pound)/);
  const capMatch = petPolicy.match(/under\s+(\d{2,3})\s*lb/);
  const exceedsWeight =
    Boolean(weightMatch && capMatch && Number(weightMatch[1]) > Number(capMatch[1]));
  const prohibitsPets = petPolicy.includes("no pets");

  return {
    active,
    petPolicyRaw,
    prohibitsPets,
    exceedsWeight,
    petWeight: weightMatch ? Number(weightMatch[1]) : null,
    policyCap: capMatch ? Number(capMatch[1]) : null,
    pass: !prohibitsPets && !exceedsWeight,
  };
}

function findMissingAmenities(
  property: PropertyWithIntelligence,
  requestedAmenities: string[]
): string[] {
  if (!requestedAmenities.length) return [];
  const propAmenityHay = `${property.amenities.join(" ")} ${property.description || ""} ${property.parking_information || ""}`.toLowerCase();
  const missing: string[] = [];
  for (const reqAmenity of requestedAmenities) {
    const token = reqAmenity.toLowerCase();
    const synonymHit =
      propAmenityHay.includes(token) ||
      (token.includes("fitness") && propAmenityHay.includes("gym")) ||
      (token.includes("gym") && propAmenityHay.includes("fitness")) ||
      (token.includes("washer") && propAmenityHay.includes("washer")) ||
      (token.includes("laundry") && propAmenityHay.includes("washer")) ||
      (token.includes("work") && propAmenityHay.includes("coworking"));
    if (!synonymHit) missing.push(reqAmenity);
  }
  return missing;
}

function isFeeScheduleEmpty(property: PropertyWithIntelligence): boolean {
  const schedule = property.fee_schedule;
  if (!schedule || typeof schedule !== "object") return true;
  const entries = Object.entries(schedule);
  if (entries.length === 0) return true;
  return entries.every(([key, value]) => {
    if (key === "monthly_fees_status" && value === "unknown") return true;
    if (value === null || value === undefined || value === "") return true;
    if (Array.isArray(value)) return value.length === 0;
    return false;
  });
}

/**
 * Generates real-gap caveats only (no boilerplate daily-pricing filler).
 * Every caveat cites the exact source field behind the gap.
 */
export function buildPropertyCaveats(
  property: PropertyWithIntelligence,
  candidatePlans: FloorPlanRecord[],
  criteria?: Partial<ExtractedSearchCriteria> | null,
  options?: { now?: Date; limit?: number }
): RationaleCitedItem[] {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const authDate = getAuthoritativeVerificationDate(property.sources);
  const latestCheckDate = getLatestSourceCheckDate(property.sources);
  const rawCaveats: RationaleCitedItem[] = [];

  const push = (text: string, source_field: string) => {
    const grounded = groundRecordedProse(text, authDate).trim();
    if (!grounded) return;
    if (!rawCaveats.some((c) => c.text === grounded)) {
      rawCaveats.push({ text: grounded, source_field });
    }
  };

  // 1. Place verification/freshness caveat first so limit: 2 never truncates it.
  if (classifyMatchTier(property, now) !== "verified") {
    if (authDate !== null) {
      const ageDays = Math.max(0, Math.floor((nowMs - Date.parse(authDate)) / 86_400_000));
      if (
        latestCheckDate &&
        Date.parse(latestCheckDate) > Date.parse(authDate) &&
        property.effective_verification_status !== "VERIFIED"
      ) {
        push(
          `Last checked ${formatDateShort(latestCheckDate)} (last verified ${formatDateShort(authDate)}) — confirm current rates with leasing`,
          "property_sources.last_checked_at"
        );
      } else {
        push(
          `Last checked ${formatDateShort(authDate)} (${ageDays} days ago) — confirm current rates with leasing`,
          "property_sources.last_checked_at"
        );
      }
    } else if (latestCheckDate !== null) {
      const ageDays = Math.max(0, Math.floor((nowMs - Date.parse(latestCheckDate)) / 86_400_000));
      push(
        `Last checked ${formatDateShort(latestCheckDate)} (${ageDays} days ago, ${formatVerificationStatus(
          property.effective_verification_status,
          null
        )}) — confirm current rates with leasing`,
        "property_sources.last_checked_at"
      );
    } else {
      push(
        `No check date on record (${formatVerificationStatus(
          property.effective_verification_status,
          null
        )}) — confirm current rates with leasing`,
        "property_sources.last_checked_at"
      );
    }
  }

  const { rent: relevantMinRent, sourceField: rentSourceField } = getRelevantMinRent(
    property,
    candidatePlans
  );
  const { total, conditional, comparison, monthlyFeesStatus } = effectiveMonthlyCost(
    property, { pricing_min: relevantMinRent }, criteria?.budget_basis, criteria
  );
  if (criteria?.budget_max != null && total != null && total > criteria.budget_max &&
      (criteria.budget_basis ?? "unknown") === "unknown") {
    push(
      `All-in ${formatGroundedValue(total, authDate, undefined, "/mo", { preserveDecimals: true })} exceeds budget with required fees`,
      "floor_plans.pricing_min + properties.fee_schedule"
    );
  }
  if (conditional.length) {
    push(
      `Conditional fees excluded from monthly cost — confirm ${conditional.join(", ").slice(0, 400)} with leasing`,
      "properties.fee_schedule"
    );
  }

  // 2. Stale or low-confidence feed observation
  const plansToCheck = candidatePlans.length > 0 ? candidatePlans : property.floor_plans;
  const planReliability = plansToCheck.flatMap((plan) =>
    plan.feed_observed_at && plan.feed_confidence != null
      ? [{ time: plan.feed_observed_at, confidence: plan.feed_confidence }]
      : []
  );
  const feedSource = property.sources.find((s) => s.feed_confidence != null);
  const hasStalePlanFeed = planReliability.some((fact) => {
    const time = Date.parse(fact.time);
    return !Number.isFinite(time) || nowMs - time > 7 * 86_400_000 || fact.confidence < 60;
  });
  const hasStaleSourceFeed =
    planReliability.length === 0 &&
    Boolean(feedSource) &&
    (() => {
      const time = Date.parse(feedSource!.last_checked_at);
      return (
        !Number.isFinite(time) ||
        nowMs - time > 7 * 86_400_000 ||
        feedSource!.feed_confidence! < 60
      );
    })();

  if (hasStalePlanFeed) {
    push(
      "A feed observation is stale or low confidence — confirm rent and availability with leasing",
      "floor_plans.feed_observed_at"
    );
  } else if (hasStaleSourceFeed) {
    push(
      "A feed observation is stale or low confidence — confirm rent and availability with leasing",
      "property_sources.feed_confidence"
    );
  }

  // 3. Unconfirmed / non-open availability
  if (plansToCheck.length === 0) {
    push(
      "No matching floor plan availability on record — confirm open units with leasing",
      "floor_plans.availability_status"
    );
  } else {
    const unconfirmedStatuses = Array.from(
      new Set(
        plansToCheck
          .map((fp) => fp.availability_status)
          .filter((status) => status === "UNKNOWN" || status === "WAITLIST")
      )
    );
    if (unconfirmedStatuses.length > 0) {
      push(
        `Unit availability is unconfirmed (${unconfirmedStatuses.join("/")}) — verify open units before touring`,
        "floor_plans.availability_status"
      );
    } else if (plansToCheck.every((fp) => fp.availability_status === "LIMITED")) {
      push(
        "Matching layout availability is marked LIMITED — confirm open units for your move-in window",
        "floor_plans.availability_status"
      );
    }
  }

  // 4. Null / empty structured fee_schedule, or partial schedule missing monthly fees
  if (isFeeScheduleEmpty(property)) {
    push(
      `Fee schedule is not on file${
        property.verified_fee_notes ? " (text notes only)" : ""
      } — confirm application, admin, trash, and amenity fees with leasing`,
      "properties.fee_schedule"
    );
  } else if (
    monthlyFeesStatus === "unknown" &&
    (criteria?.budget_max != null ||
      criteria?.budget_soft != null ||
      property.fee_schedule?.monthly_fees_status === "unknown")
  ) {
    push(
      "Mandatory monthly fees are not recorded — confirm required monthly fees with leasing",
      "properties.fee_schedule"
    );
  }

  // 5. Missing base rent
  if (relevantMinRent === null) {
    push(
      "Base rent is not recorded — request a live quote from leasing",
      "floor_plans.pricing_min"
    );
  }

  // 6. Criteria-specific gaps
  if (criteria) {
    const effectiveBudgetCap = criteria.budget_soft ?? criteria.budget_max ?? null;
    if (
      effectiveBudgetCap !== null &&
      comparison !== null &&
      comparison > effectiveBudgetCap
    ) {
      push(
        `${criteria.budget_basis === "total_monthly" ? "Total monthly cost" : "Starting rate"} (${formatGroundedValue(comparison, authDate, undefined, "/mo", { preserveDecimals: true })}) exceeds ${formatGroundedValue(
          effectiveBudgetCap,
          undefined,
          undefined,
          "/mo",
          { preserveDecimals: true }
        )} cap`,
        rentSourceField
      );
    }

    const petEval = getPetEvaluation(property, criteria);
    if (petEval.active && !petEval.petPolicyRaw) {
      push(
        "Pet policy details missing — verify with leasing",
        "properties.pet_policy"
      );
    }

    const parkEval = getParkingEvaluation(property, criteria);
    if (
      (parkEval.wantsCovered || criteria.parking_required === true) &&
      !property.parking_information
    ) {
      push(
        "Parking details are not recorded — verify parking with leasing",
        "properties.parking_information"
      );
    }

    const missingAmenities = findMissingAmenities(property, criteria.amenities ?? []);
    if (missingAmenities.length > 0) {
      push(
        `Unconfirmed amenities on record: ${missingAmenities.join(", ")}`,
        "properties.amenities"
      );
    }
  }

  const limit = options?.limit ?? 2;
  const caveats = rawCaveats.slice(0, limit);
  warnFairHousingProse(
    "property_caveats",
    caveats.map((item) => ({ text: item.text, sourceField: item.source_field })),
    {
      recordFields: mergeRecordFields(
        extractPropertyRecordFields(property),
        extractCriteriaRecordFields(criteria)
      ),
    }
  );
  return caveats;
}

/**
 * Populates "Strengths & Highlights" strictly from recorded amenities and
 * recorded nearby facts (never specials, pricing, or marketing copy).
 * Returns [] when neither is on file.
 */
export function buildStrengthsHighlights(
  property: PropertyWithIntelligence,
  criteria?: Partial<ExtractedSearchCriteria> | null
): RationaleCitedItem[] {
  const authDate = getAuthoritativeVerificationDate(property.sources);
  const items: RationaleCitedItem[] = [];

  if (property.neighborhood?.trim()) {
    items.push({
      text: `${property.neighborhood.trim()} (${property.city}) location`,
      source_field: "properties.neighborhood",
    });
  }

  const recordedAmenities = (property.amenities ?? [])
    .map((a) => a.trim())
    .filter(Boolean);
  if (recordedAmenities.length > 0) {
    items.push({
      text: groundRecordedProse(
        `Recorded amenities: ${recordedAmenities.slice(0, 6).join(", ")}`,
        authDate
      ),
      source_field: "properties.amenities",
    });
  }

  const commute = estimateCommuteToHub(property, criteria?.commute_destination);
  if (commute) {
    items.push({
      text: `Estimated ~${commute.minutes} min (${commute.miles.toFixed(1)} mi) to ${commute.label}`,
      source_field: "properties.latitude,properties.longitude",
    });
  }

  warnFairHousingProse(
    "strengths_highlights",
    items.map((item) => ({ text: item.text, sourceField: item.source_field })),
    {
      recordFields: mergeRecordFields(
        extractPropertyRecordFields(property),
        extractCriteriaRecordFields(criteria)
      ),
    }
  );
  return items;
}

function formatBedLabel(bedrooms: number): string {
  return bedrooms === 0 ? "Studio" : `${bedrooms}BR`;
}

function formatMoveInWindow(criteria: ExtractedSearchCriteria): string {
  if (criteria.move_in_date?.trim()) return criteria.move_in_date.trim();
  if (criteria.move_in_month && criteria.move_in_year) {
    return `${criteria.move_in_month}/${criteria.move_in_year}${
      criteria.move_in_flexible ? " (flexible)" : ""
    }`;
  }
  return "Target move-in";
}

function evaluateCriterionResults(
  criteria: ExtractedSearchCriteria,
  match: ApartmentMatchResult
): RationaleCriterionResult[] {
  const { property, matching_floor_plans: candidatePlans } = match;
  const authDate = getAuthoritativeVerificationDate(property.sources);
  const results: RationaleCriterionResult[] = [];

  const ground = (text: string) => groundRecordedProse(text, authDate).trim();

  // Bedrooms
  if (criteria.bedroom_count !== null && criteria.bedroom_count !== undefined) {
    const exactBeds = property.floor_plans.filter(
      (fp) => Math.floor(fp.bedrooms) === Math.floor(criteria.bedroom_count!)
    );
    const listedBeds = Array.from(
      new Set(property.floor_plans.map((fp) => formatBedLabel(fp.bedrooms)))
    );
    results.push({
      field: "bedrooms",
      required: formatBedLabel(criteria.bedroom_count),
      actual:
        exactBeds.length > 0
          ? `${formatBedLabel(exactBeds[0].bedrooms)} (${exactBeds
              .map((fp) => fp.floor_plan_name)
              .slice(0, 2)
              .join(", ")})`
          : listedBeds.length > 0
            ? listedBeds.join(", ")
            : "None listed",
      pass: exactBeds.length > 0,
      source_field: "floor_plans.bedrooms",
    });
  }

  // Bathrooms
  if (criteria.bathroom_count !== null && criteria.bathroom_count !== undefined) {
    const bedScope =
      criteria.bedroom_count !== null && criteria.bedroom_count !== undefined
        ? property.floor_plans.filter(
            (fp) => Math.floor(fp.bedrooms) === Math.floor(criteria.bedroom_count!)
          )
        : property.floor_plans;
    const pool = bedScope.length > 0 ? bedScope : property.floor_plans;
    const matchingBaths = pool.filter((fp) => fp.bathrooms >= criteria.bathroom_count!);
    const maxBath = pool.reduce((acc, fp) => Math.max(acc, fp.bathrooms), 0);
    results.push({
      field: "bathrooms",
      required: `${criteria.bathroom_count}+ BA`,
      actual:
        matchingBaths.length > 0
          ? `${matchingBaths[0].bathrooms} BA (${matchingBaths[0].floor_plan_name})`
          : pool.length > 0
            ? `Up to ${maxBath} BA`
            : "None listed",
      pass: matchingBaths.length > 0,
      source_field: "floor_plans.bathrooms",
    });
  }

  // Budget
  const effectiveBudgetCap = criteria.budget_soft ?? criteria.budget_max;
  if (effectiveBudgetCap !== null && effectiveBudgetCap !== undefined) {
    const { rent: relevantMinRent, sourceField } = getRelevantMinRent(
      property,
      candidatePlans
    );
    const { comparison: price } = effectiveMonthlyCost(
      property, { pricing_min: relevantMinRent }, criteria.budget_basis, criteria
    );
    const allIn = criteria.budget_basis === "total_monthly";
    const requiredText =
      criteria.budget_soft != null && criteria.budget_max != null
        ? `<= ${formatGroundedValue(criteria.budget_soft, undefined, undefined, "/mo", { preserveDecimals: true })} (target ${formatGroundedValue(
            criteria.budget_max,
            undefined,
            undefined,
            "/mo",
            { preserveDecimals: true }
          )})`
        : `<= ${formatGroundedValue(effectiveBudgetCap, undefined, undefined, "/mo", { preserveDecimals: true })}`;
    results.push({
      field: "budget",
      required: requiredText,
      actual:
        price !== null
          ? `${formatGroundedValue(price, authDate, undefined, "/mo", { preserveDecimals: true })} ${allIn ? "all-in" : "base rent"}`
          : relevantMinRent == null ? "Not recorded" : "Monthly fees not recorded",
      pass: price !== null && price <= effectiveBudgetCap,
      source_field: allIn ? "floor_plans.pricing_min + properties.fee_schedule" : sourceField,
    });
  }

  // Preferred cities
  if (criteria.preferred_cities.length > 0) {
    const propCityLower = (property.city || "").trim().toLowerCase();
    const cityMatch = criteria.preferred_cities.some((c) => {
      const target = c.trim().toLowerCase();
      if (!target || propCityLower.length === 0) return false;
      return propCityLower.includes(target) || target.includes(propCityLower);
    });
    results.push({
      field: "city",
      required: criteria.preferred_cities.join(", "),
      actual: property.city || "Not recorded",
      pass: cityMatch,
      source_field: "properties.city",
    });
  }

  // Preferred neighborhoods
  if (criteria.preferred_neighborhoods.length > 0) {
    const propCityLower = (property.city || "").trim().toLowerCase();
    const propNeighLower = (property.neighborhood || "").trim().toLowerCase();
    const neighMatch = criteria.preferred_neighborhoods.some((n) => {
      const target = n.trim().toLowerCase();
      if (!target) return false;
      return (
        (propNeighLower.length > 0 &&
          (propNeighLower.includes(target) || target.includes(propNeighLower))) ||
        (propCityLower.length > 0 && propCityLower.includes(target))
      );
    });
    results.push({
      field: "neighborhood",
      required: criteria.preferred_neighborhoods.join(", "),
      actual: property.neighborhood || property.city || "Not recorded",
      pass: neighMatch,
      source_field: "properties.neighborhood",
    });
  }

  // Commute
  if (criteria.commute_destination) {
    const maxMins = criteria.maximum_commute_minutes ?? 25;
    const commute = estimateCommuteToHub(property, criteria.commute_destination);
    results.push({
      field: "commute",
      required: `<= ${maxMins} min to ${criteria.commute_destination}`,
      actual: commute
        ? `~${commute.minutes} min (${commute.miles.toFixed(1)} mi to ${commute.label})`
        : "Coordinates or hub distance not recorded",
      pass: Boolean(commute && commute.minutes <= maxMins),
      source_field: "properties.latitude,properties.longitude",
    });
  }

  // Amenities
  if (criteria.amenities.length > 0) {
    const missing = findMissingAmenities(property, criteria.amenities);
    const matched = criteria.amenities.filter((a) => !missing.includes(a));
    results.push({
      field: "amenities",
      required: criteria.amenities.join(", "),
      actual:
        missing.length === 0
          ? `Recorded: ${matched.join(", ")}`
          : `Matched ${matched.length}/${criteria.amenities.length}; unconfirmed: ${missing.join(", ")}`,
      pass: missing.length === 0,
      source_field: "properties.amenities",
    });
  }

  // Parking
  const parkEval = getParkingEvaluation(property, criteria);
  if (
    parkEval.wantsCovered ||
    criteria.parking_required === true ||
    (!parkEval.isNoPrefText && Boolean(criteria.parking_requirements))
  ) {
    const parkingPass = parkEval.wantsCovered
      ? parkEval.hasCovered
      : parkEval.hasAnyParking;
    results.push({
      field: "parking",
      required: parkEval.wantsCovered
        ? criteria.parking_requirements || "Covered parking"
        : criteria.parking_requirements || "On-site parking",
      actual: ground(property.parking_information || (parkingPass ? "Confirmed in amenities" : "Not recorded")),
      pass: parkingPass,
      source_field: parkEval.sourceField,
    });
  }

  // Pets — omit when pets_required === "none" to avoid flagging prohibitions for pet-free searches
  const petEval = getPetEvaluation(property, criteria);
  if (petEval.active) {
    const requiredPetText = criteria.pet_requirements?.trim()
      ? criteria.pet_requirements.trim()
      : `Pets allowed (${criteria.pets_required})`;
    results.push({
      field: "pets",
      required: requiredPetText,
      actual: ground(petEval.petPolicyRaw || "Not recorded"),
      pass: Boolean(petEval.petPolicyRaw) && petEval.pass,
      source_field: "properties.pet_policy",
    });
  }

  // Move-in window vs recorded availability status
  if (criteria.move_in_date?.trim() || (criteria.move_in_month && criteria.move_in_year)) {
    const plans = candidatePlans.length > 0 ? candidatePlans : property.floor_plans;
    const statuses = Array.from(new Set(plans.map((fp) => fp.availability_status)));
    const hasOpen = plans.some(
      (fp) => fp.availability_status === "AVAILABLE" || fp.availability_status === "LIMITED"
    );
    results.push({
      field: "move_in",
      required: formatMoveInWindow(criteria),
      actual: statuses.length > 0 ? statuses.join(", ") : "No floor plans on record",
      pass: hasOpen,
      source_field: "floor_plans.availability_status",
    });
  }

  return results;
}

function getBestPlan(match: ApartmentMatchResult): FloorPlanRecord | undefined {
  const pool =
    match.matching_floor_plans.length > 0
      ? match.matching_floor_plans
      : match.property.floor_plans;
  if (pool.length === 0) return undefined;
  return [...pool].sort(
    (a, b) => (a.pricing_min ?? Number.POSITIVE_INFINITY) - (b.pricing_min ?? Number.POSITIVE_INFINITY)
  )[0];
}

function buildCandidateDifferentiators(
  match: ApartmentMatchResult,
  criteria: ExtractedSearchCriteria,
  setSize: number,
  amenityCounts: Map<string, number>,
  minSetRent: number | null,
  minRentCount: number,
  maxSetSqft: number | null,
  maxSqftCount: number
): RationaleCitedItem[] {
  const { property, matching_floor_plans: candidatePlans } = match;
  const authDate = getAuthoritativeVerificationDate(property.sources);
  const ground = (text: string) => groundRecordedProse(text, authDate).trim();
  const candidates: RationaleCitedItem[] = [];

  const push = (text: string, source_field: string) => {
    const cleaned = ground(text);
    if (!cleaned) return;
    if (!candidates.some((c) => c.text === cleaned)) {
      candidates.push({ text: cleaned, source_field });
    }
  };

  // 1. Unique or rarest amenities in this result set
  const rawAmenities = (property.amenities ?? []).map((a) => a.trim()).filter(Boolean);
  if (rawAmenities.length > 0) {
    const uniqueAmenities = rawAmenities.filter(
      (a) => (amenityCounts.get(a.toLowerCase()) ?? 0) === 1
    );
    const nonUniversal = rawAmenities
      .filter((a) => (amenityCounts.get(a.toLowerCase()) ?? setSize) < setSize)
      .sort(
        (a, b) =>
          (amenityCounts.get(a.toLowerCase()) ?? setSize) -
          (amenityCounts.get(b.toLowerCase()) ?? setSize)
      );
    const picked =
      uniqueAmenities.length > 0
        ? uniqueAmenities.slice(0, 2)
        : nonUniversal.length > 0
          ? nonUniversal.slice(0, 2)
          : rawAmenities.slice(0, 2);
    if (uniqueAmenities.length > 0 && setSize > 1) {
      push(`Unique amenity in this set: ${picked.join(", ")}`, "properties.amenities");
    } else if (nonUniversal.length > 0 && setSize > 1) {
      push(`Distinctive amenities: ${picked.join(", ")}`, "properties.amenities");
    } else {
      push(`Recorded amenities: ${picked.join(", ")}`, "properties.amenities");
    }
  }

  // 2. Starting rent distinction
  const bestPlan = getBestPlan(match);
  const { rent: relevantRent, sourceField: rentSourceField } = getRelevantMinRent(
    property,
    candidatePlans
  );
  if (relevantRent !== null) {
    if (setSize > 1 && minSetRent !== null && relevantRent === minSetRent && minRentCount === 1) {
      push(
        `Lowest recorded starting rent in this set: ${formatGroundedValue(
          relevantRent,
          authDate
        )}${bestPlan ? ` (${bestPlan.floor_plan_name})` : ""}`,
        rentSourceField
      );
    } else {
      push(
        `Starting rent ${formatGroundedValue(relevantRent, authDate)}${
          bestPlan ? ` on ${bestPlan.floor_plan_name}` : ""
        }`,
        rentSourceField
      );
    }
  }

  // 3. Floor plan square footage distinction
  if (bestPlan?.square_feet) {
    if (
      setSize > 1 &&
      maxSetSqft !== null &&
      bestPlan.square_feet === maxSetSqft &&
      maxSqftCount === 1
    ) {
      push(
        `Largest matching floor plan in this set: ${bestPlan.floor_plan_name} (${bestPlan.square_feet} sq ft)`,
        "floor_plans.square_feet"
      );
    } else {
      push(
        `${bestPlan.floor_plan_name} offers ${bestPlan.square_feet} sq ft (${formatBedLabel(
          bestPlan.bedrooms
        )}/${bestPlan.bathrooms}BA)`,
        "floor_plans.square_feet"
      );
    }
  }

  // 4. Active recorded leasing special (when current & non-expired)
  if (
    property.active_special?.trim() &&
    property.effective_verification_status !== "OUTDATED" &&
    !/\b(no active concession|expired)\b/i.test(property.active_special)
  ) {
    push(
      `Recorded leasing special: ${property.active_special.trim()}`,
      "property_pricing.special_offer"
    );
  }

  // 5. Neighborhood / location + commute distinction
  const commute = estimateCommuteToHub(property, criteria.commute_destination);
  if (commute) {
    push(
      `Located in ${
        property.neighborhood ? `${property.neighborhood} (${property.city})` : property.city
      } — ~${commute.minutes} min (${commute.miles.toFixed(1)} mi) to ${commute.label}`,
      "properties.latitude,properties.longitude"
    );
  } else if (property.neighborhood?.trim()) {
    push(
      `Located in ${property.neighborhood.trim()} (${property.city}) at ${property.address}`,
      "properties.neighborhood"
    );
  } else {
    push(
      `Located at ${property.address}, ${property.city}`,
      "properties.address"
    );
  }

  // 6. Parking information
  if (property.parking_information?.trim()) {
    push(`Parking: ${property.parking_information.trim()}`, "properties.parking_information");
  }

  // 7. Pet policy
  if (property.pet_policy?.trim()) {
    push(`Pet policy: ${property.pet_policy.trim()}`, "properties.pet_policy");
  }

  // 8. Floor plan catalog detail
  if (bestPlan) {
    push(
      `Listed layout: ${bestPlan.floor_plan_name} (${bestPlan.availability_status})`,
      "floor_plans.floor_plan_name"
    );
  }

  // 9. Address & source name tie-breakers
  push(`Street address: ${property.address}, ${property.city} ${property.postal_code}`, "properties.address");
  if (property.sources[0]?.source_name) {
    push(`Source on file: ${property.sources[0].source_name}`, "property_sources.source_name");
  }
  push(`Community listing: ${property.property_name}`, "properties.property_name");

  return candidates;
}

export function formatMatchRationaleText(rationale: MatchRationale): string {
  const parts: string[] = [];
  if (rationale.criterion_results.length > 0) {
    const criterionSummary = rationale.criterion_results
      .map((c) => `${c.field}: ${c.pass ? "pass" : "fail"} (${c.actual})`)
      .join("; ");
    parts.push(`Criteria — ${criterionSummary}.`);
  }
  if (rationale.differentiators.length > 0) {
    parts.push(
      `Highlights — ${rationale.differentiators.map((d) => d.text).join("; ")}.`
    );
  }
  if (rationale.caveats.length > 0) {
    parts.push(`Caveats — ${rationale.caveats.map((c) => c.text).join("; ")}.`);
  }
  return parts.join(" ");
}

/**
 * Generates validated, cited structured rationales across a result set so
 * differentiators and full rationale text stay distinct between cards.
 */
export function buildMatchRationales(
  criteria: ExtractedSearchCriteria,
  matches: ApartmentMatchResult[],
  options?: { now?: Date }
): ApartmentMatchResult[] {
  if (matches.length === 0) return [];

  const amenityCounts = new Map<string, number>();
  const rentValues: Array<number | null> = [];
  const sqftValues: Array<number | null> = [];

  for (const match of matches) {
    const seen = new Set<string>();
    for (const amenity of match.property.amenities ?? []) {
      const key = amenity.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      amenityCounts.set(key, (amenityCounts.get(key) ?? 0) + 1);
    }
    const { rent } = getRelevantMinRent(match.property, match.matching_floor_plans);
    rentValues.push(rent);
    sqftValues.push(getBestPlan(match)?.square_feet ?? null);
  }

  const validRents = rentValues.filter((v): v is number => v !== null);
  const minSetRent = validRents.length > 0 ? Math.min(...validRents) : null;
  const minRentCount =
    minSetRent !== null ? validRents.filter((v) => v === minSetRent).length : 0;

  const validSqfts = sqftValues.filter((v): v is number => v !== null);
  const maxSetSqft = validSqfts.length > 0 ? Math.max(...validSqfts) : null;
  const maxSqftCount =
    maxSetSqft !== null ? validSqfts.filter((v) => v === maxSetSqft).length : 0;

  const candidatePools = matches.map((match) =>
    buildCandidateDifferentiators(
      match,
      criteria,
      matches.length,
      amenityCounts,
      minSetRent,
      minRentCount,
      maxSetSqft,
      maxSqftCount
    )
  );

  const usedDifferentiatorTexts = new Set<string>();
  const usedDiffSignatures = new Set<string>();
  const usedRationaleTexts = new Set<string>();

  return matches.map((match, idx) => {
    const criterion_results = evaluateCriterionResults(criteria, match);
    const caveats = buildPropertyCaveats(
      match.property,
      match.matching_floor_plans,
      criteria,
      { now: options?.now, limit: 2 }
    );
    const pool = candidatePools[idx];
    const targetCount = Math.min(3, Math.max(2, Math.min(pool.length, 3)));
    const selected: RationaleCitedItem[] = [];

    // First pass: prefer candidates not yet used verbatim in this set
    for (const candidate of pool) {
      if (selected.length >= targetCount) break;
      if (!usedDifferentiatorTexts.has(candidate.text)) {
        selected.push(candidate);
      }
    }

    // Second pass: top up to targetCount if fewer unused candidates existed
    if (selected.length < targetCount) {
      for (const candidate of pool) {
        if (selected.length >= targetCount) break;
        if (!selected.some((s) => s.text === candidate.text)) {
          selected.push(candidate);
        }
      }
    }

    const diffSignature = () =>
      selected
        .map((d) => d.text)
        .join(" || ");

    // Collision safeguard: guarantee distinct differentiators and rationale text across set
    if (usedDiffSignatures.has(diffSignature())) {
      const replacement = pool.find(
        (c) => !selected.some((s) => s.text === c.text)
      );
      if (replacement) {
        if (selected.length >= 3) {
          selected[selected.length - 1] = replacement;
        } else {
          selected.push(replacement);
        }
      }
    }

    let rationale: MatchRationale = matchRationaleSchema.parse({
      criterion_results,
      differentiators: selected,
      caveats,
    });
    let explanation = formatMatchRationaleText(rationale);

    if (usedRationaleTexts.has(explanation)) {
      const fallbackText = groundRecordedProse(
        `${match.property.property_name} at ${match.property.address}, ${match.property.city}`,
        getAuthoritativeVerificationDate(match.property.sources)
      );
      const patched: RationaleCitedItem = {
        text: fallbackText,
        source_field: "properties.address",
      };
      const nextDiffs =
        selected.length >= 3
          ? [...selected.slice(0, 2), patched]
          : [...selected, patched];
      rationale = matchRationaleSchema.parse({
        criterion_results,
        differentiators: nextDiffs,
        caveats,
      });
      explanation = formatMatchRationaleText(rationale);
    }

    for (const item of rationale.differentiators) {
      usedDifferentiatorTexts.add(item.text);
    }
    usedDiffSignatures.add(rationale.differentiators.map((d) => d.text).join(" || "));
    usedRationaleTexts.add(explanation);

    warnFairHousingProse(
      "match_rationale",
      [
        ...rationale.criterion_results.map((c) => ({
          text: c.actual,
          sourceField: c.source_field,
        })),
        ...rationale.differentiators.map((d) => ({
          text: d.text,
          sourceField: d.source_field,
        })),
        ...rationale.caveats.map((c) => ({
          text: c.text,
          sourceField: c.source_field,
        })),
        { text: explanation },
      ],
      {
        recordFields: mergeRecordFields(
          extractPropertyRecordFields(match.property),
          extractCriteriaRecordFields(criteria)
        ),
      }
    );

    return {
      ...match,
      rationale,
      match_explanation: explanation,
    };
  });
}
