"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  Plus,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Star,
} from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Badge,
  Input,
  Label,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { centralInput, tourInstant, tourLabel } from "@/lib/tour-time";
import type {
  ClientRecord,
  PropertyWithIntelligence,
  TourRecord,
} from "@/types/domain";

type Community = Pick<
  PropertyWithIntelligence,
  "id" | "property_name" | "city" | "phone" | "referral_policy"
>;

const policies = {
  PHONE_GUEST_CARD:
    "Phone booking · Call the leasing office and log the guest card before confirming a send referral.",
  ESCORT_ONLY:
    "Escort only · You must accompany the renter for referral credit.",
  NO_REFERRALS: "No locator referrals · Independent visit only. No commission.",
  UNKNOWN: "Referral terms unverified · Independent visit only. No commission.",
};

function preferredDate(day: string) {
  if (day < centralInput(new Date()).slice(0, 10))
    throw Error("Choose today or later in Central time.");
  // Like concierge intake, the date is a preference, not an appointment.
  return tourInstant(day + "T12:00");
}

function TourActions({
  tour,
  community,
  linked,
  onSave,
}: {
  tour: TourRecord;
  community?: Community;
  linked?: string;
  onSave: (t: TourRecord) => void;
}) {
  const requested = tour.status === "REQUESTED";
  const confirmed = tour.status === "CONFIRMED";
  const policy =
    confirmed && tour.referral_method
      ? tour.referral_method === "SEND"
        ? "PHONE_GUEST_CARD"
        : "ESCORT_ONLY"
      : (community?.referral_policy ?? "UNKNOWN");
  const phone = policy === "PHONE_GUEST_CARD";
  const escort = policy === "ESCORT_ONLY";
  const [editing, setEditing] = useState<"request" | "confirm" | "card" | null>(
    null,
  );
  const [decision, setDecision] = useState<"complete" | "cancel" | null>(null);
  const field = (name: string) => tour.id + "-" + name;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const original = centralInput(tour.scheduled_at);
  async function update(patch: Partial<TourRecord>) {
    if (
      patch.status === "COMPLETED" &&
      new Date(tour.scheduled_at).getTime() > Date.now()
    ) {
      setDecision(null);
      setError("This tour has not started. Mark it completed after the visit.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/tours", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: tour.id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data.tour)
        throw Error(data.error || "Could not save this tour.");
      onSave({ ...tour, ...data.tour });
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update tour.");
    } finally {
      setSaving(false);
      setDecision(null);
    }
  }
  function saveDetails(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const day = String(values.get("day") || "");
    try {
      if (editing === "request") {
        void update({ scheduled_at: preferredDate(day), status: "REQUESTED" });
        return;
      }
      const card: Partial<TourRecord> = {};
      if (values.has("guest_card_confirmation_note")) {
        const proof = String(values.get("guest_card_confirmation_note")).trim();
        if (proof.length < 3) throw Error("Enter guest card evidence.");
        card.guest_card_registered = true;
        card.guest_card_confirmation_note = proof;
      }
      if (editing === "card") {
        void update(card);
        return;
      }
      const scheduled_at = tourInstant(day + "T" + values.get("time"));
      if (day < centralInput(new Date()).slice(0, 10))
        throw Error(
          "Confirm an appointment for today or later in Central time.",
        );
      const confirmation_note = String(values.get("confirmation_note")).trim();
      if (confirmation_note.length < 3)
        throw Error("Record who confirmed the appointment and how.");
      void update({
        scheduled_at,
        status: "CONFIRMED",
        confirmation_note,
        referral_method: phone ? "SEND" : escort ? "ESCORT" : null,
        ...card,
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <fieldset
      aria-label={`Manage ${tour.property_name} tour for ${tour.client_name}`}
      disabled={saving}
      className="min-w-0 space-y-3"
    >
      {(requested || confirmed) && (
        <p className="type-supporting">
          {confirmed && phone
            ? "Phone booking · Keep the guest card reference with this tour."
            : policies[policy]}{" "}
          {phone && !tour.leasing_contact_phone && community?.phone}
        </p>
      )}
      {(tour.confirmation_note || tour.guest_card_confirmation_note) && (
        <details className="type-supporting">
          <summary className="cursor-pointer font-medium">
            Private booking evidence
          </summary>
          {tour.confirmation_note && (
            <p>Property confirmation · {tour.confirmation_note}</p>
          )}
          {tour.guest_card_confirmation_note && (
            <p>Guest card · {tour.guest_card_confirmation_note}</p>
          )}
        </details>
      )}
      {editing && (
        <form
          key={editing}
          className="space-y-3 rounded-lg bg-brand-gray-canvas p-3"
          onSubmit={saveDetails}
        >
          {editing !== "card" && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-auto">
                <Label htmlFor={field("day")}>
                  {editing === "confirm" ? "Confirmed date" : "Preferred date"}
                </Label>
                <Input
                  id={field("day")}
                  type="date"
                  name="day"
                  required
                  defaultValue={original.slice(0, 10)}
                />
              </div>
              {editing === "confirm" && (
                <div className="min-w-0 flex-auto">
                  <Label htmlFor={field("time")}>Time (CT)</Label>
                  <Input id={field("time")} type="time" name="time" required />
                </div>
              )}
            </div>
          )}
          {editing === "request" && (
            <p className="type-supporting">
              {confirmed ? "Saving releases the current time. " : ""}
              The new date stays pending until the property confirms.
            </p>
          )}
          {(editing === "card" ||
            (editing === "confirm" &&
              phone &&
              !tour.guest_card_registered)) && (
            <div>
              <Label htmlFor={field("proof")}>
                Guest card evidence (private)
              </Label>
              <Input
                id={field("proof")}
                name="guest_card_confirmation_note"
                placeholder="Leasing contact and registration reference"
                minLength={3}
                maxLength={500}
                required
                defaultValue={tour.guest_card_confirmation_note ?? ""}
              />
              <p className="mt-1 type-supporting">
                Save only after the leasing office registers your guest card.
              </p>
            </div>
          )}
          {editing === "confirm" && (
            <div>
              <Label htmlFor={field("confirmation")}>
                Confirmation note (private)
              </Label>
              <Input
                id={field("confirmation")}
                name="confirmation_note"
                minLength={3}
                maxLength={500}
                required
                placeholder="Who confirmed the time, when and how"
              />
              <p className="mt-1 type-supporting">
                Record only a time agreed by the property. You can log an
                earlier visit from today.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit">
              {editing === "card"
                ? "Save guest card"
                : editing === "confirm"
                  ? "Confirm tour"
                  : "Save new request"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(null);
                setError("");
              }}
            >
              Back
            </Button>
          </div>
        </form>
      )}
      {!editing && (
        <div className="flex flex-wrap gap-2 items-center">
          {tour.status === "COMPLETED" &&
            (linked || (tour.referral_method && tour.confirmation_note) ? (
              <Link
                className="rounded-lg bg-brand-blue px-3 py-2 text-xs font-semibold text-white"
                href={
                  linked
                    ? "/dashboard/commissions#deal-" + linked
                    : "/dashboard/commissions?tour=" + tour.id
                }
              >
                {linked ? "View commission" : "Record signed lease"}
              </Link>
            ) : (
              <span className="type-supporting">
                No eligible referral · No commission
              </span>
            ))}
          {requested && community && (
            <Button size="sm" onClick={() => setEditing("confirm")}>
              Enter confirmation
            </Button>
          )}
          {requested && phone && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing("card")}
            >
              {tour.guest_card_registered
                ? "Edit guest card"
                : "Log guest card"}
            </Button>
          )}
          {confirmed && (
            <Button size="sm" onClick={() => setDecision("complete")}>
              Mark completed
            </Button>
          )}
          {(requested || confirmed) && (
            <>
              {community && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing("request")}
                >
                  Reschedule
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDecision("cancel")}
              >
                Cancel tour
              </Button>
            </>
          )}
        </div>
      )}
      <Dialog
        open={!!decision}
        onClose={() => setDecision(null)}
        title={
          decision === "complete"
            ? "Did this visit take place?"
            : "Cancel this tour?"
        }
        description={
          tour.client_name +
          " · " +
          tour.property_name +
          " · " +
          tourLabel(tour)
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setDecision(null)}>
              Go back
            </Button>
            <Button
              variant={decision === "complete" ? "default" : "destructive"}
              onClick={() =>
                void update({
                  status: decision === "complete" ? "COMPLETED" : "CANCELLED",
                })
              }
            >
              {decision === "complete"
                ? "Confirm visit"
                : "Confirm cancellation"}
            </Button>
          </>
        }
      >
        <p className="type-body">
          {decision === "complete"
            ? tour.referral_method === "ESCORT"
              ? "Confirm only if you personally accompanied the renter on this visit."
              : "Confirm only if the renter attended this visit."
            : "This records the cancellation here. Let the property and renter know separately."}
        </p>
      </Dialog>
      {saving && (
        <p role="status" className="type-supporting">
          Saving…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function ToursManager({
  initialTours,
  linkedDeals,
  clients,
  properties,
}: {
  initialTours: TourRecord[];
  linkedDeals: Record<string, string>;
  clients: ClientRecord[];
  properties: Community[];
}) {
  const router = useRouter();
  const [tours, setTours] = useState(initialTours);
  const [view, setView] = useState("All");
  const visible = tours
    .filter((t) => view === "All" || t.status === view)
    .sort(
      (a, b) =>
        Number(["COMPLETED", "CANCELLED"].includes(a.status)) -
          Number(["COMPLETED", "CANCELLED"].includes(b.status)) ||
        Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at),
    );
  const [clientId, setClientId] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [leasingName, setLeasingName] = useState("");
  const [leasingPhone, setLeasingPhone] = useState("");
  const selected = properties.find((p) => p.id === propertyId);
  const [notes, setNotes] = useState("");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  function showSaved(tour: TourRecord) {
    setNotice(
      `${tour.property_name} · ${tour.status === "CANCELLED" ? "" : tour.status.toLowerCase() + " · "}${tourLabel(tour)}`,
    );
    requestAnimationFrame(() =>
      document.getElementById("tour-" + tour.id)?.focus(),
    );
    router.refresh();
  }

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!clientId || !propertyId || !scheduledAt) {
      setError("Select a client, community and preferred date.");
      return;
    }
    setSaving(true);
    try {
      const instant = preferredDate(scheduledAt);
      const res = await fetch("/api/tours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          property_id: propertyId,
          scheduled_at: instant,
          status: "REQUESTED",
          leasing_contact_name: leasingName || null,
          leasing_contact_phone: leasingPhone || null,
          notes: notes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to schedule tour.");
      } else if (data.tour) {
        const c = clients.find((x) => x.id === clientId);
        const p = properties.find((x) => x.id === propertyId);
        setTours((prev) => [
          {
            ...data.tour,
            client_name: c?.full_name,
            property_name: p?.property_name,
          },
          ...prev,
        ]);
        setView("All");
        setScheduledAt("");
        setLeasingName("");
        setLeasingPhone("");
        setPropertyId("");
        setNotes("");
        showSaved({ ...data.tour, property_name: p?.property_name });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function copyPassportLink(token: string) {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/tours/${token}`
        : `/tours/${token}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setNotice(
        "Copy unavailable. Open Preview Passport and copy the link from the address bar.",
      );
      return;
    }
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Property Tours"
        description="All times are Central. Record bookings here after contacting the property separately."
        actions={
          <a
            href="#new-request"
            className="type-nav text-brand-blue-hover lg:hidden"
          >
            New request ↓
          </a>
        }
      />
      {notice && <StatusBanner>{notice}</StatusBanner>}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
        <Card
          id="new-request"
          className="order-last min-w-0 scroll-mt-20 lg:order-first"
        >
          <CardHeader>
            <CardTitle>New tour request</CardTitle>
            <CardDescription>
              A preferred date stays pending until you record confirmation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!properties.length ? (
              <div className="space-y-3 text-sm">
                <p>
                  Add an active community before booking a tour. Demo properties
                  are excluded.
                </p>
                <Link
                  className="font-semibold text-brand-blue"
                  href="/dashboard/properties?add=1"
                >
                  Add community →
                </Link>
              </div>
            ) : clients.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Add a client in{" "}
                <Link
                  href="/dashboard/clients"
                  className="font-semibold text-brand-blue-hover underline"
                >
                  Clients
                </Link>{" "}
                before scheduling a property tour.
              </p>
            ) : (
              <form onSubmit={handleSchedule} className="space-y-4">
                {error ? (
                  <StatusBanner variant="error">{error}</StatusBanner>
                ) : null}
                <div>
                  <Label htmlFor="tr_client">Client *</Label>
                  <Select
                    id="tr_client"
                    required
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  >
                    <option value="">Choose client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="tr_prop">Apartment Community *</Label>
                  <Select
                    id="tr_prop"
                    required
                    value={propertyId}
                    onChange={(e) => setPropertyId(e.target.value)}
                  >
                    <option value="">Choose community</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.property_name} ({p.city})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  {selected && (
                    <p className="mb-3 type-supporting">
                      {policies[selected.referral_policy ?? "UNKNOWN"]}
                    </p>
                  )}
                  <Label htmlFor="tr_date">Preferred date (CT) *</Label>
                  <Input
                    id="tr_date"
                    type="date"
                    required
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                  />
                </div>
                <details className="space-y-3">
                  <summary className="type-supporting cursor-pointer">
                    Leasing contact and renter directions
                  </summary>
                  <div>
                    <Label htmlFor="tr_leasing_name">
                      Leasing contact (private)
                    </Label>
                    <Input
                      id="tr_leasing_name"
                      maxLength={120}
                      placeholder="Sarah Jenkins"
                      value={leasingName}
                      onChange={(e) => setLeasingName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="tr_leasing_phone">
                      Leasing phone (private)
                    </Label>
                    <Input
                      id="tr_leasing_phone"
                      maxLength={40}
                      placeholder="(214) 555-0140"
                      value={leasingPhone}
                      onChange={(e) => setLeasingPhone(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="tr_notes">Notes visible to renter</Label>
                    <Textarea
                      id="tr_notes"
                      maxLength={2000}
                      rows={2}
                      placeholder="Parking and check-in directions"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>
                </details>
                <Button type="submit" className="w-full" disabled={saving}>
                  <Plus className="h-4 w-4" />
                  {saving ? "Saving…" : "Save tour request"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Tours ({visible.length})</CardTitle>
            <Select
              aria-label="Filter tours"
              className="sm:w-48"
              value={view}
              onChange={(e) => setView(e.target.value)}
            >
              {["All", "REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED"].map(
                (k) => (
                  <option key={k} value={k}>
                    {k === "All"
                      ? "All tours"
                      : k[0] + k.slice(1).toLowerCase()}
                  </option>
                ),
              )}
            </Select>
          </CardHeader>
          <CardContent>
            {visible.length === 0 ? (
              <EmptyState
                icon={<CalendarClock className="h-5 w-5" />}
                title="No tours in this view"
                description="Choose another view or save a new request."
              />
            ) : (
              <ul className="divide-y divide-border/70">
                {visible.map((tour) => (
                  <li
                    key={tour.id}
                    tabIndex={-1}
                    id={`tour-${tour.id}`}
                    className="py-4 [overflow-wrap:anywhere] scroll-mt-20 target:bg-blue-50 target:ring-2 target:ring-brand-blue first:pt-0 last:pb-0 flex flex-col gap-3 "
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/dashboard/properties/${tour.property_id}`}
                          className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline"
                        >
                          {tour.property_name}
                        </Link>
                        <Badge
                          variant={
                            tour.status === "REQUESTED"
                              ? "amber"
                              : tour.status === "CANCELLED"
                                ? "slate"
                                : "blue"
                          }
                        >
                          {tour.status}
                        </Badge>
                        {tour.referral_method && (
                          <Badge>{tour.referral_method}</Badge>
                        )}
                        {tour.guest_card_registered ? (
                          <Badge variant="emerald">
                            <ShieldCheck className="h-3 w-3 mr-1" />
                            Guest Card Logged
                          </Badge>
                        ) : null}
                        {tour.post_tour_rating ? (
                          <Badge variant="blue">
                            <Star className="h-3 w-3 mr-1 fill-current" />
                            {tour.post_tour_rating}/5
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-xs text-brand-slate">
                        Client:{" "}
                        <Link
                          href={`/dashboard/clients/${tour.client_id}`}
                          className="font-medium text-brand-blue-hover hover:underline"
                        >
                          {tour.client_name}
                        </Link>{" "}
                        · {tourLabel(tour)}
                        {tour.leasing_contact_name
                          ? ` · Leasing: ${tour.leasing_contact_name}`
                          : ""}
                      </p>
                      {tour.leasing_contact_phone && (
                        <p className="type-supporting">
                          Leasing phone · {tour.leasing_contact_phone}
                        </p>
                      )}
                      {tour.notes ? (
                        <p className="text-xs text-muted-foreground">
                          Renter notes · {tour.notes}
                        </p>
                      ) : null}
                      {tour.post_tour_feedback ? (
                        <p className="text-xs text-brand-charcoal bg-brand-blue-subtle border border-brand-blue-border rounded-md px-2.5 py-1">
                          Renter feedback: &ldquo;{tour.post_tour_feedback}
                          &rdquo;
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        {tour.passport_token &&
                        (tour.status === "CONFIRMED" ||
                          tour.status === "COMPLETED") ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                copyPassportLink(tour.passport_token!)
                              }
                            >
                              {copiedToken === tour.passport_token ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-700" />
                                  Copied Passport Link
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy Tour Passport
                                </>
                              )}
                            </Button>
                            <Link
                              href={`/tours/${tour.passport_token}`}
                              target="_blank"
                              className="inline-flex items-center gap-1 text-xs font-medium text-brand-blue-hover hover:underline"
                            >
                              Preview Passport
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <TourActions
                      key={tour.id + tour.status + tour.scheduled_at}
                      tour={tour}
                      community={properties.find(
                        (p) => p.id === tour.property_id,
                      )}
                      linked={linkedDeals[tour.id]}
                      onSave={(updated) => {
                        setTours((prev) =>
                          prev.map((t) => (t.id === updated.id ? updated : t)),
                        );
                        if (updated.status !== tour.status) setView("All");
                        showSaved(updated);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
