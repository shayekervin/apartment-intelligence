import {expect,it} from "vitest";
import {evaluateDeterministicMatches} from "@/lib/services/matching";
import {renterChoice} from "@/lib/services/renter-choices";
import type {FloorPlanRecord,PropertyWithIntelligence,ExtractedSearchCriteria} from "@/types/domain";

function plan(id:string,rent:number|null,baths=2) {
  return {id, floor_plan_name:id, bedrooms:2, bathrooms:baths, pricing_min:rent,
    availability_status:"AVAILABLE"} as FloorPlanRecord;
}
function fit(plans:FloorPlanRecord[], overrides:Partial<ExtractedSearchCriteria>={}) {
  return evaluateDeterministicMatches({preferred_cities:[],preferred_neighborhoods:[],amenities:[],
    bedroom_count:2,bathroom_count:2,budget_max:1800,...overrides} as ExtractedSearchCriteria,
    [{id:"p",property_name:"Test",city:"Dallas",amenities:[],sources:[],floor_plans:plans,
      min_rent:1200,effective_verification_status:"VERIFIED",locator_notes:{guest_card_rules:"PRIVATE",send_commission_pct:87}} as unknown as PropertyWithIntelligence])[0];
}
it("cannot borrow the cheaper one-bath rent",()=>{
  expect(fit([plan("A",1600,1),plan("B",1950)]).hard_requirement_passed).toBe(false);
});
it("does not substitute a studio price",()=>{
  const m=fit([plan("B",null),{...plan("S",1200),bedrooms:0}]);
  expect(m.hard_requirement_passed).toBe(false);
  expect(m.match_explanation).not.toContain("1,200");
});
it("keeps qualifying plans only regardless of order and respects a new cap",()=>{
  const a=plan("A",1600,1), b=plan("B",1950);
  for(const plans of [[a,b],[b,a]]) {
    const result=fit(plans,{budget_max:1950});
    expect(result.matching_floor_plans.map(p=>p.id)).toEqual(["B"]);
    expect(JSON.stringify(renterChoice(result))).not.toMatch(/PRIVATE|commission/);
  }
});
const offer = {unit:"101", months:12, rent:1750, fees:50, ready:"2027-01-15"};
const total = {budget_basis:"TOTAL",move_in_date:"2027-01-15"} as const;
const b = {...plan("B",1750),offers:[offer]};
it("never combines readiness and price across units",()=>{
  expect(fit([{...b,offers:[{...offer,ready:"2027-02-01"},{...offer,unit:"102",rent:1900}]}],total).fit_status).toBe("Doesn’t fit");
});
it("checks the requested cost basis",()=>{
  const plus = {...b,offers:[{...offer,fees:75}]};
  expect(fit([plus],total).hard_requirement_passed).toBe(false);
  expect(fit([plus],{...total,budget_basis:"BASE"}).hard_requirement_passed).toBe(true);
});
it("keeps zero distinct from incomplete fees",()=>{
  expect(fit([{...b,offers:[{...offer,fees:null}]}],total).fit_status).toBe("Needs confirmation");
  expect(fit([{...b,offers:[{...offer,fees:0}]}],total).fit_status).toBe("Matches");
});
it("allows exact budget and date boundaries",()=>{
  expect(fit([b],total).fit_status).toBe("Matches");
  expect(fit([{...b,offers:[{...offer,unit:null}]}],total).fit_status).toBe("Needs confirmation");
});
it("does not quote expired offers",()=>{
  const result=fit([{...b,valid_until:"2020-01-01"}],total);
  expect(result.fit_status).toBe("Needs confirmation");
  expect(result.matching_floor_plans).toEqual([]);
});
it("understands an explicit fee-inclusive ceiling and a calendar date",async()=>{
  const {extractRenterPreferences}=await import("@/lib/services/ai-locator");
  const {preferences}=await extractRenterPreferences("Dallas under $1800 including monthly fees by January 15, 2027");
  expect(preferences).toMatchObject({budget_basis:"TOTAL",budget_max:1800,move_in_date:"2027-01-15"});
});
