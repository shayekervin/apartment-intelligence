import { it, expect } from "vitest";
import {
  centralInput,
  tourInstant,
  tourLabel,
  payoutDue,
  isOverdue,
} from "@/lib/tour-time";

it("keeps Dallas appointments across time zones and rejects invalid or ambiguous wall times", () => {
  expect(tourInstant("2027-01-12T13:20")).toBe("2027-01-12T19:20:00.000Z");
  expect(tourInstant("2027-07-12T13:20")).toBe("2027-07-12T18:20:00.000Z");
  expect(centralInput("2027-07-12T03:00:00Z")).toBe("2027-07-11T22:00");
  for (const date of [
    "2027-03-14T02:30",
    "2027-11-07T01:30",
    "2027-02-30T15:00",
  ])
    expect(() => tourInstant(date)).toThrow();
  expect(
    tourLabel({ status: "REQUESTED", scheduled_at: "2027-01-12T18:00:00Z" }),
  ).not.toContain("12:00");
});

it("ages sent invoices only after the Central due day, with an invoice-date fallback", () => {
  const invoice = {
    status: "INVOICE_SENT",
    invoice_sent_at: "2027-03-01T01:00:00Z",
    expected_payout_days: 14,
  };
  expect(payoutDue(invoice)).toBe("2027-03-14");
  expect(isOverdue(invoice, new Date("2027-03-15T04:59:00Z"))).toBe(false);
  expect(isOverdue(invoice, new Date("2027-03-15T05:00:00Z"))).toBe(true);
  expect(payoutDue({ ...invoice, move_in_date: "2027-03-10" })).toBe(
    "2027-03-24",
  );
  for (const status of ["PAID", "DISPUTED", "PENDING_MOVE_IN"])
    expect(isOverdue({ ...invoice, status }, new Date("2028-01-01"))).toBe(
      false,
    );
});
