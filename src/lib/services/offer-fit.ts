import type { ExtractedSearchCriteria, FloorPlanRecord, PropertyWithIntelligence } from "@/types/domain";

export type Requirements = Partial<Pick<ExtractedSearchCriteria,
  "budget_max" | "budget_basis" | "bedroom_count" | "bathroom_count" | "move_in_date">>;

export const fitLabels = ["Matches", "Needs confirmation", "Doesn’t fit"] as const;
const dateOnly = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;

// Expand a batch into independent options. Never use the layout minimum as a unit quote.
export function reviewOffers(p: PropertyWithIntelligence, c: Requirements) {
  const options = p.floor_plans.flatMap(plan => {
    const quotes = plan.offers?.length ? plan.offers : [null];
    return quotes.map(quote => {
      const fail: string[] = [], check: string[] = [];
      const base = quote ? quote.rent : plan.pricing_min;
      const fees = quote?.fees ?? null;
      const cost = base == null ? null : Math.round(base * 100) +
        (c.budget_basis === "TOTAL" && fees != null ? Math.round(fees * 100) : 0);
      if (c.bedroom_count != null && plan.bedrooms !== c.bedroom_count) fail.push("Bedroom count differs");
      if (c.bathroom_count != null && plan.bathrooms < c.bathroom_count) fail.push("Too few bathrooms");
      if (base == null) check.push("Pricing is missing — confirm base rent");
      if (c.budget_basis === "TOTAL" && fees == null) check.push("Confirm required monthly fees");
      if (cost != null && c.budget_max != null && cost > Math.round(c.budget_max * 100))
        fail.push("Over budget");
      if (c.move_in_date) {
        if (!dateOnly(c.move_in_date)) check.push("Confirm exact move-in date");
        else if (!quote?.unit || !quote.ready || !dateOnly(quote.ready)) check.push("Confirm unit and ready date");
        else if (quote.ready > c.move_in_date) fail.push("Ready after requested date");
      }
      if (p.effective_verification_status !== "VERIFIED" || plan.approved === false ||
          !["AVAILABLE","LIMITED"].includes(plan.availability_status) ||
          (plan.feed_confidence != null && plan.feed_confidence < 60) ||
          (plan.feed_observed_at && !(Date.parse(plan.feed_observed_at) >= Date.now()-604800000)) ||
          (plan.valid_until && !(Date.parse(plan.valid_until) > Date.now())))
        check.push("Recheck pricing and availability");
      const status = fail.length ? 2 : check.length ? 1 : 0;
      const selected: FloorPlanRecord = {...plan, offers: undefined, quote,
        pricing_min:base, pricing_max:quote ? base : plan.pricing_max};
      return {plan:selected, status, reasons:[...fail,...check], cost,
        key:JSON.stringify([plan.id,quote?.unit,quote?.months,quote?.ready])};
    });
  });
  options.sort((a,b) => a.status-b.status || (a.cost??Infinity)-(b.cost??Infinity) ||
    (Date.parse(b.plan.checked_at||"")-Date.parse(a.plan.checked_at||"")) || a.key.localeCompare(b.key));
  const best = options[0];
  return { best, status:best?.status ?? 1, reasons:best?.reasons ?? ["Pricing is missing — confirm a floor plan"],
    matches:options.filter(o=>o.status===0).map(o=>o.plan) };
}
