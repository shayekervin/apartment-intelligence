import { effectiveMonthlyCost } from "@/lib/config/budget";
import {
  extractCriteriaRecordFields,
  extractPropertyRecordFields,
  mergeRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  formatGroundedValue,
  getAuthoritativeVerificationDate,
  groundRecordedProse,
} from "@/lib/provenance";
import { formatDateShort } from "@/lib/utils";
import { matchReasonChipsSchema } from "@/lib/validations/schemas";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
  FloorPlanRecord,
  MatchRationale,
  MatchReasonChip,
  PropertyWithIntelligence,
} from "@/types/domain";
import {
  DFW_HUBS,
  estimatePeakCommuteMinutes,
  haversineMiles,
} from "./rationale";

export const MAX_REASON_CHIPS = 3;

export interface DistanceHub {
  key: string;
  lat: number;
  lng: number;
  label: string;
  shortLabel: string;
}

const HUB_SHORT_LABELS: Record<string, string> = {
  "Downtown Dallas": "Downtown",
  "Uptown Dallas": "Uptown",
  "Irving / Las Colinas": "Las Colinas",
  "Legacy West / Plano": "Legacy West",
  "Dallas Medical District": "Medical District",
};

const SORTED_HUB_KEYS = Object.keys(DFW_HUBS).sort(
  (a, b) => b.length - a.length
);

function toDistanceHub(key: string): DistanceHub {
  const hub = DFW_HUBS[key];
  return {
    key,
    lat: hub.lat,
    lng: hub.lng,
    label: hub.label,
    shortLabel: HUB_SHORT_LABELS[hub.label] ?? hub.label,
  };
}

/**
 * Resolves the DFW reference hub used for distance tie-breaking and
 * "closest to <Hub>" reason chips. Checks commute_destination first,
 * then preferred_neighborhoods, then preferred_cities.
 */
export function resolveDistanceHub(
  criteria: Pick<
    ExtractedSearchCriteria,
    "commute_destination" | "preferred_neighborhoods" | "preferred_cities"
  >
): DistanceHub | null {
  const matchText = (raw: string | null | undefined): DistanceHub | null => {
    const target = (raw ?? "").trim().toLowerCase();
    if (!target) return null;
    const key = SORTED_HUB_KEYS.find((k) => target.includes(k));
    if (key) return toDistanceHub(key);
    if (target.includes("dallas")) return toDistanceHub("downtown dallas");
    return null;
  };

  const fromCommute = matchText(criteria.commute_destination);
  if (fromCommute) return fromCommute;

  for (const neighborhood of criteria.preferred_neighborhoods ?? []) {
    const hit = matchText(neighborhood);
    if (hit) return hit;
  }

  for (const city of criteria.preferred_cities ?? []) {
    const hit = matchText(city);
    if (hit) return hit;
  }

  return null;
}

export function getMatchRelevantMinRent(
  property: PropertyWithIntelligence,
  candidatePlans: FloorPlanRecord[]
): { rent: number | null; sourceField: string } {
  const planMins = candidatePlans
    .map((fp) => fp.pricing_min)
    .filter((n): n is number => typeof n === "number");
  if (planMins.length > 0) {
    return {
      rent: Math.min(...planMins),
      sourceField: "floor_plans.pricing_min",
    };
  }
  const anyPlanMin = property.floor_plans
    .map((fp) => fp.pricing_min)
    .filter((n): n is number => typeof n === "number");
  if (property.min_rent !== null) {
    return {
      rent: property.min_rent,
      sourceField:
        anyPlanMin.length > 0
          ? "floor_plans.pricing_min"
          : "property_pricing.minimum_price",
    };
  }
  return { rent: null, sourceField: "floor_plans.pricing_min" };
}

export function getMatchDistanceMiles(
  property: Pick<PropertyWithIntelligence, "latitude" | "longitude">,
  hub: DistanceHub | null
): number | null {
  if (!hub || property.latitude === null || property.longitude === null) {
    return null;
  }
  if (!Number.isFinite(property.latitude) || !Number.isFinite(property.longitude)) {
    return null;
  }
  return haversineMiles(property.latitude, property.longitude, hub.lat, hub.lng);
}

