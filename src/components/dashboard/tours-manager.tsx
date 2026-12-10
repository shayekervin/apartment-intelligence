"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/primitives";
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
  const [notes, setNotes] = useState("");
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Property Tours
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Coordinate apartment tours, confirm renter tour requests, and record guest-card registration notes.
        </p>
      </div>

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
              <p className="text-xs text-slate-600">
                Add a client in{" "}
                <Link href="/dashboard/clients" className="font-semibold text-teal-800 underline">
                  Clients
                </Link>{" "}
                before scheduling a property tour.
              </p>
            ) : (
              <form onSubmit={handleSchedule} className="space-y-4">
                {error ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {error}
                  </div>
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
                  <Label htmlFor="tr_date">Date & Time *</Label>
                  <Input
                    id="tr_date"
                    type="datetime-local"
                    required
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="tr_notes">Guest Card / Showing Notes</Label>
                  <Textarea
                    id="tr_notes"
                    rows={2}
                    placeholder="Guest card emailed to leasing agent Sarah..."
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
            <CardTitle>Scheduled & Requested Tours ({tours.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {tours.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                <CalendarClock className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                No tours scheduled yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tours.map((tour) => (
                  <li
                    key={tour.id}
                    className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <Link
                        href={`/dashboard/properties/${tour.property_id}`}
                        className="text-sm font-semibold text-slate-900 hover:text-teal-800 hover:underline"
                      >
                        {tour.property_name}
                      </Link>
                      <p className="text-xs text-slate-600">
                        Client:{" "}
                        <Link
                          href={`/dashboard/clients/${tour.client_id}`}
                          className="font-medium text-teal-800 hover:underline"
                        >
                          {tour.client_name}
                        </Link>{" "}
                        · {formatDateShort(tour.scheduled_at)}
                      </p>
                      {tour.notes ? (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {tour.notes}
                        </p>
                      ) : null}
                    </div>
                    <Select
                      className="w-36 h-9 text-xs"
                      value={tour.status}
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
