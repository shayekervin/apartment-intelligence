"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Sparkles,
  Archive,
  Trash2,
  Send,
  FileSpreadsheet,
  CheckSquare,
  CalendarClock,
  ExternalLink,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Badge,
  Input,
  Label,
  Select,
  Textarea,
  VerificationBadge,
} from "@/components/ui/primitives";
import { formatCurrency, formatDateShort } from "@/lib/utils";
import {
  CLIENT_STATUSES,
  type ClientStatus,
  type VerificationStatus,
} from "@/types/domain";
import type { ClientProfileBundle } from "@/lib/services/crm";

export function ClientDetailView({
  initialBundle,
  properties = [],
}: {
  initialBundle: ClientProfileBundle;
  properties?: Array<{ id: string; property_name: string; city: string }>;
}) {
  const router = useRouter();
  const [bundle, setBundle] = useState(initialBundle);
  const { client } = bundle;

  // Lease Renewal Tracker state
  const [leasedPropId, setLeasedPropId] = useState(
    client.leased_property_id || ""
  );
  const [leaseStartDate, setLeaseStartDate] = useState(
    client.lease_start_date ? String(client.lease_start_date).slice(0, 10) : ""
  );
  const [leaseEndDate, setLeaseEndDate] = useState(
    client.lease_end_date ? String(client.lease_end_date).slice(0, 10) : ""
  );
  const [savingLease, setSavingLease] = useState(false);

  // Status & archive state
  const [status, setStatus] = useState<ClientStatus>(client.status);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Preferences form
  const pref = bundle.preferences;
  const [cities, setCities] = useState((pref?.preferred_cities || []).join(", "));
  const [neighborhoods, setNeighborhoods] = useState(
    (pref?.preferred_neighborhoods || client.preferred_locations || []).join(", ")
  );
  const [commuteDest, setCommuteDest] = useState(pref?.commute_destination || "");
  const [commuteMax, setCommuteMax] = useState(
    pref?.maximum_commute_minutes ? String(pref.maximum_commute_minutes) : ""
  );
  const [budgetMin, setBudgetMin] = useState(
    pref?.budget_min ? String(pref.budget_min) : ""
  );
  const [budgetMax, setBudgetMax] = useState(
    pref?.budget_max || client.budget_max
      ? String(pref?.budget_max ?? client.budget_max)
      : ""
  );
  const [bedrooms, setBedrooms] = useState(
    pref?.bedroom_count !== null && pref?.bedroom_count !== undefined
      ? String(pref.bedroom_count)
      : client.bedroom_count !== null
      ? String(client.bedroom_count)
      : ""
  );
  const [bathrooms, setBathrooms] = useState(
    pref?.bathroom_count !== null && pref?.bathroom_count !== undefined
      ? String(pref.bathroom_count)
      : ""
  );
  const [amenities, setAmenities] = useState((pref?.amenities || []).join(", "));
  const [parking, setParking] = useState(pref?.parking_requirements || "");
  const [pets, setPets] = useState(pref?.pet_requirements || "");
  const [moveIn, setMoveIn] = useState(
    pref?.move_in_date || client.move_in_date || ""
  );
  const [additional, setAdditional] = useState(
    pref?.additional_requirements || ""
  );
  const [prefSaving, setPrefSaving] = useState(false);

  // Interaction logger & AI Follow-Up Assistant
  const [interactionType, setInteractionType] = useState("NOTE");
  const [interactionText, setInteractionText] = useState("");
  const [draftLoading, setDraftLoading] = useState(false);

  // Quick Task
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");

  async function handleStatusChange(nextStatus: ClientStatus) {
    setStatus(nextStatus);
    const res = await fetch(`/api/clients/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      setStatusMsg(`Updated status to ${nextStatus}`);
      setTimeout(() => setStatusMsg(null), 2500);
      router.refresh();
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefSaving(true);
    try {
      const res = await fetch(`/api/clients/${client.id}/preferences`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferred_cities: cities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          preferred_neighborhoods: neighborhoods
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          commute_destination: commuteDest || null,
          maximum_commute_minutes: commuteMax ? Number(commuteMax) : null,
          budget_min: budgetMin ? Number(budgetMin) : null,
          budget_max: budgetMax ? Number(budgetMax) : null,
          bedroom_count: bedrooms !== "" ? Number(bedrooms) : null,
          bathroom_count: bathrooms !== "" ? Number(bathrooms) : null,
          amenities: amenities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          parking_requirements: parking || null,
          pet_requirements: pets || null,
          lifestyle_preferences: null,
          move_in_date: moveIn || null,
          additional_requirements: additional || null,
        }),
      });
      if (res.ok) {
        setStatusMsg("Renter preferences saved.");
        setTimeout(() => setStatusMsg(null), 2500);
        router.refresh();
      }
    } finally {
      setPrefSaving(false);
    }
  }

  async function handleAddInteraction(e: React.FormEvent) {
    e.preventDefault();
    if (!interactionText.trim()) return;
    const res = await fetch("/api/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: client.id,
        interaction_type: interactionType,
        content: interactionText,
      }),
    });
    const data = await res.json();
    if (res.ok && data.interaction) {
      setBundle((prev) => ({
        ...prev,
        interactions: [data.interaction, ...prev.interactions],
      }));
      setInteractionText("");
      router.refresh();
    }
  }

  async function handleDraftFollowUp() {
    setDraftLoading(true);
    try {
      const res = await fetch("/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          channel: interactionType === "EMAIL" ? "email" : "sms",
        }),
      });
      const data = await res.json();
      if (res.ok && data.draft) {
        setInteractionText(data.draft);
      }
    } finally {
      setDraftLoading(false);
    }
  }

  async function handleAddTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: client.id,
        title: taskTitle,
        due_date: taskDue || null,
      }),
    });
    const data = await res.json();
    if (res.ok && data.task) {
      setBundle((prev) => ({
        ...prev,
        tasks: [data.task, ...prev.tasks],
      }));
      setTaskTitle("");
      setTaskDue("");
      router.refresh();
    }
  }

  async function handleSaveLeaseRenewal(e: React.FormEvent) {
    e.preventDefault();
    setSavingLease(true);
    try {
      const res = await fetch(`/api/clients/${client.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: leaseEndDate ? "Leased" : status,
          leased_property_id: leasedPropId || "",
          lease_start_date: leaseStartDate || "",
          lease_end_date: leaseEndDate || "",
        }),
      });
      const data = await res.json();
      if (res.ok && data.client) {
        setBundle((prev) => ({ ...prev, client: data.client }));
        if (leaseEndDate) setStatus("Leased");
        setStatusMsg(
          leaseEndDate
            ? "Lease dates saved & 75-day renewal check-in task scheduled."
            : "Lease details updated."
        );
        setTimeout(() => setStatusMsg(null), 3500);
        router.refresh();
      }
    } finally {
      setSavingLease(false);
    }
  }

  async function handleToggleArchive() {
    const nextArchived = !bundle.client.is_archived;
    const res = await fetch(`/api/clients/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_archived: nextArchived }),
    });
    const data = await res.json();
    if (res.ok && data.client) {
      setBundle((prev) => ({ ...prev, client: data.client }));
      router.refresh();
    }
  }

  async function handlePermanentDelete() {
    if (
      !window.confirm(
        `Permanently delete ${client.full_name} and all linked interactions? This cannot be undone.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/clients/${client.id}`, { method: "DELETE" });
    const data = await res.json();
    if (res.ok) {
      router.push("/dashboard/clients");
      router.refresh();
    } else {
      alert(data.error || "Archive client first before deleting.");
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/dashboard/clients"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Clients
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-slate-900">
              {bundle.client.full_name}
            </h1>
            {bundle.client.is_archived ? (
              <Badge variant="red">Archived</Badge>
            ) : null}
            {statusMsg ? <Badge variant="teal">{statusMsg}</Badge> : null}
          </div>
          <p className="mt-0.5 text-sm text-slate-600">
            {[bundle.client.email, bundle.client.phone]
              .filter(Boolean)
              .join(" · ") || "No email/phone recorded"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            className="w-44"
            value={status}
            onChange={(e) => handleStatusChange(e.target.value as ClientStatus)}
            aria-label="Client pipeline status"
          >
            {CLIENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>

          <Link
            href={`/dashboard/search?clientId=${client.id}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-800 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-900"
          >
            <Sparkles className="h-4 w-4" />
            Run AI Match Search
          </Link>

          <Link
            href={`/dashboard/comparisons?clientId=${client.id}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-teal-800" />
            Build Comparison
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Preferences + Searches/Matches */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Structured Renter Preferences</CardTitle>
              <CardDescription>
                Grounded housing criteria extracted from intake or edited directly by you.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePreferences} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label>Preferred Cities</Label>
                    <Input
                      placeholder="Dallas, Irving, Frisco"
                      value={cities}
                      onChange={(e) => setCities(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Preferred Neighborhoods</Label>
                    <Input
                      placeholder="Uptown, Deep Ellum, Bishop Arts"
                      value={neighborhoods}
                      onChange={(e) => setNeighborhoods(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div>
                    <Label>Min Budget ($)</Label>
                    <Input
                      type="number"
                      placeholder="1200"
                      value={budgetMin}
                      onChange={(e) => setBudgetMin(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Max Budget ($)</Label>
                    <Input
                      type="number"
                      placeholder="1500"
                      value={budgetMax}
                      onChange={(e) => setBudgetMax(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Bedrooms</Label>
                    <Input
                      type="number"
                      step="1"
                      placeholder="1"
                      value={bedrooms}
                      onChange={(e) => setBedrooms(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Bathrooms</Label>
                    <Input
                      type="number"
                      step="0.5"
                      placeholder="1"
                      value={bathrooms}
                      onChange={(e) => setBathrooms(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <Label>Commute Destination</Label>
                    <Input
                      placeholder="Downtown Dallas"
                      value={commuteDest}
                      onChange={(e) => setCommuteDest(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Max Commute (mins)</Label>
                    <Input
                      type="number"
                      placeholder="25"
                      value={commuteMax}
                      onChange={(e) => setCommuteMax(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Move-In Timeframe</Label>
                    <Input
                      placeholder="February 2027"
                      value={moveIn}
                      onChange={(e) => setMoveIn(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <Label>Required Amenities</Label>
                    <Input
                      placeholder="Gym, In-Unit Washer/Dryer"
                      value={amenities}
                      onChange={(e) => setAmenities(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Parking Requirements</Label>
                    <Input
                      placeholder="Covered garage"
                      value={parking}
                      onChange={(e) => setParking(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Pet Requirements</Label>
                    <Input
                      placeholder="1 golden retriever (55 lbs)"
                      value={pets}
                      onChange={(e) => setPets(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <Label>Additional Notes & Requirements</Label>
                  <Textarea
                    rows={2}
                    placeholder="Prefers walkable trail access or quiet courtyard view..."
                    value={additional}
                    onChange={(e) => setAdditional(e.target.value)}
                  />
                </div>

                <div className="flex justify-end">
                  <Button type="submit" disabled={prefSaving}>
                    {prefSaving ? "Saving..." : "Save Preferences"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Saved Searches & Apartment Matches */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Apartment Searches & Matches</CardTitle>
                <CardDescription>
                  Grounded property matches linked to this client
                </CardDescription>
              </div>
              <Link
                href={`/dashboard/search?clientId=${client.id}`}
                className="text-xs font-semibold text-teal-800 hover:underline"
              >
                + New Search
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.searches.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                  No apartment searches run yet for {client.full_name}.{" "}
                  <Link
                    href={`/dashboard/search?clientId=${client.id}`}
                    className="font-semibold text-teal-800 hover:underline"
                  >
                    Launch AI Apartment Search
                  </Link>
                </div>
              ) : (
                <div className="space-y-5">
                  {bundle.searches.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-xl border border-slate-200 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="font-semibold text-sm text-slate-900">
                            {s.search_name}
                          </h4>
                          <p className="text-xs text-slate-500">
                            {formatDateShort(s.created_at)} · {s.matches.length} matched properties
                          </p>
                        </div>
                        <Badge variant="teal">{s.status}</Badge>
                      </div>

                      {s.matches.length > 0 ? (
                        <div className="divide-y divide-slate-100">
                          {s.matches.map((m) => (
                            <div
                              key={m.id}
                              className="py-2.5 first:pt-0 last:pb-0 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link
                                    href={`/dashboard/properties/${m.property_id}`}
                                    className="font-semibold text-sm text-slate-900 hover:text-teal-800 hover:underline"
                                  >
                                    {m.property_name}
                                  </Link>
                                  <span className="text-xs text-slate-500">
                                    {m.neighborhood ? `${m.neighborhood}, ` : ""}
                                    {m.city}
                                  </span>
                                  <VerificationBadge
                                    status={m.verification_status as VerificationStatus}
                                  />
                                </div>
                                <p className="text-xs text-slate-600">
                                  {m.match_explanation}
                                </p>
                                {m.mismatch_reasons?.length > 0 ? (
                                  <p className="text-xs text-amber-800">
                                    Trade-offs: {m.mismatch_reasons.join(" · ")}
                                  </p>
                                ) : null}
                              </div>
                              <Badge variant="slate" className="shrink-0 tabular-nums">
                                Fit Index: {m.match_score}/100
                              </Badge>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Shared Comparison Reports */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Shared Comparison Reports</CardTitle>
                <CardDescription>
                  Curated apartment reports sent to {client.full_name}
                </CardDescription>
              </div>
              <Link
                href={`/dashboard/comparisons?clientId=${client.id}`}
                className="text-xs font-semibold text-teal-800 hover:underline"
              >
                + Create Report
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.comparisons.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No comparison reports generated for this client yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {bundle.comparisons.map((comp) => (
                    <li
                      key={comp.id}
                      className="py-2.5 flex items-center justify-between"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {comp.title}
                        </p>
                        <p className="text-xs text-slate-500">
                          Created {formatDateShort(comp.created_at)}
                        </p>
                      </div>
                      <Link
                        href={`/comparisons/${comp.share_token}`}
                        target="_blank"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                      >
                        Open Report
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Interactions, Tasks, Tours & Safeguards */}
        <div className="space-y-6">
          {/* Log Interaction / AI Follow-up Draft */}
          <Card>
            <CardHeader>
              <CardTitle>Activity & Follow-up Log</CardTitle>
              <CardDescription>
                Record calls, texts, notes, or draft an AI follow-up
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleAddInteraction} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Select
                    value={interactionType}
                    onChange={(e) => setInteractionType(e.target.value)}
                    className="w-36"
                  >
                    <option value="NOTE">Internal Note</option>
                    <option value="SMS">SMS / Text</option>
                    <option value="EMAIL">Email</option>
                    <option value="CALL">Phone Call</option>
                  </Select>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleDraftFollowUp}
                    disabled={draftLoading}
                  >
                    <Wand2 className="h-3.5 w-3.5 text-teal-800" />
                    {draftLoading ? "Drafting..." : "AI Draft Follow-up"}
                  </Button>
                </div>
                <Textarea
                  rows={3}
                  placeholder="Log notes or click 'AI Draft Follow-up' to draft outreach from matched properties..."
                  value={interactionText}
                  onChange={(e) => setInteractionText(e.target.value)}
                />
                <Button type="submit" size="sm" className="w-full">
                  <Send className="h-3.5 w-3.5" />
                  Save Activity Entry
                </Button>
              </form>

              <div className="pt-3 border-t border-slate-100 max-h-72 overflow-y-auto space-y-3">
                {bundle.interactions.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-3">
                    No activity recorded yet.
                  </p>
                ) : (
                  bundle.interactions.map((i) => (
                    <div
                      key={i.id}
                      className="rounded-lg bg-slate-50 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-slate-500">
                        <span className="font-semibold text-teal-900">
                          {i.interaction_type}
                        </span>
                        <span>{formatDateShort(i.interaction_date)}</span>
                      </div>
                      <p className="text-slate-700 whitespace-pre-line">
                        {i.content}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          {/* Tasks */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <CheckSquare className="h-4 w-4 text-teal-800" />
                Follow-up Tasks
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={handleAddTask} className="space-y-2">
                <Input
                  placeholder="e.g., Confirm Uptown tour times"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                />
                <div className="flex gap-2">
                  <Input
                    type="date"
                    value={taskDue}
                    onChange={(e) => setTaskDue(e.target.value)}
                  />
                  <Button type="submit" size="sm">
                    Add
                  </Button>
                </div>
              </form>
              {bundle.tasks.length > 0 ? (
                <ul className="divide-y divide-slate-100 text-xs">
                  {bundle.tasks.map((t) => (
                    <li
                      key={t.id}
                      className="py-2 flex items-center justify-between"
                    >
                      <span
                        className={
                          t.status === "COMPLETED"
                            ? "line-through text-slate-400"
                            : "text-slate-800 font-medium"
                        }
                      >
                        {t.title}
                      </span>
                      <Badge variant="slate">{t.status}</Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>

          {/* Tours */}
          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-teal-800" />
                Property Tours
              </CardTitle>
              <Link
                href="/dashboard/tours"
                className="text-xs font-semibold text-teal-800 hover:underline"
              >
                Schedule
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.tours.length === 0 ? (
                <p className="text-xs text-slate-500">No tours scheduled.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {bundle.tours.map((tr) => (
                    <li key={tr.id} className="py-2 space-y-0.5">
                      <div className="font-semibold text-slate-900">
                        {tr.property_name}
                      </div>
                      <div className="flex items-center justify-between text-slate-500">
                        <span>{formatDateShort(tr.scheduled_at)}</span>
                        <Badge variant="teal">{tr.status}</Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Lease & 75-Day Renewal Tracker */}
          <Card className="border-teal-800/20">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">
                Lease &amp; 75-Day Renewal Tracker
              </CardTitle>
              <CardDescription className="text-xs">
                Saving a lease end date automatically creates a 75-day repeat-client check-in task.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveLeaseRenewal} className="space-y-3">
                {properties.length > 0 ? (
                  <div>
                    <Label>Leased Community</Label>
                    <Select
                      value={leasedPropId}
                      onChange={(e) => setLeasedPropId(e.target.value)}
                    >
                      <option value="">Select leased property...</option>
                      {properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.property_name} ({p.city})
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Lease Start</Label>
                    <Input
                      type="date"
                      value={leaseStartDate}
                      onChange={(e) => setLeaseStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Lease End *</Label>
                    <Input
                      type="date"
                      value={leaseEndDate}
                      onChange={(e) => setLeaseEndDate(e.target.value)}
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  disabled={savingLease}
                >
                  {savingLease
                    ? "Scheduling..."
                    : "Save Lease & Auto-Schedule Renewal"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Archive & Delete Safeguards */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Record Lifecycle Safeguards</CardTitle>
              <CardDescription className="text-xs">
                Clients must be archived before permanent deletion is unlocked.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleToggleArchive}
              >
                <Archive className="h-3.5 w-3.5" />
                {bundle.client.is_archived
                  ? "Restore from Archive"
                  : "Archive Client Record"}
              </Button>
              {bundle.client.is_archived ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handlePermanentDelete}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Permanently Delete Archived Client
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
