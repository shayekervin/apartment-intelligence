import type { BudgetBasis, ExtractedSearchCriteria, PropertyWithIntelligence, FloorPlanRecord } from "@/types/domain";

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
  if (rent > budgetMax && rent <= budgetSoft) {
    return Math.round(rent - budgetMax);
  }
  return null;
}

/**
 * Renders the standardized stretch chip label: "stretch, +$N over".
 */
export function formatStretchChipLabel(overBy: number): string {
  return `stretch, +$${Math.round(overBy).toLocaleString("en-US")} over`;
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

/** Legacy monthly entries are required unless explicitly marked optional.
 * Scalar charges lack requirement flags. Pet and parking charges depend on
 * the renter, while trash and amenity charges are recurring property fees.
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
  let required = 0;
  if (schedule != null) {
    required = (schedule.trash_fee ?? 0) + (schedule.amenity_fee ?? 0);
    if (schedule.pet_rent) {
      const pet = criteria?.pets_required;
      if (pet === "dog" || pet === "cat" || pet === "other") {
        required += schedule.pet_rent;
      } else {
        conditional.push("pet rent");
      }
    }
    if (schedule.parking_fee) {
      if (criteria?.parking_required === true) {
        required += schedule.parking_fee;
      } else {
        conditional.push("parking");
      }
    }
    for (const fee of schedule.other_fees ?? []) {
      if (fee.frequency === "conditional" ||
          (fee.frequency === "monthly" && fee.required === false)) {
        conditional.push(fee.label);
      } else if (fee.frequency === "monthly") {
        required += fee.amount;
      }
    }
  }
  const total = schedule == null || rent == null
    ? null
    : Math.round((rent + required) * 100) / 100;
  return {
    total,
    conditional,
    comparison: basis === "total_monthly" ? total : rent,
  };
}
