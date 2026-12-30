"use client";

import {tourLabel} from "@/lib/tour-time";
import { MatchRationaleSection } from "@/components/ui/match-rationale";
import { DraftHardeningPanel } from "@/components/ui/draft-hardening-panel";
import {
  MatchRankAndChips,
  ScoreDebugBreakdown,
} from "@/components/ui/match-rank-chips";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Archive,
  Trash2,
  Send,
  FileSpreadsheet,
  CheckSquare,
  CalendarClock,
  ExternalLink,
  Wand2,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import {
  Badge,
  Input,
  Label,
  Select,
  StatusBadge,
  Textarea,
  VerificationBadge,
  getNeighborhoodInputClassName,
} from "@/components/ui/primitives";
import { PageHeader, StatusBanner } from "@/components/ui/workspace-primitives";
import {
  MOVE_IN_MONTH_NAMES,
  defaultMoveInYearForMonth,
  formatMoveInMonthYear,
  getChicagoYearMonth,
  getMoveInYearOptions,
  inferMoveInWindow,
} from "@/lib/config/move-in";
import { formatDateShort } from "@/lib/utils";
import {
  CLIENT_STATUSES,
  type ClientStatus,
  type DraftFieldCitation,
  type FollowUpClientContext,
  type FollowUpMatchRecord,
  type VerificationStatus,
} from "@/types/domain";
import type { ClientProfileBundle } from "@/lib/services/crm";

