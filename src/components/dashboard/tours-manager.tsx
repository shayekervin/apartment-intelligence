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
import { Button } from "@/components/ui/button";
import { CatalogAddDisabled } from "@/components/dashboard/catalog-write-gate";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Badge,
  Checkbox,
  Input,
  Label,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { centralInput, tourInstant, tourLabel } from "@/lib/tour-time";
import type { ClientRecord, TourRecord, TourStatus } from "@/types/domain";

function TourActions({
  tour,
  linked,
  onSave,
}: {
  tour: TourRecord;
  linked?: string;
  onSave: (t: TourRecord) => void;
}) {
  const requested = tour.status === "REQUESTED";
  const [editing, setEditing] = useState(requested);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const original = centralInput(tour.scheduled_at);
  async function update(patch: Partial<TourRecord>) {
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
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update tour.");
    } finally {
      setSaving(false);
    }
  }
  function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    try {
      const scheduled_at = tourInstant(
        values.get("day") + "T" + values.get("time"),
      );
      if (Date.parse(scheduled_at) <= Date.now())
        throw Error("Choose a future appointment.");
      void update({ scheduled_at, status: "CONFIRMED" });
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <fieldset disabled={saving} className="min-w-0 space-y-2 pt-2">
      {editing && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={confirm}>
          <Label className="mb-0">
            Date
            <Input
              type="date"
              name="day"
              required
              defaultValue={original.slice(0, 10)}
            />
          </Label>
          <Label className="mb-0">
            Time (CT)
            <Input
              type="time"
              name="time"
              required
              defaultValue={requested ? "" : original.slice(11)}
            />
          </Label>
          <Button size="sm" type="submit">
            {requested ? "Confirm tour" : "Save time"}
          </Button>
          {!requested && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setError("");
              }}
            >
              Back
            </Button>
          )}
        </form>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        {tour.status === "COMPLETED" && (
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
        )}
        {tour.status === "CONFIRMED" && !editing && (
          <Button
            size="sm"
            onClick={() => void update({ status: "COMPLETED" })}
          >
            Mark completed
          </Button>
        )}
        {!editing && !linked && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            {tour.status === "CANCELLED" ? "Rebook" : "Reschedule"}
          </Button>
        )}
        {tour.status !== "CANCELLED" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void update({
                guest_card_registered: !tour.guest_card_registered,
              })
            }
          >
            {tour.guest_card_registered
              ? "Unmark guest card"
              : "Log guest card"}
          </Button>
        )}
        {(requested || tour.status === "CONFIRMED") && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (
                window.confirm("Cancel this tour for " + tour.client_name + "?")
              )
                void update({ status: "CANCELLED" });
            }}
          >
            Cancel tour
          </Button>
        )}
      </div>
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
  canEdit = false,
}: {
  initialTours: TourRecord[];
  linkedDeals: Record<string, string>;
  clients: ClientRecord[];
  properties: Array<{ id: string; property_name: string; city: string }>;
  canEdit?: boolean;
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
  const [guestCardRegistered, setGuestCardRegistered] = useState(false);
  const [notes, setNotes] = useState("");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!clientId || !propertyId || !scheduledAt) {
      setError("Select a client, property, and date/time.");
      return;
    }
    setSaving(true);
    try {
      const instant = tourInstant(scheduledAt);
      if (Date.parse(instant) <= Date.now())
        throw Error("Choose a future appointment.");
      const res = await fetch("/api/tours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          property_id: propertyId,
          scheduled_at: instant,
          status: "CONFIRMED",
          leasing_contact_name: leasingName || null,
          leasing_contact_phone: leasingPhone || null,
          guest_card_registered: guestCardRegistered,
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
        setGuestCardRegistered(false);
        setNotes("");
        router.refresh();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function copyPassportLink(token: string) {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/tours/${token}`
        : `/tours/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Property Tours" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Schedule a Tour</CardTitle>
            <CardDescription>
              Use Central time for all DFW appointments.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!properties.length ? (
              <div className="space-y-3 text-sm">
                <p>
                  {canEdit === true
                    ? "Add an active community before booking a tour."
                    : "An active community is required before booking a tour."}{" "}
                  Demo properties are excluded.
                </p>
                {canEdit === true ? (
                  <Link
                    className="font-semibold text-brand-blue"
                    href="/dashboard/properties?add=1"
                  >
                    Add community →
                  </Link>
                ) : (
                  <CatalogAddDisabled />
                )}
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
                  <Label htmlFor="tr_date">Date and time (CT) *</Label>
                  <Input
                    id="tr_date"
                    type="datetime-local"
                    required
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="tr_leasing_name">Leasing Contact</Label>
                    <Input
                      id="tr_leasing_name"
                      placeholder="Sarah Jenkins"
                      value={leasingName}
                      onChange={(e) => setLeasingName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="tr_leasing_phone">Leasing Phone</Label>
                    <Input
                      id="tr_leasing_phone"
                      placeholder="(214) 555-0140"
                      value={leasingPhone}
                      onChange={(e) => setLeasingPhone(e.target.value)}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-brand-slate cursor-pointer">
                  <Checkbox
                    checked={guestCardRegistered}
                    onChange={(e) => setGuestCardRegistered(e.target.checked)}
                  />
                  Pre-registered guest card with leasing desk
                </label>
                <div>
                  <Label htmlFor="tr_notes">Notes visible to renter</Label>
                  <Textarea
                    id="tr_notes"
                    rows={2}
                    placeholder="Park in future resident spaces; ask for Sarah..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={saving}>
                  <Plus className="h-4 w-4" />
                  {saving ? "Scheduling..." : "Schedule Tour"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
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
                description="Choose another view or schedule a tour."
              />
            ) : (
              <ul className="divide-y divide-border/70">
                {visible.map((tour) => (
                  <li
                    key={tour.id}
                    id={`tour-${tour.id}`}
                    className="py-4 scroll-mt-20 target:bg-blue-50 target:ring-2 target:ring-brand-blue first:pt-0 last:pb-0 flex flex-col gap-3 "
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/dashboard/properties/${tour.property_id}`}
                          className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline"
                        >
                          {tour.property_name}
                        </Link>
                        <StatusBadge
                          variant={
                            tour.status === "CONFIRMED" ||
                            tour.status === "COMPLETED"
                              ? "emerald"
                              : tour.status === "CANCELLED"
                                ? "red"
                                : "blue"
                          }
                          status={tour.status}
                          label={
                            tour.status === "REQUESTED"
                              ? "Requested"
                              : tour.status === "CONFIRMED"
                                ? "Confirmed"
                                : tour.status === "COMPLETED"
                                  ? "Completed"
                                  : "Cancelled"
                          }
                        />
                        {tour.guest_card_registered ? (
                          <StatusBadge
                            variant="emerald"
                            label="Guest Card Logged"
                            icon={<ShieldCheck className="h-3 w-3" />}
                          />
                        ) : (
                          <StatusBadge
                            variant="amber"
                            label="Guest Card Unconfirmed"
                          />
                        )}
                        {tour.post_tour_rating ? (
                          <Badge variant="blue">
                            <Star aria-hidden="true" className="h-3 w-3 mr-1 fill-current" />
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
                      {tour.notes ? (
                        <p className="text-xs text-muted-foreground">
                          {tour.notes}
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
                      linked={linkedDeals[tour.id]}
                      onSave={(updated) => {
                        setTours((prev) =>
                          prev.map((t) => (t.id === updated.id ? updated : t)),
                        );
                        if (updated.status !== tour.status) setView("All");
                        router.refresh();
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
