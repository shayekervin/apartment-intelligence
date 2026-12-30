"use client";

import type { MatchCounts } from "@/types/domain";
import { GroundedValue } from "@/components/ui/grounded-value";
import { MatchRationaleSection } from "@/components/ui/match-rationale";
import {
  MatchRankAndChips,
  ScoreDebugBreakdown,
} from "@/components/ui/match-rank-chips";
import {
  formatMatchDenominator,
  getAuthoritativeVerificationDate,
} from "@/lib/provenance";
import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Search,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  HelpCircle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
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
  VerificationBadge,
  getNeighborhoodInputClassName,
} from "@/components/ui/primitives";
import { PageHeader, StatusBanner } from "@/components/ui/workspace-primitives";
import { formatStretchChipLabel } from "@/lib/config/budget";
import {
  formatProvisionalBanner,
  type RequiredMatchField,
} from "@/lib/config/completeness";
import {
  MOVE_IN_MONTH_NAMES,
  defaultMoveInYearForMonth,
  formatMoveInMonthYear,
  getChicagoYearMonth,
  getMoveInYearOptions,
} from "@/lib/config/move-in";
import { cn, formatDateShort } from "@/lib/utils";
import type {
  ApartmentMatchResult,
  ClientRecord,
  CriteriaFieldProvenance,
  ExtractedSearchCriteria,
  PetsRequired,
  SearchRecord,
} from "@/types/domain";

const SAMPLE_PROMPT =
  "I’m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym.";

export function ProvisionalMatchBanner({
  missingFields,
}: {
  missingFields: readonly RequiredMatchField[];
}) {
  const message = formatProvisionalBanner(missingFields);
  if (!message) return null;
  return <StatusBanner variant="warning">{message}</StatusBanner>;
}

