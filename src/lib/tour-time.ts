const zone = "America/Chicago";
const central = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function centralInput(value: string | Date) {
  return central.format(new Date(value)).replace(" ", "T");
}

// A DFW wall clock can map to zero or two instants on a DST transition.
// Require the locator to pick an unambiguous time.
export function tourInstant(input: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input))
    throw Error("Choose a date and time in Central time.");
  const options = ["-05:00", "-06:00"]
    .map((offset) => new Date(input + offset))
    .filter((d) => Number.isFinite(d.getTime()) && centralInput(d) === input);
  if (options.length !== 1)
    throw Error(
      "Choose another time. This Central time is invalid or occurs twice.",
    );
  return options[0].toISOString();
}

export function tourLabel(tour: { scheduled_at: string; status: string }) {
  const when = new Date(tour.scheduled_at);
  const date = when.toLocaleDateString("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (tour.status === "REQUESTED")
    return "Preferred " + date + " · Time pending";
  if (tour.status === "CANCELLED") return "Cancelled · " + date;
  return (
    date +
    " · " +
    when.toLocaleTimeString("en-US", {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
    }) +
    " CT"
  );
}

export type Payout = {
  move_in_date?: string | null;
  status: string;
  invoice_sent_at: string | null;
  expected_payout_days: number;
};
export function payoutDue(c: Payout) {
  if (!c.invoice_sent_at && !c.move_in_date) return null;
  const date = new Date(
    (c.move_in_date || centralInput(c.invoice_sent_at!).slice(0, 10)) +
      "T00:00:00Z",
  );
  date.setUTCDate(date.getUTCDate() + Number(c.expected_payout_days));
  return date.toISOString().slice(0, 10);
}
export function isOverdue(c: Payout, now = new Date()) {
  if (c.status === "OVERDUE") return true;
  const due = payoutDue(c);
  return (
    c.status === "INVOICE_SENT" && !!due && due < centralInput(now).slice(0, 10)
  );
}
