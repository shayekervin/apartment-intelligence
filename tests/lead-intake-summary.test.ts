import { expect, it } from "vitest";
import { summarizeLeadIntake } from "@/lib/services/lead-intake";

it("uses short structured facts and omits missing fields without inventing values", () => {
  expect(summarizeLeadIntake({})).toEqual([]);
  expect(summarizeLeadIntake({ preferred_locations: ["Plano"], bedroom_count:"0", bathroom_count:"1.5", move_in_date:"Feb 1" }, {
    budget_max:1900, pet_requirements:"Two cats", parking_requirements:"Covered",
    preferred_cities:["Dallas","dallas"], amenities:["Pool","Gym","Elevator","Package room"],
    commute_destination:"Downtown Dallas", maximum_commute_minutes:25
  })).toEqual([
    { label:"Budget & timing", value:"Up to $1,900/mo · Move-in: Feb 1" },
    { label:"Layout", value:"Studio · 1.5 bath" },
    { label:"Areas", value:"Dallas" },
    { label:"Must-haves", value:"Pets: Two cats · Parking: Covered · Pool, Gym, Elevator +1 more" },
    { label:"Commute", value:"Downtown Dallas · Up to 25 min" },
  ]);
});
it("suppresses dialogue-shaped fields and truncates genuine requirements", () => {
  const text="Must be within walking distance of a grocery store and a transit stop. " + "Please no other lengthy irrelevant sentences. ".repeat(5);
  const out=summarizeLeadIntake({}, { pet_requirements:"Renter: my exact quote\nAI Assistant: reply", additional_requirements:text });
  expect(out).toHaveLength(1);
  expect(out[0].value.length).toBeLessThanOrEqual(100);
  expect(out[0].value.endsWith("…")).toBe(true);
  expect(summarizeLeadIntake({preferred_locations:["Plano"]}, {preferred_cities:[],preferred_neighborhoods:[]})[0].value).toBe("Plano");
});
