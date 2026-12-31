import { formatCurrencyExact } from "@/lib/utils";
import type {
  BudgetBasis,
  ExtractedSearchCriteria,
  FeeSchedule,
  FloorPlanRecord,
  MonthlyFeesStatus,
  PropertyWithIntelligence,
} from "@/types/domain";

/**
 * Soft budget configuration and pure calculation helpers.
 *
 * All soft-budget percentage, cap, rounding increment, and extraction confidence
 * constants live here so call sites never inline numeric literals.
 */

export const SOFT_BUDGET_PCT = 0.1;
export const SOFT_BUDGET_CAP = 200;
export const SOFT_BUDGET_ROUND_INCREMENT = 25;
export const SOFT_BUDGET_INFERRED_CONFIDENCE = 0.6;

const toCents = (value: number): number => Math.round(value * 100);
const fromCents = (cents: number): number => cents / 100;

/**
 * Computes the soft budget ceiling for a stated target rent:
 * min(round_up_25(budgetMax * (1 + SOFT_BUDGET_PCT)), budgetMax + SOFT_BUDGET_CAP).
 *
 * Cent-level rounding prior to Math.ceil avoids IEEE-754 drift such as
 * 1500 * 1.1 === 1650.0000000000002 rounding up to 1675 instead of 1650.
 */
export function computeSoftBudget(budgetMax: number): number {
  const expanded = Math.round(budgetMax * (1 + SOFT_BUDGET_PCT) * 100) / 100;
  const roundedUp =
    Math.ceil(expanded / SOFT_BUDGET_ROUND_INCREMENT) *
    SOFT_BUDGET_ROUND_INCREMENT;
  return Math.min(roundedUp, budgetMax + SOFT_BUDGET_CAP);
}

/**
 * Returns the dollar delta above budgetMax when rent falls inside the stretch band
 * (rent > budgetMax && rent <= budgetSoft), or null otherwise.
 * Comparisons and subtraction run in integer cents to preserve exact decimals.
 */
export function computeStretchDelta(
  rent: number | null | undefined,
  budgetMax: number | null | undefined,
  budgetSoft: number | null | undefined
): number | null {
  if (
    rent === null ||
    rent === undefined ||
    budgetMax === null ||
    budgetMax === undefined ||
    budgetSoft === null ||
    budgetSoft === undefined
  ) {
    return null;
  }
  if (!Number.isFinite(rent) || !Number.isFinite(budgetMax) || !Number.isFinite(budgetSoft)) {
    return null;
  }
  const rentCents = toCents(rent);
  const maxCents = toCents(budgetMax);
  const softCents = toCents(budgetSoft);
  if (rentCents > maxCents && rentCents <= softCents) {
    return fromCents(rentCents - maxCents);
  }
  return null;
}

/**
 * Renders the standardized stretch chip label: "stretch, +$N over" (preserving cents when present).
 */
export function formatStretchChipLabel(overBy: number): string {
  return `stretch, +${formatCurrencyExact(overBy)} over`;
}

/**
 * Default state of the renter UI "show stretch" toggle:
 * on when budget_soft is non-null, off otherwise.
 */
export function defaultShowStretch(
  budgetSoft: number | null | undefined
): boolean {
  return budgetSoft !== null && budgetSoft !== undefined;
}

function inspectMandatoryMonthlyFees(schedule: FeeSchedule | null | undefined) {
  if (!schedule || typeof schedule !== "object") {
    return {
      hasTrash: false,
      hasAmenity: false,
      requiredOther: [] as NonNullable<FeeSchedule["other_fees"]>,
      hasMandatoryEntry: false,
      hasPositiveMandatory: false,
    };
  }
  const hasTrash =
    typeof schedule.trash_fee === "number" &&
    Number.isFinite(schedule.trash_fee) &&
    schedule.trash_fee >= 0;
  const hasAmenity =
    typeof schedule.amenity_fee === "number" &&
    Number.isFinite(schedule.amenity_fee) &&
    schedule.amenity_fee >= 0;
  const requiredOther = (schedule.other_fees ?? []).filter(
    (fee) =>
      fee.frequency === "monthly" &&
      fee.required !== false &&
      typeof fee.amount === "number" &&
      Number.isFinite(fee.amount) &&
      fee.amount >= 0
  );
  const hasMandatoryEntry = hasTrash || hasAmenity || requiredOther.length > 0;
  const hasPositiveMandatory =
    (hasTrash && schedule.trash_fee! > 0) ||
    (hasAmenity && schedule.amenity_fee! > 0) ||
    requiredOther.some((fee) => fee.amount > 0);
  return {
    hasTrash,
    hasAmenity,
    requiredOther,
    hasMandatoryEntry,
    hasPositiveMandatory,
  };
}