function getBestPlan(match: ApartmentMatchResult): FloorPlanRecord | undefined {
  const pool =
    match.matching_floor_plans.length > 0
      ? match.matching_floor_plans
      : match.property.floor_plans;
  if (pool.length === 0) return undefined;
  return [...pool].sort(
    (a, b) =>
      (a.pricing_min ?? Number.POSITIVE_INFINITY) -
      (b.pricing_min ?? Number.POSITIVE_INFINITY)
  )[0];
}

function propertyMatchesAmenity(
  property: PropertyWithIntelligence,
  reqAmenity: string
): boolean {
  const hay = `${property.amenities.join(" ")} ${property.description || ""} ${property.parking_information || ""}`.toLowerCase();
  const token = reqAmenity.trim().toLowerCase();
  if (!token) return false;
  return (
    hay.includes(token) ||
    (token.includes("fitness") && hay.includes("gym")) ||
    (token.includes("gym") && hay.includes("fitness")) ||
    (token.includes("washer") && hay.includes("washer")) ||
    (token.includes("laundry") && hay.includes("washer")) ||
    (token.includes("work") && hay.includes("coworking"))
  );
}

function normalizeLabel(label: string): string {
  return label.trim().toLowerCase();
}

function truncateLabel(label: string): string {
  const cleaned = label.replace(/\s+/g, " ").trim();
  return cleaned.length > 160 ? cleaned.slice(0, 157) + "..." : cleaned;
}

function makeChip(
  label: string,
  source_field: string,
  kind: MatchReasonChip["kind"],
  authDate: string | null
): MatchReasonChip {
  const grounded = label.includes("$")
    ? groundRecordedProse(label, authDate)
    : label;
  return {
    label: truncateLabel(grounded),
    source_field,
    kind,
  };
}

function sameChipSet(
  a: readonly MatchReasonChip[],
  b: readonly MatchReasonChip[]
): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((c) => normalizeLabel(c.label)));
  if (setA.size !== b.length) return false;
  return b.every((c) => setA.has(normalizeLabel(c.label)));
}

/**
 * Pure, deterministic assignment of ordinal ranks (1..N) and up to 3 grounded
 * reason chips per match, derived strictly from criterion results, set-level
 * deltas, and recorded property fields. Guarantees no two adjacent matches
 * share all reason chips when distinguishing fields exist.
 */