export function ClientDetailView({
  initialBundle,
  properties = [],
  debugScore = false,
}: {
  initialBundle: ClientProfileBundle;
  properties?: Array<{ id: string; property_name: string; city: string }>;
  debugScore?: boolean;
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

  // Status & feedback state
  const [status, setStatus] = useState<ClientStatus>(client.status);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Permanent delete dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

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
  const [moveInMonth, setMoveInMonth] = useState<number | null>(() => {
    if (pref?.move_in_month != null) return pref.move_in_month;
    return inferMoveInWindow(pref?.move_in_date || client.move_in_date || "").month;
  });
  const [moveInYear, setMoveInYear] = useState<number | null>(() => {
    if (pref?.move_in_year != null) return pref.move_in_year;
    const inferred = inferMoveInWindow(
      pref?.move_in_date || client.move_in_date || ""
    );
    return inferred.month !== null
      ? inferred.year ?? defaultMoveInYearForMonth(inferred.month)
      : null;
  });
  const [additional, setAdditional] = useState(
    pref?.additional_requirements || ""
  );
  const [showAdvancedPrefs, setShowAdvancedPrefs] = useState(
    Boolean(
      pref?.budget_min ||
        pref?.bathroom_count ||
        pref?.commute_destination ||
        pref?.maximum_commute_minutes ||
        pref?.additional_requirements
    )
  );
  const [prefSaving, setPrefSaving] = useState(false);

  // Interaction logger & AI Follow-Up Assistant
  const [interactionType, setInteractionType] = useState("NOTE");
  const [interactionText, setInteractionText] = useState("");
  const [draftRecords, setDraftRecords] = useState<FollowUpMatchRecord[]>([]);
  const [draftClientContext, setDraftClientContext] =
    useState<FollowUpClientContext | null>(null);
  const [draftCitations, setDraftCitations] = useState<DraftFieldCitation[]>([]);
  const [draftLoading, setDraftLoading] = useState(false);
  const [savingInteraction, setSavingInteraction] = useState(false);

  // Quick Task
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");

  // Layer 3 Contextual AI Guidance (derived strictly from live client state)
  const contextualGuidance = useMemo(() => {
    const missingFields: string[] = [];
    if (!budgetMax) missingFields.push("max budget");
    if (bedrooms === "") missingFields.push("bedroom count");
    if (!cities && !neighborhoods) missingFields.push("target DFW area");
    if (!moveIn) missingFields.push("move-in date");
    if (!pets) missingFields.push("pet policy");

    if (bundle.searches.length === 0) {
      return {
        headline: "Ready for grounded property matching",
        detail:
          missingFields.length > 0
            ? `Missing ${missingFields.slice(0, 3).join(", ")} — confirm with ${
                client.full_name.split(" ")[0]
              } or run an AI Match Search with current criteria.`
            : "Core criteria are populated. Run an AI Match Search to score DFW communities and verify concessions.",
        ctaLabel: "Run AI Match Search",
        ctaHref: `/dashboard/search?clientId=${client.id}`,
      };
    }

    if (bundle.comparisons.length === 0) {
      return {
        headline: `${bundle.searches[0].matches.length} matched properties available for shortlist`,
        detail:
          "Package the verified top matches into an interactive Comparison Report so the client can react with Love / Like / Pass.",
        ctaLabel: "Build Comparison Report",
        ctaHref: `/dashboard/comparisons?clientId=${client.id}`,
      };
    }

    return {
      headline: `${bundle.comparisons.length} comparison ${
        bundle.comparisons.length === 1 ? "report" : "reports"
      } active`,
      detail:
        missingFields.length > 0
          ? `Consider confirming ${missingFields.join(", ")} or drafting a grounded follow-up below.`
          : "All core criteria captured. Use AI Draft Follow-up below to send tour times with rate caveats.",
      ctaLabel: "Open Tours",
      ctaHref: "/dashboard/tours",
    };
  }, [
    budgetMax,
    bedrooms,
    cities,
    neighborhoods,
    moveIn,
    pets,
    bundle.searches,
    bundle.comparisons.length,
    client.full_name,
    client.id,
  ]);

  async function handleStatusChange(nextStatus: ClientStatus) {
    setStatus(nextStatus);
    setActionError(null);
    const res = await fetch(`/api/clients/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      setStatusMsg(`Updated status to ${nextStatus}`);
      setTimeout(() => setStatusMsg(null), 2500);
      router.refresh();
    } else {
      setActionError("Unable to update client status.");
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefSaving(true);
    setActionError(null);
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
          budget_basis: pref?.budget_basis ?? "unknown",
          budget_soft: pref?.budget_soft ?? null,
          bedroom_count: bedrooms !== "" ? Number(bedrooms) : null,
          bathroom_count: bathrooms !== "" ? Number(bathrooms) : null,
          amenities: amenities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          parking_requirements: parking || null,
          parking_required: pref?.parking_required ?? null,
          pet_requirements: pets || null,
          pets_required: pref?.pets_required ?? "unknown",
          lifestyle_preferences: pref?.lifestyle_preferences ?? null,
          move_in_date: moveIn || null,
          move_in_month: moveInMonth,
          move_in_year: moveInYear,
          move_in_flexible: pref?.move_in_flexible ?? false,
          additional_requirements: additional || null,
          field_provenance: pref?.field_provenance ?? {},
        }),
      });
      if (res.ok) {
        setStatusMsg("Renter preferences saved.");
        setTimeout(() => setStatusMsg(null), 2500);
        router.refresh();
      } else {
        setActionError("Unable to save renter preferences.");
      }
    } finally {
      setPrefSaving(false);
    }
  }

  async function handleAddInteraction(e: React.FormEvent) {
    e.preventDefault();
    if (!interactionText.trim()) return;
    setSavingInteraction(true);
    setActionError(null);
    try {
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
      } else {
        setActionError(data.error || "Unable to save activity entry.");
      }
    } finally {
      setSavingInteraction(false);
    }
  }

  async function handleDraftFollowUp() {
    setDraftLoading(true);
    setActionError(null);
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
        setDraftRecords(
          Array.isArray(data.allowed_records) ? data.allowed_records : []
        );
        setDraftClientContext(data.client_context || null);
        setDraftCitations(Array.isArray(data.citations) ? data.citations : []);
      } else {
        setActionError(data.error || "Unable to draft AI follow-up.");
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
    setActionError(null);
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
      } else {
        setActionError(data.error || "Unable to update lease renewal dates.");
      }
    } finally {
      setSavingLease(false);
    }
  }

  async function handleToggleArchive() {
    setActionError(null);
    const nextArchived = !bundle.client.is_archived;
    const res = await fetch(`/api/clients/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_archived: nextArchived }),
    });
    const data = await res.json();
    if (res.ok && data.client) {
      setBundle((prev) => ({ ...prev, client: data.client }));
      setStatusMsg(
        nextArchived ? "Client archived." : "Client restored from archive."
      );
      setTimeout(() => setStatusMsg(null), 2500);
      router.refresh();
    } else {
      setActionError(data.error || "Unable to update archive status.");
    }
  }

  async function handlePermanentDelete() {
    setDeleting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/clients/${client.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok) {
        setDeleteDialogOpen(false);
        router.push("/dashboard/clients");
        router.refresh();
      } else {
        setDeleteDialogOpen(false);
        setActionError(data.error || "Archive client first before deleting.");
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        backHref="/dashboard/clients"
        backLabel="Back to Clients"
        title={bundle.client.full_name}
        badges={
          <>
            {bundle.client.is_archived ? (
              <Badge variant="red">Archived</Badge>
            ) : null}
            {statusMsg ? <Badge variant="blue">{statusMsg}</Badge> : null}
          </>
        }
        description={
          [bundle.client.email, bundle.client.phone]
            .filter(Boolean)
            .join(" · ") || "No email/phone recorded"
        }
        actions={
          <>
            <Select
              id="cd_pipeline_status"
              className="w-full sm:w-44"
              value={status}
              onChange={(e) =>
                handleStatusChange(e.target.value as ClientStatus)
              }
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
              className={buttonVariants({ variant: "default" })}
            >
              <Sparkles className="h-4 w-4" />
              Run AI Match Search
            </Link>

            <Link
              href={`/dashboard/comparisons?clientId=${client.id}`}
              className={buttonVariants({ variant: "outline" })}
            >
              <FileSpreadsheet className="h-4 w-4 text-brand-blue" />
              Build Comparison
            </Link>
          </>
        }
      />

      {actionError ? (
        <StatusBanner variant="error">{actionError}</StatusBanner>
      ) : null}

      {/* Layer 3: Contextual AI Recommendation Strip */}
      <div className="rounded-xl border border-brand-blue-border bg-brand-blue-subtle/70 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-blue text-white">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-brand-charcoal">
              {contextualGuidance.headline}
            </p>
            <p className="text-xs text-brand-slate mt-0.5">
              {contextualGuidance.detail}
            </p>
          </div>
        </div>
        <Link
          href={contextualGuidance.ctaHref}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          {contextualGuidance.ctaLabel}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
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
                    <Label htmlFor="cd_cities">Preferred Cities</Label>
                    <Input
                      id="cd_cities"
                      placeholder="Dallas, Irving, Frisco"
                      value={cities}
                      onChange={(e) => setCities(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_neighborhoods">
                      Preferred Neighborhoods
                    </Label>
                    <Input
                      id="cd_neighborhoods"
                      placeholder="Uptown, Deep Ellum, Bishop Arts"
                      data-field-state={
                        neighborhoods.trim().length > 0 ? "value" : "placeholder"
                      }
                      className={getNeighborhoodInputClassName(
                        neighborhoods.trim().length > 0
                      )}
                      value={neighborhoods}
                      onChange={(e) => setNeighborhoods(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div>
                    <Label htmlFor="cd_budget_max">Max Budget ($/mo)</Label>
                    <Input
                      id="cd_budget_max"
                      type="number"
                      placeholder="1500"
                      value={budgetMax}
                      onChange={(e) => setBudgetMax(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_bedrooms">Bedrooms</Label>
                    <Input
                      id="cd_bedrooms"
                      type="number"
                      step="1"
                      placeholder="1"
                      value={bedrooms}
                      onChange={(e) => setBedrooms(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_movein_month">Move-In Month</Label>
                    <Select
                      id="cd_movein_month"
                      value={moveInMonth !== null ? String(moveInMonth) : ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (!raw) {
                          setMoveInMonth(null);
                          setMoveInYear(null);
                          setMoveIn("");
                          return;
                        }
                        const nextMonth = Number(raw);
                        const current = getChicagoYearMonth();
                        const nextYear =
                          moveInYear !== null &&
                          (moveInYear > current.year ||
                            (moveInYear === current.year &&
                              nextMonth >= current.month))
                            ? moveInYear
                            : defaultMoveInYearForMonth(nextMonth);
                        setMoveInMonth(nextMonth);
                        setMoveInYear(nextYear);
                        setMoveIn(formatMoveInMonthYear(nextMonth, nextYear));
                      }}
                    >
                      <option value="">Select month</option>
                      {MOVE_IN_MONTH_NAMES.map((name, idx) => (
                        <option key={name} value={String(idx + 1)}>
                          {name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="cd_movein_year">
                      Move-In Year{moveInMonth !== null ? " *" : ""}
                    </Label>
                    <Select
                      id="cd_movein_year"
                      value={moveInYear !== null ? String(moveInYear) : ""}
                      required={moveInMonth !== null}
                      aria-required={moveInMonth !== null}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const nextYear = raw ? Number(raw) : null;
                        setMoveInYear(nextYear);
                        setMoveIn(
                          moveInMonth !== null && nextYear !== null
                            ? formatMoveInMonthYear(moveInMonth, nextYear)
                            : ""
                        );
                      }}
                    >
                      <option value="">Select year</option>
                      {getMoveInYearOptions(undefined, moveInYear).map((yr) => (
                        <option key={yr} value={String(yr)}>
                          {yr}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="cd_amenities">Required Amenities</Label>
                    <Input
                      id="cd_amenities"
                      placeholder="Gym, In-Unit Washer/Dryer"
                      value={amenities}
                      onChange={(e) => setAmenities(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_parking">Parking Requirements</Label>
                    <Input
                      id="cd_parking"
                      placeholder="Covered garage"
                      value={parking}
                      onChange={(e) => setParking(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_pets">Pet Requirements</Label>
                    <Input
                      id="cd_pets"
                      placeholder="1 golden retriever (55 lbs)"
                      value={pets}
                      onChange={(e) => setPets(e.target.value)}
                    />
                  </div>
                </div>

                {/* Progressive Disclosure for Secondary Preferences */}
                <div className="border-t border-border pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedPrefs((v) => !v)}
                    aria-expanded={showAdvancedPrefs}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-blue-hover hover:underline"
                  >
                    {showAdvancedPrefs ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" />
                        Hide advanced criteria (min budget, baths, commute, notes)
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" />
                        Show advanced criteria (min budget, baths, commute, notes)
                      </>
                    )}
                  </button>

                  {showAdvancedPrefs ? (
                    <div className="mt-4 space-y-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                        <div>
                          <Label htmlFor="cd_budget_min">Min Budget ($)</Label>
                          <Input
                            id="cd_budget_min"
                            type="number"
                            placeholder="1200"
                            value={budgetMin}
                            onChange={(e) => setBudgetMin(e.target.value)}
                          />
                        </div>
                        <div>
                          <Label htmlFor="cd_bathrooms">Bathrooms</Label>
                          <Input
                            id="cd_bathrooms"
                            type="number"
                            step="0.5"
                            placeholder="1"
                            value={bathrooms}
                            onChange={(e) => setBathrooms(e.target.value)}
                          />
                        </div>
                        <div>
                          <Label htmlFor="cd_commute_dest">
                            Commute Destination
                          </Label>
                          <Input
                            id="cd_commute_dest"
                            placeholder="Downtown Dallas"
                            value={commuteDest}
                            onChange={(e) => setCommuteDest(e.target.value)}
                          />
                        </div>
                        <div>
                          <Label htmlFor="cd_commute_max">
                            Max Commute (mins)
                          </Label>
                          <Input
                            id="cd_commute_max"
                            type="number"
                            placeholder="25"
                            value={commuteMax}
                            onChange={(e) => setCommuteMax(e.target.value)}
                          />
                        </div>
                      </div>

                      <div>
                        <Label htmlFor="cd_additional">
                          Additional Notes &amp; Requirements
                        </Label>
                        <Textarea
                          id="cd_additional"
                          rows={2}
                          placeholder="Prefers walkable trail access or quiet courtyard view..."
                          value={additional}
                          onChange={(e) => setAdditional(e.target.value)}
                        />
                      </div>
                    </div>
                  ) : null}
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
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle>Apartment Searches &amp; Matches</CardTitle>
                <CardDescription>
                  Grounded property matches linked to this client
                </CardDescription>
              </div>
              <Link
                href={`/dashboard/search?clientId=${client.id}`}
                className="text-xs font-semibold text-brand-blue-hover hover:underline shrink-0"
              >
                + New Search
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.searches.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  No apartment searches run yet for {client.full_name}.{" "}
                  <Link
                    href={`/dashboard/search?clientId=${client.id}`}
                    className="font-semibold text-brand-blue-hover hover:underline"
                  >
                    Launch AI Apartment Search
                  </Link>
                </div>
              ) : (
                <div className="space-y-5">
                  {bundle.searches.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-xl border border-border p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="font-semibold text-sm text-brand-charcoal">
                            {s.search_name}
                          </h4>
                          <p className="text-xs text-muted-foreground">
                            {formatDateShort(s.created_at)} ·{" "}
                            {s.matches.length} matched properties
                          </p>
                        </div>
                        <StatusBadge
                          variant="blue"
                          status={s.status}
                          label={
                            s.status === "ACTIVE"
                              ? "Active"
                              : s.status === "ARCHIVED"
                                ? "Archived"
                                : s.status.replaceAll("_", " ")
                          }
                        />
                      </div>

                      {s.matches.length > 0 ? (
                        <div className="divide-y divide-border/70">
                          {s.matches.map((m, idx) => (
                            <div
                              key={m.id}
                              className="py-2.5 first:pt-0 last:pb-0 space-y-2"
                            >
                              <div className="space-y-1.5">
                                <MatchRankAndChips
                                  rank={m.match_rank ?? idx + 1}
                                  chips={m.reason_chips ?? []}
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link
                                    href={`/dashboard/properties/${m.property_id}`}
                                    className="font-semibold text-sm text-brand-charcoal hover:text-brand-blue hover:underline"
                                  >
                                    {m.property_name}
                                  </Link>
                                  <span className="text-xs text-muted-foreground">
                                    {m.neighborhood
                                      ? `${m.neighborhood}, `
                                      : ""}
                                    {m.city}
                                  </span>
                                  <VerificationBadge
                                    status={
                                      m.verification_status as VerificationStatus
                                    }
                                  />
                                </div>
                                {debugScore && m.score_breakdown ? (
                                  <ScoreDebugBreakdown
                                    matchScore={m.match_score}
                                    breakdown={m.score_breakdown}
                                  />
                                ) : null}
                                {m.match_rationale ? (
                                  <MatchRationaleSection
                                    rationale={m.match_rationale}
                                    compact
                                  />
                                ) : (
                                  <p className="text-xs text-brand-slate">
                                    {m.match_explanation}
                                  </p>
                                )}
                                {m.mismatch_reasons?.length > 0 ? (
                                  <p className="text-xs text-amber-900">
                                    Trade-offs: {m.mismatch_reasons.join(" · ")}
                                  </p>
                                ) : null}
                              </div>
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
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle>Shared Comparison Reports</CardTitle>
                <CardDescription>
                  Curated apartment reports sent to {client.full_name}
                </CardDescription>
              </div>
              <Link
                href={`/dashboard/comparisons?clientId=${client.id}`}
                className="text-xs font-semibold text-brand-blue-hover hover:underline shrink-0"
              >
                + Create Report
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.comparisons.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No comparison reports generated for this client yet.
                </p>
              ) : (
                <ul className="divide-y divide-border/70">
                  {bundle.comparisons.map((comp) => (
                    <li
                      key={comp.id}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-sm font-medium text-brand-charcoal">
                          {comp.title}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Created {formatDateShort(comp.created_at)}
                        </p>
                      </div>
                      <Link
                        href={`/comparisons/${comp.share_token}`}
                        target="_blank"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue-hover hover:underline shrink-0"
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
              <CardTitle>Activity &amp; Follow-up Log</CardTitle>
              <CardDescription>
                Record calls, texts, notes, or draft an AI follow-up
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleAddInteraction} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="w-36">
                    <Label htmlFor="cd_int_type" className="sr-only">
                      Interaction Type
                    </Label>
                    <Select
                      id="cd_int_type"
                      value={interactionType}
                      onChange={(e) => setInteractionType(e.target.value)}
                    >
                      <option value="NOTE">Internal Note</option>
                      <option value="SMS">SMS / Text</option>
                      <option value="EMAIL">Email</option>
                      <option value="CALL">Phone Call</option>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleDraftFollowUp}
                    disabled={draftLoading}
                  >
                    <Wand2 className="h-3.5 w-3.5 text-brand-blue" />
                    {draftLoading ? "Drafting..." : "AI Draft Follow-up"}
                  </Button>
                </div>
                <div>
                  <Label htmlFor="cd_int_text" className="sr-only">
                    Activity Entry
                  </Label>
                  <Textarea
                    id="cd_int_text"
                    rows={3}
                    placeholder="Log notes or click 'AI Draft Follow-up' to draft outreach from matched properties..."
                    value={interactionText}
                    onChange={(e) => setInteractionText(e.target.value)}
                  />
                  {interactionType === "SMS" ||
                  interactionType === "EMAIL" ||
                  draftRecords.length > 0 ? (
                    <DraftHardeningPanel
                      className="mt-2.5"
                      draft={interactionText}
                      channel={interactionType === "EMAIL" ? "email" : "sms"}
                      clientContext={
                        draftClientContext ?? {
                          full_name: client.full_name,
                          budget_min: pref?.budget_min ?? client.budget_min,
                          budget_max: pref?.budget_max ?? client.budget_max,
                          budget_soft: pref?.budget_soft ?? null,
                          bedroom_count:
                            pref?.bedroom_count ?? client.bedroom_count,
                          move_in_date:
                            pref?.move_in_date ?? client.move_in_date,
                          move_in_month: pref?.move_in_month ?? null,
                          move_in_year: pref?.move_in_year ?? null,
                        }
                      }
                      allowedRecords={draftRecords}
                      citations={draftCitations}
                      onDropNumber={(nextDraft) =>
                        setInteractionText(nextDraft)
                      }
                    />
                  ) : null}
                </div>
                <Button
                  type="submit"
                  size="sm"
                  className="w-full"
                  disabled={savingInteraction || !interactionText.trim()}
                >
                  <Send className="h-3.5 w-3.5" />
                  {savingInteraction ? "Saving..." : "Save Activity Entry"}
                </Button>
              </form>

              <div className="pt-3 border-t border-border max-h-72 overflow-y-auto space-y-3">
                {bundle.interactions.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-3">
                    No activity recorded yet.
                  </p>
                ) : (
                  bundle.interactions.map((i) => (
                    <div
                      key={i.id}
                      className="rounded-lg border border-border/70 bg-brand-gray-canvas p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span className="font-semibold text-brand-blue-hover">
                          {i.interaction_type}
                        </span>
                        <span>{formatDateShort(i.interaction_date)}</span>
                      </div>
                      <p className="text-brand-charcoal whitespace-pre-line">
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
                <CheckSquare className="h-4 w-4 text-brand-blue" />
                Follow-up Tasks
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={handleAddTask} className="space-y-2">
                <div>
                  <Label htmlFor="cd_task_title" className="sr-only">
                    Task Title
                  </Label>
                  <Input
                    id="cd_task_title"
                    placeholder="e.g., Confirm Uptown tour times"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                  />
                </div>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <Label htmlFor="cd_task_due" className="sr-only">
                      Due Date
                    </Label>
                    <Input
                      id="cd_task_due"
                      type="date"
                      value={taskDue}
                      onChange={(e) => setTaskDue(e.target.value)}
                    />
                  </div>
                  <Button type="submit" size="sm">
                    Add
                  </Button>
                </div>
              </form>
              {bundle.tasks.length > 0 ? (
                <ul className="divide-y divide-border/70 text-xs">
                  {bundle.tasks.map((t) => (
                    <li
                      key={t.id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <span
                        className={
                          t.status === "COMPLETED"
                            ? "line-through text-muted-foreground"
                            : "text-brand-charcoal font-medium"
                        }
                      >
                        {t.title}
                      </span>
                      <StatusBadge
                        variant={t.status === "COMPLETED" ? "emerald" : "slate"}
                        status={t.status}
                        label={
                          t.status === "COMPLETED"
                            ? "Completed"
                            : t.status === "IN_PROGRESS"
                              ? "In Progress"
                              : "Pending"
                        }
                      />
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
                <CalendarClock className="h-4 w-4 text-brand-blue" />
                Property Tours
              </CardTitle>
              <Link
                href="/dashboard/tours"
                className="text-xs font-semibold text-brand-blue-hover hover:underline"
              >
                Schedule
              </Link>
            </CardHeader>
            <CardContent>
              {bundle.tours.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No tours scheduled.
                </p>
              ) : (
                <ul className="divide-y divide-border/70 text-xs">
                  {bundle.tours.map((tr) => (
                    <li key={tr.id} className="py-2 space-y-0.5">
                      <div className="font-semibold text-brand-charcoal">
                        <a className="text-brand-blue hover:underline" href={"/dashboard/tours#tour-"+tr.id}>{tr.property_name}</a>
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>{tourLabel(tr)}</span>
                        <StatusBadge
                          variant="blue"
                          status={tr.status}
                          label={
                            tr.status === "REQUESTED"
                              ? "Requested"
                              : tr.status === "CONFIRMED"
                                ? "Confirmed"
                                : tr.status === "COMPLETED"
                                  ? "Completed"
                                  : "Cancelled"
                          }
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Lease & 75-Day Renewal Tracker */}
          <Card className="border-brand-blue-border">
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
                    <Label htmlFor="cd_leased_prop">Leased Community</Label>
                    <Select
                      id="cd_leased_prop"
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
                    <Label htmlFor="cd_lease_start">Lease Start</Label>
                    <Input
                      id="cd_lease_start"
                      type="date"
                      value={leaseStartDate}
                      onChange={(e) => setLeaseStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cd_lease_end">Lease End *</Label>
                    <Input
                      id="cd_lease_end"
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
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">
                Record Lifecycle Safeguards
              </CardTitle>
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
                  onClick={() => setDeleteDialogOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Permanently Delete Archived Client
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Accessible Permanent Delete Confirmation Dialog */}
      <Dialog
        open={deleteDialogOpen}
        onClose={() => {
          if (!deleting) setDeleteDialogOpen(false);
        }}
        title={`Delete ${bundle.client.full_name}?`}
        description="This permanently deletes the archived client profile along with linked preferences, interactions, and tasks. This action cannot be undone."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={handlePermanentDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? "Deleting..." : "Confirm Permanent Delete"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-brand-slate">
          If you only want to remove {bundle.client.full_name} from your active pipeline while preserving historical records, keep them archived instead.
        </p>
      </Dialog>
    </div>
  );
}