export function LocatorMatchCard({
  match: m,
  checked,
  onToggle,
  debugScore = false,
}: {
  match: ApartmentMatchResult;
  checked: boolean;
  onToggle: () => void;
  debugScore?: boolean;
}) {
  return (
    <Card
      className={cn(
        "transition-colors",
        checked && "border-brand-blue ring-1 ring-brand-blue/20"
      )}
    >
      <CardContent className="p-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <MatchRankAndChips rank={m.rank} chips={m.reason_chips} />
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <Checkbox checked={checked} onChange={onToggle} />
                <span className="text-base font-semibold text-brand-charcoal">
                  {m.property.property_name}
                </span>
              </label>
              <VerificationBadge
                status={m.verification_status}
                daysSinceVerified={m.property.days_since_verified}
              />
              {m.match_tier ? (
                <span data-match-tier={m.match_tier} className="inline-flex">
                  {m.match_tier === "verified" ? (
                    <StatusBadge
                      label="Confirmed this week"
                      variant="emerald"
                      status="verified"
                      icon={<CheckCircle2 className="h-3 w-3" />}
                    />
                  ) : (
                    <StatusBadge
                      label="Unconfirmed — confirm rate"
                      variant="amber"
                      status="unconfirmed"
                      icon={<Clock className="h-3 w-3" />}
                    />
                  )}
                </span>
              ) : null}
              {m.hard_requirement_passed ? (
                <Badge variant="blue">
                  <CheckCircle2 className="h-3 w-3" />
                  Meets Hard Criteria
                </Badge>
              ) : (
                <Badge variant="amber">
                  <AlertTriangle className="h-3 w-3" />
                  Has Requirement Mismatch
                </Badge>
              )}
              {m.is_stretch && m.stretch_over_by != null ? (
                <Badge variant="amber">
                  {formatStretchChipLabel(m.stretch_over_by)}
                </Badge>
              ) : null}
              {m.property.locator_notes ? (
                <Badge variant="slate" className="tabular-nums">
                  Send {m.property.locator_notes.send_commission_pct ?? "—"}% /
                  Escort {m.property.locator_notes.escort_commission_pct ?? "—"}
                  %
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {m.property.address}, {m.property.city}, {m.property.state}{" "}
              {m.property.postal_code}
              {m.property.neighborhood ? ` · ${m.property.neighborhood}` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              href={`/dashboard/properties/${m.property_id}`}
              className={buttonVariants({
                variant: "outline",
                size: "sm",
              })}
            >
              Verify / Details
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {debugScore ? (
          <ScoreDebugBreakdown
            matchScore={m.match_score}
            breakdown={m.score_breakdown}
          />
        ) : null}

        <MatchRationaleSection rationale={m.rationale} />

        {/* Matching Floor Plans */}
        {m.matching_floor_plans.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {m.matching_floor_plans.map((fp) => (
              <div
                key={fp.id}
                className="rounded-lg border border-border bg-brand-gray-canvas px-3 py-1.5 text-xs text-brand-slate"
              >
                <span className="font-semibold text-brand-charcoal">
                  {fp.floor_plan_name}
                </span>{" "}
                · {fp.bedrooms}BR/{fp.bathrooms}BA
                {fp.square_feet ? ` · ${fp.square_feet} sf` : ""} ·{" "}
                <span className="font-semibold text-brand-blue-hover tabular-nums">
                  <GroundedValue
                    value={fp.pricing_min}
                    max={fp.pricing_max}
                    verifiedAt={getAuthoritativeVerificationDate(
                      m.property.sources
                    )}
                  />
                </span>{" "}
                ({fp.availability_status})
              </div>
            ))}
          </div>
        ) : null}

        {/* Explicit Mismatch Reasons */}
        {m.mismatch_reasons.length > 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
            <span className="font-semibold">
              Disclosed Mismatches &amp; Verification Notes:{" "}
            </span>
            {m.mismatch_reasons.join(" · ")}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function AiSearchWorkspace({
  clients,
  recentSearches,
  initialClientId,
  initialCriteria,
  debugScore = false,
}: {
  clients: ClientRecord[];
  recentSearches: SearchRecord[];
  initialClientId?: string;
  initialCriteria?: Partial<ExtractedSearchCriteria>;
  debugScore?: boolean;
}) {
  const router = useRouter();
  const [clientId, setClientId] = useState(initialClientId || "");
  const [rawText, setRawText] = useState("");

  const [cities, setCities] = useState(
    (initialCriteria?.preferred_cities || []).join(", ")
  );
  const [neighborhoods, setNeighborhoods] = useState(
    (initialCriteria?.preferred_neighborhoods || []).join(", ")
  );
  const [commuteDest, setCommuteDest] = useState(
    initialCriteria?.commute_destination || ""
  );
  const [budgetMax, setBudgetMax] = useState(
    initialCriteria?.budget_max ? String(initialCriteria.budget_max) : ""
  );
  const [budgetBasis, setBudgetBasis] = useState(initialCriteria?.budget_basis ?? "unknown");
  const [budgetSoft, setBudgetSoft] = useState<number | null>(
    initialCriteria?.budget_soft ?? null
  );
  const [bedrooms, setBedrooms] = useState(
    initialCriteria?.bedroom_count !== null &&
      initialCriteria?.bedroom_count !== undefined
      ? String(initialCriteria.bedroom_count)
      : ""
  );
  const [bathrooms, setBathrooms] = useState(
    initialCriteria?.bathroom_count !== null &&
      initialCriteria?.bathroom_count !== undefined
      ? String(initialCriteria.bathroom_count)
      : ""
  );
  const [parking, setParking] = useState(
    initialCriteria?.parking_requirements || ""
  );
  const [parkingRequired, setParkingRequired] = useState<boolean | null>(
    initialCriteria?.parking_required ?? null
  );
  const [amenities, setAmenities] = useState(
    (initialCriteria?.amenities || []).join(", ")
  );
  const [pets, setPets] = useState(initialCriteria?.pet_requirements || "");
  const [petsRequired, setPetsRequired] = useState<PetsRequired>(
    initialCriteria?.pets_required ?? "unknown"
  );
  const [moveIn, setMoveIn] = useState(initialCriteria?.move_in_date || "");
  const [moveInMonth, setMoveInMonth] = useState<number | null>(
    initialCriteria?.move_in_month ?? null
  );
  const [moveInYear, setMoveInYear] = useState<number | null>(
    initialCriteria?.move_in_year ?? null
  );
  const [moveInFlexible, setMoveInFlexible] = useState<boolean>(
    Boolean(initialCriteria?.move_in_flexible)
  );
  const [fieldProvenance, setFieldProvenance] =
    useState<CriteriaFieldProvenance>(initialCriteria?.field_provenance ?? {});

  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(
      initialCriteria?.commute_destination ||
        initialCriteria?.bathroom_count ||
        initialCriteria?.parking_requirements ||
        (initialCriteria?.amenities && initialCriteria.amenities.length > 0) ||
        initialCriteria?.pet_requirements
    )
  );
  const [extracting, setExtracting] = useState(false);
  const [searching, setSearching] = useState(false);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [matches, setMatches] = useState<ApartmentMatchResult[]>([]);
  const [matchCounts, setMatchCounts] = useState<MatchCounts | null>(null);
  const [gated, setGated] = useState(false);
  const [provisional, setProvisional] = useState(false);
  const [missingRequiredFields, setMissingRequiredFields] = useState<
    RequiredMatchField[]
  >([]);
  const [providerMode, setProviderMode] = useState<string | null>(null);
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function buildCriteriaPayload(): Partial<ExtractedSearchCriteria> {
    return {
      preferred_cities: cities
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      preferred_neighborhoods: neighborhoods
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      commute_destination: commuteDest.trim() || null,
      budget_max: budgetMax ? Number(budgetMax) : null,
      budget_basis: budgetBasis,
      budget_soft: budgetSoft,
      bedroom_count: bedrooms !== "" ? Number(bedrooms) : null,
      bathroom_count: bathrooms !== "" ? Number(bathrooms) : null,
      parking_requirements: parking.trim() || null,
      parking_required: parkingRequired,
      amenities: amenities
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      pet_requirements: pets.trim() || null,
      pets_required: petsRequired,
      move_in_date: moveIn.trim() || null,
      move_in_month: moveInMonth,
      move_in_year: moveInYear,
      move_in_flexible: moveInFlexible,
      field_provenance: fieldProvenance,
    };
  }

  function applyExtractedToInputs(c: ExtractedSearchCriteria) {
    setCities(c.preferred_cities.join(", "));
    setNeighborhoods(c.preferred_neighborhoods.join(", "));
    setCommuteDest(c.commute_destination || "");
    setBudgetMax(c.budget_max !== null ? String(c.budget_max) : "");
    setBudgetBasis(c.budget_basis ?? "unknown");
    setBudgetSoft(c.budget_soft ?? null);
    setBedrooms(c.bedroom_count !== null ? String(c.bedroom_count) : "");
    setBathrooms(c.bathroom_count !== null ? String(c.bathroom_count) : "");
    setParking(c.parking_requirements || "");
    setParkingRequired(c.parking_required ?? null);
    setAmenities(c.amenities.join(", "));
    setPets(c.pet_requirements || "");
    setPetsRequired(c.pets_required ?? "unknown");
    setMoveIn(c.move_in_date || "");
    setMoveInMonth(c.move_in_month ?? null);
    setMoveInYear(c.move_in_year ?? null);
    setMoveInFlexible(Boolean(c.move_in_flexible));
    setFieldProvenance(c.field_provenance ?? {});
    if (
      c.commute_destination ||
      c.bathroom_count !== null ||
      c.amenities.length > 0
    ) {
      setShowAdvanced(true);
    }
  }

  async function handleExtractOnly() {
    if (!rawText.trim()) return;
    setError(null);
    setExtracting(true);
    try {
      const res = await fetch("/api/ai/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "extract_only",
          rawConversation: rawText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Extraction failed.");
      } else {
        applyExtractedToInputs(data.criteria);
        setFollowUps(data.followUpQuestions || []);
        setMissingRequiredFields(data.missingRequiredFields || []);
        setGated(false);
        setProvisional(false);
        setProviderMode(data.provider);
      }
    } finally {
      setExtracting(false);
    }
  }

  async function runSearch(forceMatch: boolean) {
    setError(null);
    setSearching(true);
    try {
      const res = await fetch("/api/ai/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "execute_search",
          clientId: clientId || null,
          rawConversation: rawText || null,
          criteriaOverrides: buildCriteriaPayload(),
          syncClientPreferences: Boolean(clientId),
          forceMatch,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Search failed.");
      } else {
        applyExtractedToInputs(data.criteria);
        setFollowUps(data.followUpQuestions || []);
        setGated(Boolean(data.gated));
        setProvisional(Boolean(data.provisional));
        setMissingRequiredFields(data.missingRequiredFields || []);
        setMatches(data.matches || []);
        setMatchCounts(data.matchCounts ?? null);
        setProviderMode(data.provider);
        setSelectedPropertyIds(
          (data.matches || [])
            .filter((m: ApartmentMatchResult) => m.hard_requirement_passed)
            .slice(0, 3)
            .map((m: ApartmentMatchResult) => m.property_id)
        );
        if (!data.gated) {
          router.refresh();
        }
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleExecuteSearch(e: React.FormEvent) {
    e.preventDefault();
    await runSearch(false);
  }

  function toggleSelection(propId: string) {
    setSelectedPropertyIds((prev) =>
      prev.includes(propId)
        ? prev.filter((id) => id !== propId)
        : [...prev, propId]
    );
  }

  function launchComparisonBuilder() {
    const params = new URLSearchParams();
    if (clientId) params.set("clientId", clientId);
    if (selectedPropertyIds.length > 0) {
      params.set("propertyIds", selectedPropertyIds.join(","));
    }
    router.push(`/dashboard/comparisons?${params.toString()}`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Apartment Search & Matching Desk"
        description="Extract structured housing criteria from renter conversations and match against grounded DFW property records."
        actions={
          providerMode ? (
            <Badge variant={providerMode === "openai" ? "blue" : "amber"}>
              Engine:{" "}
              {providerMode === "openai"
                ? "OpenAI Structured JSON"
                : "Deterministic Grounded Mode"}
            </Badge>
          ) : null
        }
      />

      <form
        onSubmit={handleExecuteSearch}
        aria-busy={searching || extracting}
        className="grid grid-cols-1 gap-6 lg:grid-cols-3"
      >
        {/* Intake & Extraction Card */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brand-blue" />
              1. Renter Intake Transcript
            </CardTitle>
            <CardDescription>
              Paste a renter message, DM, or call notes to extract criteria automatically.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="ai_client">Link Search to Client (Optional)</Label>
              <Select
                id="ai_client"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                <option value="">Standalone quick search</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} ({c.status})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label htmlFor="ai_raw" className="mb-0">
                  Conversational Input
                </Label>
                <button
                  type="button"
                  onClick={() => setRawText(SAMPLE_PROMPT)}
                  className="text-xs font-medium text-brand-blue-hover hover:underline"
                >
                  Load DFW sample
                </button>
              </div>
              <Textarea
                id="ai_raw"
                rows={5}
                placeholder={SAMPLE_PROMPT}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
              />
            </div>

            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={handleExtractOnly}
              disabled={extracting || !rawText.trim()}
            >
              <Sparkles className="h-4 w-4 text-brand-blue" />
              {extracting
                ? "Extracting Criteria..."
                : "Extract Structured Criteria"}
            </Button>

            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="empty:hidden"
            >
              {followUps.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950 space-y-1.5">
                  <p className="font-semibold text-amber-950 flex items-center gap-1.5">
                    <HelpCircle className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                    Suggested Follow-up Questions
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-amber-900">
                    {followUps.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {/* Structured Criteria Editor */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>2. Structured Search Criteria</CardTitle>
            <CardDescription>
              Review or adjust extracted parameters. Hard constraints (max budget, bedrooms, pet policy) are strictly enforced.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="empty:hidden"
            >
              {gated && missingRequiredFields.length > 0 ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5 text-sm text-amber-950">
                  <div className="space-y-1">
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      Required details needed before matching
                    </p>
                    <p className="text-amber-900">
                      {followUps[0] ||
                        "Share the missing required fields before running matches."}
                    </p>
                    <p className="text-xs text-amber-800">
                      {formatProvisionalBanner(missingRequiredFields)?.replace(
                        "Provisional — ",
                        ""
                      )}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={searching}
                    onClick={() => runSearch(true)}
                  >
                    Run Provisional Match Anyway
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="ai_cities">Cities</Label>
                <Input
                  id="ai_cities"
                  placeholder="Dallas, Irving, Frisco"
                  value={cities}
                  onChange={(e) => setCities(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="ai_neighborhoods">DFW Neighborhoods</Label>
                <Input
                  id="ai_neighborhoods"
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
                <Label htmlFor="ai_budget">Max Budget ($/mo)</Label>
                <Input
                  id="ai_budget"
                  type="number"
                  placeholder="1500"
                  value={budgetMax}
                  onChange={(e) => {
                    setBudgetMax(e.target.value);
                    setBudgetSoft(null);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="ai_bedrooms">Bedrooms</Label>
                <Select
                  id="ai_bedrooms"
                  value={bedrooms}
                  onChange={(e) => setBedrooms(e.target.value)}
                >
                  <option value="">Any</option>
                  <option value="0">Studio (0 BR)</option>
                  <option value="1">1 Bedroom</option>
                  <option value="2">2 Bedrooms</option>
                  <option value="3">3+ Bedrooms</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="ai_movein_month">Move-In Month</Label>
                <Select
                  id="ai_movein_month"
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
                <Label htmlFor="ai_movein_year">
                  Move-In Year{moveInMonth !== null ? " *" : ""}
                </Label>
                <Select
                  id="ai_movein_year"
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

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ai_parking">Parking Requirement</Label>
                <Input
                  id="ai_parking"
                  placeholder="Covered"
                  value={parking}
                  onChange={(e) => setParking(e.target.value)}
                />
                <label className="flex items-center gap-2 text-xs text-brand-slate cursor-pointer">
                  <Checkbox
                    id="ai_parking_required"
                    checked={parkingRequired === true}
                    onChange={(e) =>
                      setParkingRequired(e.target.checked ? true : null)
                    }
                  />
                  <span>Parking required (hard filter)</span>
                </label>
              </div>
              <div className="space-y-2">
                <div>
                  <Label htmlFor="ai_pets_required">Pets</Label>
                  <Select
                    id="ai_pets_required"
                    value={petsRequired}
                    onChange={(e) =>
                      setPetsRequired(e.target.value as PetsRequired)
                    }
                  >
                    <option value="unknown">Not confirmed yet</option>
                    <option value="none">No pets</option>
                    <option value="dog">Dog</option>
                    <option value="cat">Cat</option>
                    <option value="other">Other pet</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="ai_pets">Pet Details</Label>
                  <Input
                    id="ai_pets"
                    placeholder="Cat or 40 lb dog"
                    value={pets}
                    onChange={(e) => setPets(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Progressive Disclosure: Advanced Filters */}
            <div className="border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-blue-hover hover:underline"
              >
                {showAdvanced ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    Hide commute, baths &amp; amenity filters
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    Show commute, baths &amp; amenity filters
                  </>
                )}
              </button>

              {showAdvanced ? (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <Label htmlFor="ai_commute">Commute Destination</Label>
                      <Input
                        id="ai_commute"
                        placeholder="Downtown Dallas"
                        value={commuteDest}
                        onChange={(e) => setCommuteDest(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="ai_bathrooms">Min Bathrooms</Label>
                      <Input
                        id="ai_bathrooms"
                        type="number"
                        step="0.5"
                        placeholder="1"
                        value={bathrooms}
                        onChange={(e) => setBathrooms(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="ai_amenities">
                        Amenities (comma-separated)
                      </Label>
                      <Input
                        id="ai_amenities"
                        placeholder="Gym, Pool, In-Unit Washer/Dryer"
                        value={amenities}
                        onChange={(e) => setAmenities(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Fair Housing compliant: evaluates objective property attributes only.
              </p>
              <Button type="submit" disabled={searching}>
                <Search className="h-4 w-4" />
                {searching
                  ? "Matching Grounded Records..."
                  : "Find Matching Apartments"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Matched Apartment Results */}
      {matchCounts && !gated && matches.length === 0 && budgetMax !== "" && (
        <p className="type-supporting" aria-live="polite">
          {formatMatchDenominator(matchCounts)}
        </p>
      )}
      {matches.length > 0 ? (
        <div className="space-y-4">
          {provisional && missingRequiredFields.length > 0 ? (
            <ProvisionalMatchBanner missingFields={missingRequiredFields} />
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-brand-blue-border bg-brand-blue-subtle/80 p-4">
            <div>
              <h2 className="text-base font-semibold text-brand-charcoal">
                Grounded Property Matches{matchCounts && budgetMax !== "" ? ` · ${formatMatchDenominator(matchCounts)}` : ""}
              </h2>
              <p className="text-xs text-brand-slate">
                Ranked by criteria alignment with documented tie-breaks (price, latest verified check, distance). Always confirm non-verified rates before quoting.
              </p>
            </div>
            {selectedPropertyIds.length > 0 ? (
              <Button type="button" onClick={launchComparisonBuilder}>
                <FileSpreadsheet className="h-4 w-4" />
                Create Report ({selectedPropertyIds.length} selected)
              </Button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4">
            {matches.map((m) => (
              <LocatorMatchCard
                key={m.property_id}
                match={m}
                checked={selectedPropertyIds.includes(m.property_id)}
                onToggle={() => toggleSelection(m.property_id)}
                debugScore={debugScore}
              />
            ))}
          </div>
        </div>
      ) : null}

      {/* Recent Saved Searches */}
      {recentSearches.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recent Saved Searches</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/70 text-xs">
              {recentSearches.slice(0, 6).map((s) => (
                <li
                  key={s.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-brand-charcoal">
                      {s.search_name}
                    </span>
                    {s.client_name ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · Client: {s.client_name}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-muted-foreground shrink-0">
                    {formatDateShort(s.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