export function assignRanksAndReasonChips(
  criteria: ExtractedSearchCriteria,
  matches: ApartmentMatchResult[]
): ApartmentMatchResult[] {
  if (matches.length === 0) return [];

  const hub = resolveDistanceHub(criteria);
  const amenityFreq = new Map<string, number>();

  const meta = matches.map((match) => {
    const seen = new Set<string>();
    for (const amenity of match.property.amenities ?? []) {
      const key = amenity.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      amenityFreq.set(key, (amenityFreq.get(key) ?? 0) + 1);
    }

    const { rent, sourceField: rentSourceField } = getMatchRelevantMinRent(
      match.property,
      match.matching_floor_plans
    );
    const distanceMiles = getMatchDistanceMiles(match.property, hub);
    const authDate = getAuthoritativeVerificationDate(match.property.sources);
    const parsedAuthMs = authDate ? Date.parse(authDate) : Number.NaN;
    const authMs = Number.isFinite(parsedAuthMs) ? parsedAuthMs : null;
    const bestPlan = getBestPlan(match);

    return {
      match,
      rent,
      rentSourceField,
      distanceMiles,
      authDate,
      authMs,
      bestPlan,
      sqft: bestPlan?.square_feet ?? null,
      isStretch: Boolean(match.is_stretch),
    };
  });

  // Set-level minimums/maximums for delta chips
  const inBudgetRents = meta
    .filter((m) => !m.isStretch && m.rent !== null)
    .map((m) => m.rent!);
  const fallbackRents = meta
    .filter((m) => m.rent !== null)
    .map((m) => m.rent!);
  const rentPool = inBudgetRents.length > 0 ? inBudgetRents : fallbackRents;
  const minRent = rentPool.length > 0 ? Math.min(...rentPool) : null;
  const minRentCount =
    minRent !== null ? rentPool.filter((r) => r === minRent).length : 0;

  const validDistances = meta
    .map((m) => m.distanceMiles)
    .filter((d): d is number => d !== null);
  const minDistance =
    validDistances.length > 0 ? Math.min(...validDistances) : null;
  const minDistanceCount =
    minDistance !== null
      ? validDistances.filter((d) => Math.abs(d - minDistance) <= 1e-6).length
      : 0;

  const validSqfts = meta
    .map((m) => m.sqft)
    .filter((s): s is number => s !== null);
  const maxSqft = validSqfts.length > 0 ? Math.max(...validSqfts) : null;
  const maxSqftCount =
    maxSqft !== null ? validSqfts.filter((s) => s === maxSqft).length : 0;

  const validAuthMs = meta
    .map((m) => m.authMs)
    .filter((t): t is number => t !== null);
  const maxAuthMs = validAuthMs.length > 0 ? Math.max(...validAuthMs) : null;
  const maxAuthCount =
    maxAuthMs !== null ? validAuthMs.filter((t) => t === maxAuthMs).length : 0;

  const output: ApartmentMatchResult[] = [];

  for (let i = 0; i < meta.length; i++) {
    const item = meta[i];
    const {
      match,
      rent,
      rentSourceField,
      distanceMiles,
      authDate,
      authMs,
      bestPlan,
      sqft,
    } = item;
    const { property } = match;
    const candidates: MatchReasonChip[] = [];
    const seenLabels = new Set<string>();

    const push = (
      label: string,
      source_field: string,
      kind: MatchReasonChip["kind"]
    ) => {
      const chip = makeChip(label, source_field, kind, authDate);
      const key = normalizeLabel(chip.label);
      if (!chip.label || seenLabels.has(key)) return;
      seenLabels.add(key);
      candidates.push(chip);
    };

    const criterionMap = new Map(
      match.rationale.criterion_results.map((c) => [c.field, c])
    );

    // -------------------------------------------------------------------------
    // Tier 1: Set-level deltas (kind: "delta")
    // -------------------------------------------------------------------------
    const { total, comparison, monthlyFeesStatus } = effectiveMonthlyCost(
      property, { pricing_min: rent }, criteria.budget_basis, criteria
    );
    const cap = criteria.budget_max;
    const unknownBasis = (criteria.budget_basis ?? "unknown") === "unknown";
    const overWithFees = cap != null && total != null && total > cap;
    const qualified = total != null && total !== rent;
    const canClaim = cap != null && total != null && comparison != null &&
      comparison <= cap && !(unknownBasis && overWithFees);
    if (cap != null && monthlyFeesStatus === "unknown") {
      push("Monthly fees not recorded", "properties.fee_schedule", "record");
    } else if (unknownBasis && overWithFees) {
      push(
        `All-in ${formatGroundedValue(total, authDate, undefined, "/mo", { preserveDecimals: true })} exceeds budget with required fees`,
        "floor_plans.pricing_min + properties.fee_schedule",
        "delta"
      );
    }
    let emittedLowestRent = false;
    if (!item.isStretch && rent !== null && minRent !== null && rent === minRent) {
      emittedLowestRent = true;
      const inBudgetScope = canClaim && !qualified;
      const label =
        minRentCount === 1
          ? inBudgetScope
            ? "lowest rent in your budget"
            : "lowest rent in results"
          : inBudgetScope
            ? "tied for lowest rent in your budget"
            : "tied for lowest rent in results";
      push(label, rentSourceField, "delta");
    }

    let emittedClosest = false;
    if (
      hub &&
      distanceMiles !== null &&
      minDistance !== null &&
      Math.abs(distanceMiles - minDistance) <= 1e-6
    ) {
      emittedClosest = true;
      const label =
        minDistanceCount === 1
          ? `closest to ${hub.shortLabel}`
          : `tied closest to ${hub.shortLabel}`;
      push(label, "properties.latitude,properties.longitude", "delta");
    }

    if (
      meta.length > 1 &&
      sqft !== null &&
      maxSqft !== null &&
      sqft === maxSqft &&
      maxSqftCount === 1
    ) {
      push(
        `largest layout (${sqft.toLocaleString("en-US")} sq ft)`,
        "floor_plans.square_feet",
        "delta"
      );
    }

    if (
      meta.length > 1 &&
      authDate !== null &&
      authMs !== null &&
      maxAuthMs !== null &&
      authMs === maxAuthMs &&
      maxAuthCount === 1
    ) {
      push(
        `most recently verified (${formatDateShort(authDate)})`,
        "property_sources.last_checked_at",
        "delta"
      );
    }

    if ((!emittedLowestRent || qualified) && !item.isStretch && canClaim && comparison < cap) {
      const savings = Math.round((cap - comparison) * 100) / 100;
      const allIn = criteria.budget_basis === "total_monthly";
      const basis = qualified ? (allIn ? " (all-in)" : " (base rent)") : "";
      push(
        `${formatGroundedValue(savings, authDate, undefined, "/mo", { preserveDecimals: true })} under budget${basis}`,
        allIn ? "floor_plans.pricing_min + properties.fee_schedule" : rentSourceField,
        "delta"
      );
    }

    // -------------------------------------------------------------------------
    // Tier 2: Passing criteria from rationale.criterion_results (kind: "criterion")
    // -------------------------------------------------------------------------
    const parkingCriterion = criterionMap.get("parking");
    const addedAmenities = new Set<string>();

    for (const reqAmenity of criteria.amenities ?? []) {
      const token = reqAmenity.trim().toLowerCase();
      if (!token) continue;
      if (!propertyMatchesAmenity(property, reqAmenity)) continue;
      if (parkingCriterion?.pass && token.includes("parking")) {
        continue;
      }
      addedAmenities.add(token);
      push(`${token} on record`, "properties.amenities", "criterion");
    }

    const commuteCriterion = criterionMap.get("commute");
    if (commuteCriterion?.pass && !emittedClosest && hub && distanceMiles !== null) {
      push(
        `~${estimatePeakCommuteMinutes(distanceMiles)} min to ${hub.shortLabel} (estimated)`,
        "properties.latitude,properties.longitude",
        "criterion"
      );
    }

    if (parkingCriterion?.pass) {
      const parkHay = `${property.parking_information || ""} ${(property.amenities ?? []).join(" ")}`.toLowerCase();
      const hasCovered =
        parkHay.includes("cover") ||
        parkHay.includes("garage") ||
        parkHay.includes("carport");
      push(
        hasCovered ? "covered parking on record" : "parking on record",
        parkingCriterion.source_field,
        "criterion"
      );
    }

    const petsCriterion = criterionMap.get("pets");
    if (petsCriterion?.pass) {
      const petLabel =
        criteria.pets_required === "dog"
          ? "dogs welcome on record"
          : criteria.pets_required === "cat"
            ? "cats welcome on record"
            : "pets allowed on record";
      push(petLabel, petsCriterion.source_field, "criterion");
    }

    const neighborhoodCriterion = criterionMap.get("neighborhood");
    if (neighborhoodCriterion?.pass && property.neighborhood?.trim()) {
      push(
        `${property.neighborhood.trim()} match`,
        neighborhoodCriterion.source_field,
        "criterion"
      );
    }

    const bedroomsCriterion = criterionMap.get("bedrooms");
    if (bedroomsCriterion?.pass && criteria.bedroom_count != null) {
      const bedLabel =
        criteria.bedroom_count === 0
          ? "studio on record"
          : `${criteria.bedroom_count}BR on record`;
      push(bedLabel, bedroomsCriterion.source_field, "criterion");
    }

    const moveInCriterion = criterionMap.get("move_in");
    if (
      moveInCriterion?.pass &&
      (match.matching_floor_plans.length > 0
        ? match.matching_floor_plans
        : property.floor_plans
      ).some((fp) => fp.availability_status === "AVAILABLE")
    ) {
      push(
        "available layout on record",
        moveInCriterion.source_field,
        "criterion"
      );
    }

    // -------------------------------------------------------------------------
    // Tier 3: Distinctive record facts & fallback identifiers (kind: "record")
    // -------------------------------------------------------------------------
    const rarestAmenities = Array.from(
      new Set(
        (property.amenities ?? [])
          .map((a) => a.trim())
          .filter(Boolean)
          .filter((a) => !addedAmenities.has(a.toLowerCase()))
      )
    ).sort((a, b) => {
      const freqDiff =
        (amenityFreq.get(a.toLowerCase()) ?? meta.length) -
        (amenityFreq.get(b.toLowerCase()) ?? meta.length);
      if (freqDiff !== 0) return freqDiff;
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });

    for (const amenity of rarestAmenities) {
      push(`${amenity.toLowerCase()} on record`, "properties.amenities", "record");
    }

    if (
      property.active_special?.trim() &&
      property.effective_verification_status !== "OUTDATED" &&
      !/\b(no active concession|expired)\b/i.test(property.active_special)
    ) {
      push(
        "leasing special on record",
        "property_pricing.special_offer",
        "record"
      );
    }

    if (sqft !== null) {
      push(
        `${sqft.toLocaleString("en-US")} sq ft layout`,
        "floor_plans.square_feet",
        "record"
      );
    }

    if (bestPlan?.floor_plan_name?.trim()) {
      push(
        `${bestPlan.floor_plan_name.trim()} layout`,
        "floor_plans.floor_plan_name",
        "record"
      );
    }

    if (property.neighborhood?.trim()) {
      push(
        `${property.neighborhood.trim()} location`,
        "properties.neighborhood",
        "record"
      );
    } else if (property.city?.trim()) {
      push(`${property.city.trim()} location`, "properties.city", "record");
    }

    if (hub && distanceMiles !== null) {
      push(
        `${distanceMiles.toFixed(1)} mi to ${hub.shortLabel}`,
        "properties.latitude,properties.longitude",
        "record"
      );
    }

    if (authDate !== null) {
      push(
        `verified ${formatDateShort(authDate)}`,
        "property_sources.last_checked_at",
        "record"
      );
    }

    if (rent !== null) {
      push(
        `starts at ${formatGroundedValue(rent, authDate)}`,
        rentSourceField,
        "record"
      );
    }

    if (bestPlan?.floor_plan_name?.trim()) {
      push(
        `${bestPlan.floor_plan_name.trim()} plan`,
        "floor_plans.floor_plan_name",
        "record"
      );
    }

    if (property.address?.trim()) {
      push(property.address.trim(), "properties.address", "record");
    }

    if (property.sources[0]?.source_name?.trim()) {
      push(
        property.sources[0].source_name.trim(),
        "property_sources.source_name",
        "record"
      );
    }

    if (property.property_name?.trim()) {
      push(
        property.property_name.trim(),
        "properties.property_name",
        "record"
      );
    }

    // -------------------------------------------------------------------------
    // Selection + adjacent collision safeguard
    // -------------------------------------------------------------------------
    const selected = candidates.slice(0, MAX_REASON_CHIPS);

    if (i > 0 && sameChipSet(selected, output[i - 1].reason_chips)) {
      const prevMeta = meta[i - 1];
      const prevSet = new Set(
        output[i - 1].reason_chips.map((c) => normalizeLabel(c.label))
      );
      const pairwiseDeltas: MatchReasonChip[] = [];

      if (rent !== null && prevMeta.rent !== null && rent !== prevMeta.rent) {
        const diff = Math.abs(rent - prevMeta.rent);
        const dir = rent < prevMeta.rent ? `less than #${i}` : `above #${i}`;
        pairwiseDeltas.push(
          makeChip(
            `${formatGroundedValue(diff, authDate, undefined, "/mo")} ${dir}`,
            rentSourceField,
            "delta",
            authDate
          )
        );
      }

      if (
        hub &&
        distanceMiles !== null &&
        prevMeta.distanceMiles !== null &&
        Math.abs(distanceMiles - prevMeta.distanceMiles) >= 0.05
      ) {
        pairwiseDeltas.push(
          makeChip(
            `${distanceMiles.toFixed(1)} mi to ${hub.shortLabel}`,
            "properties.latitude,properties.longitude",
            "delta",
            authDate
          )
        );
      }

      if (authDate !== null && authDate !== prevMeta.authDate) {
        pairwiseDeltas.push(
          makeChip(
            `verified ${formatDateShort(authDate)}`,
            "property_sources.last_checked_at",
            "delta",
            authDate
          )
        );
      }

      if (sqft !== null && sqft !== prevMeta.sqft) {
        pairwiseDeltas.push(
          makeChip(
            `${sqft.toLocaleString("en-US")} sq ft layout`,
            "floor_plans.square_feet",
            "delta",
            authDate
          )
        );
      }

      const prevAmenities = new Set(
        (prevMeta.match.property.amenities ?? []).map((a) =>
          a.trim().toLowerCase()
        )
      );
      for (const amenity of property.amenities ?? []) {
        const clean = amenity.trim();
        if (!clean || prevAmenities.has(clean.toLowerCase())) continue;
        pairwiseDeltas.push(
          makeChip(
            `${clean.toLowerCase()} on record`,
            "properties.amenities",
            "record",
            authDate
          )
        );
        break;
      }

      if (
        property.neighborhood?.trim() &&
        property.neighborhood.trim().toLowerCase() !==
          (prevMeta.match.property.neighborhood ?? "").trim().toLowerCase()
      ) {
        pairwiseDeltas.push(
          makeChip(
            `${property.neighborhood.trim()} location`,
            "properties.neighborhood",
            "record",
            authDate
          )
        );
      }

      const kept =
        selected.length >= MAX_REASON_CHIPS
          ? selected.slice(0, selected.length - 1)
          : selected;
      const keptSet = new Set(kept.map((c) => normalizeLabel(c.label)));
      const replacement = [...pairwiseDeltas, ...candidates].find((c) => {
        const key = normalizeLabel(c.label);
        return key.length > 0 && !prevSet.has(key) && !keptSet.has(key);
      });

      if (replacement) {
        if (selected.length >= MAX_REASON_CHIPS) {
          selected[selected.length - 1] = replacement;
        } else {
          selected.push(replacement);
        }
      }
    }

    const validated = matchReasonChipsSchema.parse(selected);
    warnFairHousingProse(
      "reason_chips",
      validated.map((chip) => ({
        text: chip.label,
        sourceField: chip.source_field,
      })),
      {
        recordFields: mergeRecordFields(
          extractPropertyRecordFields(property),
          extractCriteriaRecordFields(criteria)
        ),
      }
    );
    output.push({
      ...match,
      rank: i + 1,
      reason_chips: validated,
    });
  }

  return output;
}

/**
 * Fallback chip derivation for legacy saved match rows created before T6
 * (where reason_chips is null in the database).
 */
export function deriveFallbackChipsFromRationale(
  rationale: MatchRationale | null | undefined
): MatchReasonChip[] {
  if (!rationale) return [];
  const chips: MatchReasonChip[] = [];
  const seen = new Set<string>();

  const push = (
    rawLabel: string,
    source_field: string,
    kind: MatchReasonChip["kind"]
  ) => {
    if (chips.length >= MAX_REASON_CHIPS) return;
    const label = truncateLabel(rawLabel);
    const key = normalizeLabel(label);
    if (!label || seen.has(key)) return;
    seen.add(key);
    chips.push({ label, source_field, kind });
  };

  for (const criterion of rationale.criterion_results ?? []) {
    if (!criterion.pass) continue;
    push(
      `${criterion.field.replaceAll("_", " ")} match`,
      criterion.source_field,
      "criterion"
    );
  }

  for (const diff of rationale.differentiators ?? []) {
    push(diff.text, diff.source_field, "record");
  }

  warnFairHousingProse(
    "reason_chips",
    chips.map((chip) => ({
      text: chip.label,
      sourceField: chip.source_field,
    }))
  );

  return chips;
}