/**
 * Resolves whether a property's mandatory monthly fees are verified, verified
 * as none ($0), or unknown (missing, empty, or partial schedule).
 * Never treats missing/partial schedules as $0.
 */
export function resolveMonthlyFeesStatus(
  schedule: FeeSchedule | null | undefined
): MonthlyFeesStatus {
  if (!schedule || typeof schedule !== "object") return "unknown";
  const { hasMandatoryEntry, hasPositiveMandatory } =
    inspectMandatoryMonthlyFees(schedule);
  const explicit = schedule.monthly_fees_status;
  if (explicit === "unknown") return "unknown";
  if (explicit === "none") return hasPositiveMandatory ? "unknown" : "none";
  if (explicit === "verified") {
    if (!hasMandatoryEntry) return "unknown";
    return hasPositiveMandatory ? "verified" : "none";
  }
  return hasPositiveMandatory ? "verified" : "unknown";
}

/** Legacy monthly entries are required unless explicitly marked optional.
 * Scalar charges lack requirement flags. Pet and parking charges depend on
 * the renter, while trash and amenity charges are recurring property fees.
 * Partial schedules without verified mandatory monthly fees resolve to "unknown"
 * and return null total rather than assuming $0.
 */
export function effectiveMonthlyCost(
  property: Pick<PropertyWithIntelligence, "fee_schedule">,
  plan: Pick<FloorPlanRecord, "pricing_min">,
  basis: BudgetBasis = "unknown",
  criteria?: Pick<ExtractedSearchCriteria, "pets_required" | "parking_required"> | null
) {
  const schedule = property.fee_schedule;
  const rent = plan.pricing_min;
  const conditional: string[] = [];
  const monthlyFeesStatus = resolveMonthlyFeesStatus(schedule);
  const { hasTrash, hasAmenity, requiredOther } =
    inspectMandatoryMonthlyFees(schedule);

  let baseRequiredCents = 0;
  let conditionalRequiredCents = 0;
  if (schedule != null && typeof schedule === "object") {
    if (hasTrash) baseRequiredCents += toCents(schedule.trash_fee!);
    if (hasAmenity) baseRequiredCents += toCents(schedule.amenity_fee!);
    for (const fee of requiredOther) {
      baseRequiredCents += toCents(fee.amount);
    }
    if (schedule.pet_rent) {
      const pet = criteria?.pets_required;
      if (pet === "dog" || pet === "cat" || pet === "other") {
        conditionalRequiredCents += toCents(schedule.pet_rent);
      } else {
        conditional.push("pet rent");
      }
    }
    if (schedule.parking_fee) {
      if (criteria?.parking_required === true) {
        conditionalRequiredCents += toCents(schedule.parking_fee);
      } else {
        conditional.push("parking");
      }
    }
    for (const fee of schedule.other_fees ?? []) {
      if (fee.frequency === "conditional" ||
          (fee.frequency === "monthly" && fee.required === false)) {
        conditional.push(fee.label);
      }
    }
  }
  const requiredCents = baseRequiredCents + conditionalRequiredCents;
  const requiredMonthlyFees =
    monthlyFeesStatus === "unknown" ? null : fromCents(requiredCents);
  const total =
    monthlyFeesStatus === "unknown" || rent == null || !Number.isFinite(rent)
      ? null
      : fromCents(toCents(rent) + requiredCents);
  return {
    total,
    requiredMonthlyFees,
    monthlyFeesStatus,
    conditional,
    comparison: basis === "total_monthly" ? total : rent,
  };
}
