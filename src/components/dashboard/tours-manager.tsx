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
  Textarea,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { formatDateShort } from "@/lib/utils";
import type { ClientRecord, TourRecord, TourStatus } from "@/types/domain";

const TOUR_STATUSES: TourStatus[] = [
  "REQUESTED",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
];

export function ToursManager({
  initialTours,
  clients,
  properties,
}: {
  initialTours: TourRecord[];
  clients: ClientRecord[];
  properties: Array<{ id: string; property_name: string; city: string }>;
}) {
  const router = useRouter();
  const [tours, setTours] = useState(initialTours);
  const [clientId, setClientId] = useState(clients[0]?.id || "");
  const [propertyId, setPropertyId] = useState(properties[0]?.id || "");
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
      const res = await fetch("/api/tours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          property_id: propertyId,
          scheduled_at: scheduledAt,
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
        setScheduledAt("");
        setLeasingName("");
        setLeasingPhone("");
        setGuestCardRegistered(false);
        setNotes("");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(id: string, status: TourStatus) {
    setTours((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    await fetch("/api/tours", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    router.refresh();
  }

  async function handleToggleGuestCard(id: string, nextVal: boolean) {
    setTours((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, guest_card_registered: nextVal } : t
      )
    );
    await fetch("/api/tours", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, guest_card_registered: nextVal }),
    });
    router.refresh();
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
      <PageHeader
        title="Property Tours"
        description="Coordinate apartment tours, confirm renter tour requests, and record guest-card registration notes."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Schedule a Tour</CardTitle>
            <CardDescription>
              Automatically advances client status to Tour Scheduled
            </CardDescription>
          </CardHeader>
          <CardContent>
            {clients.length === 0 ? (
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
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.property_name} ({p.city})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="tr_date">Date &amp; Time *</Label>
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
                  <Label htmlFor="tr_notes">Showing / Passport Notes</Label>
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
            <CardTitle>
              Scheduled &amp; Requested Tours ({tours.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {tours.length === 0 ? (
              <EmptyState
                icon={<CalendarClock className="h-5 w-5" />}
                title="No tours scheduled yet"
                description="Schedule an upcoming property tour on the left to generate a shareable Mobile Tour Passport."
              />
            ) : (
              <ul className="divide-y divide-border/70">
                {tours.map((tour) => (
                  <li
                    key={tour.id}
                    className="py-4 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/dashboard/properties/${tour.property_id}`}
                          className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline"
                        >
                          {tour.property_name}
                        </Link>
                        {tour.guest_card_registered ? (
                          <Badge variant="emerald">
                            <ShieldCheck className="h-3 w-3 mr-1" />
                            Guest Card Logged
                          </Badge>
                        ) : (
                          <Badge variant="amber">Guest Card Unconfirmed</Badge>
                        )}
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
                        · {formatDateShort(tour.scheduled_at)}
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
                          Renter feedback: &ldquo;{tour.post_tour_feedback}&rdquo;
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        {tour.passport_token ? (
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
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleGuestCard(
                              tour.id,
                              !tour.guest_card_registered
                            )
                          }
                          className="text-xs font-medium text-brand-slate hover:text-brand-charcoal underline"
                        >
                          {tour.guest_card_registered
                            ? "Unmark Guest Card"
                            : "Mark Guest Card Registered"}
                        </button>
                      </div>
                    </div>
                    <Select
                      className="w-full sm:w-36 h-9 text-xs shrink-0"
                      value={tour.status}
                      aria-label={`Tour status for ${
                        tour.property_name || "property"
                      }`}
                      onChange={(e) =>
                        handleStatusChange(tour.id, e.target.value as TourStatus)
                      }
                    >
                      {TOUR_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </Select>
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
