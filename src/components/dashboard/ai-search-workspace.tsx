"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Search,
  AlertTriangle,
  CheckCircle2,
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
  Textarea,
  VerificationBadge,
} from "@/components/ui/primitives";
import { PageHeader, StatusBanner } from "@/components/ui/workspace-primitives";
import { cn, formatCurrency, formatDateShort } from "@/lib/utils";
import type {
  ApartmentMatchResult,
  ClientRecord,
  ExtractedSearchCriteria,
  SearchRecord,
} from "@/types/domain";

const SAMPLE_PROMPT =
  "I’m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym.";

export function AiSearchWorkspace({
  clients,
  recentSearches,
  initialClientId,
  initialCriteria,
}: {
  clients: ClientRecord[];
  recentSearches: SearchRecord[];
  initialClientId?: string;
  initialCriteria?: Partial<ExtractedSearchCriteria>;
}) {
  const router = useRouter();
  const clientId = initialClientId || "";
  const [switchingClient, startSwitch] = React.useTransition();
  const [lastExtracted, setLastExtracted] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [baseCriteria, setBaseCriteria] = useState(initialCriteria);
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
  const [bedrooms, setBedrooms] = useState(
    initialCriteria?.bedroom_count !== null &&
      initialCriteria?.bedroom_count !== undefined
      ? String(Number(initialCriteria.bedroom_count))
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
  const [amenities, setAmenities] = useState(
    (initialCriteria?.amenities || []).join(", ")
  );
  const [pets, setPets] = useState(initialCriteria?.pet_requirements || "");
  const [moveIn, setMoveIn] = useState(initialCriteria?.move_in_date || "");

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
  const [providerMode, setProviderMode] = useState<string | null>(null);
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function buildCriteriaPayload(): Partial<ExtractedSearchCriteria> {
    return {
      // Preserve fields that are edited in the full client profile.
      budget_min: baseCriteria?.budget_min,
      maximum_commute_minutes: baseCriteria?.maximum_commute_minutes,
      lifestyle_preferences: baseCriteria?.lifestyle_preferences,
      additional_requirements: baseCriteria?.additional_requirements,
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
      bedroom_count: bedrooms !== "" ? Number(bedrooms) : null,
      bathroom_count: bathrooms !== "" ? Number(bathrooms) : null,
      parking_requirements: parking.trim() || null,
      amenities: amenities
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      pet_requirements: pets.trim() || null,
      move_in_date: moveIn.trim() || null,
    };
  }

  function applyExtractedToInputs(c: ExtractedSearchCriteria) {
    setBaseCriteria(c);
    setLastExtracted(rawText);
    setCities(c.preferred_cities.join(", "));
    setNeighborhoods(c.preferred_neighborhoods.join(", "));
    setCommuteDest(c.commute_destination || "");
    setBudgetMax(c.budget_max !== null ? String(c.budget_max) : "");
    setBedrooms(c.bedroom_count !== null ? String(c.bedroom_count) : "");
    setBathrooms(c.bathroom_count !== null ? String(c.bathroom_count) : "");
    setParking(c.parking_requirements || "");
    setAmenities(c.amenities.join(", "));
    setPets(c.pet_requirements || "");
    setMoveIn(c.move_in_date || "");
    if (
      c.commute_destination ||
      c.bathroom_count !== null ||
      c.parking_requirements ||
      c.amenities.length > 0 ||
      c.pet_requirements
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
          criteriaOverrides: buildCriteriaPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Extraction failed.");
      } else {
        applyExtractedToInputs(data.criteria);
        setFollowUps(data.followUpQuestions || []);
        setProviderMode(data.provider);
      }
    } catch {
      setError("Unable to extract preferences. Check your connection and try again.");
    } finally {
      setExtracting(false);
    }
  }

  async function handleExecuteSearch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSearching(true);
    setHasSearched(false);
    setMatches([]);
    const fields = buildCriteriaPayload();
    // Empty default inputs must not erase preferences from a pasted message.
    const criteriaOverrides = rawText.trim() && rawText !== lastExtracted
      ? Object.fromEntries(Object.entries(fields).filter(([, value]) =>
          value != null && (!Array.isArray(value) || value.length > 0)
        ))
      : fields;
    try {
      const res = await fetch("/api/ai/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "execute_search",
          clientId: clientId || null,
          rawConversation: rawText || null,
          criteriaOverrides,
          syncClientPreferences: Boolean(clientId),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Search failed.");
      } else {
        applyExtractedToInputs(data.criteria);
        setFollowUps(data.followUpQuestions || []);
        setHasSearched(true);
        setMatches(data.matches || []);
        setProviderMode(data.provider);
        setSelectedPropertyIds(
          (data.matches || [])
            .filter((m: ApartmentMatchResult) => m.hard_requirement_passed)
            .slice(0, 3)
            .map((m: ApartmentMatchResult) => m.property_id)
        );
        router.refresh();
      }
    } catch {
      setError("Unable to search. Check your connection and try again.");
    } finally {
      setSearching(false);
    }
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
        onChange={() => {
          setMatches([]);
          setSelectedPropertyIds([]);
          setHasSearched(false);
        }}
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
                disabled={switchingClient || searching || extracting}
                onChange={(e) => {
                  const next = e.target.value;
                  startSwitch(() => router.replace(next
                    ? `/dashboard/search?clientId=${next}`
                    : "/dashboard/search"
                  ));
                }}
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
                  onClick={() => {
                    setRawText(SAMPLE_PROMPT);
                    setMatches([]);
                    setHasSearched(false);
                  }}
                  className="text-xs font-medium text-brand-blue-hover hover:underline"
                >
                  Load DFW sample
                </button>
              </div>
              <Textarea
                id="ai_raw"
                maxLength={8000}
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
              disabled={switchingClient || searching || extracting || !rawText.trim()}
            >
              <Sparkles className="h-4 w-4 text-brand-blue" />
              {extracting
                ? "Extracting Criteria..."
                : "Extract Structured Criteria"}
            </Button>

            {followUps.length > 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs space-y-1.5">
                <p className="font-semibold text-amber-950 flex items-center gap-1.5">
                  <HelpCircle className="h-3.5 w-3.5 text-amber-700" />
                  Suggested Follow-up Questions
                </p>
                <ul className="list-disc pl-4 space-y-1 text-amber-900">
                  {followUps.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Structured Criteria Editor */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>2. Structured Search Criteria</CardTitle>
            <CardDescription>
              Review the layout, base rent ceiling and area. Check pet policies and move-in dates with leasing.
              {clientId && " Running this search updates the linked client’s preferences."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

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
                  value={neighborhoods}
                  onChange={(e) => setNeighborhoods(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="ai_budget">Max Budget ($/mo)</Label>
                <Input
                  id="ai_budget"
                  type="number"
                  placeholder="1500"
                  value={budgetMax}
                  onChange={(e) => setBudgetMax(e.target.value)}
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
                  {Array.from({length: 8}, (_, i) => (
                    <option key={i + 3} value={i + 3}>{i + 3} Bedrooms</option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="ai_movein">Target Move-In</Label>
                <Input
                  id="ai_movein"
                  placeholder="February"
                  value={moveIn}
                  onChange={(e) => setMoveIn(e.target.value)}
                />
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
                    Hide commute, baths, parking, amenities &amp; pet filters
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    Show commute, baths, parking, amenities &amp; pet filters
                  </>
                )}
              </button>

              {showAdvanced ? (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <Label htmlFor="ai_parking">Parking Requirement</Label>
                      <Input
                        id="ai_parking"
                        placeholder="Covered"
                        value={parking}
                        onChange={(e) => setParking(e.target.value)}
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
                    <div>
                      <Label htmlFor="ai_pets">Pets</Label>
                      <Input
                        id="ai_pets"
                        placeholder="Cat or 40 lb dog"
                        value={pets}
                        onChange={(e) => setPets(e.target.value)}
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
              <Button type="submit" className="h-auto max-w-full whitespace-normal" disabled={searching || switchingClient || extracting}>
                <Search className="h-4 w-4" />
                {searching
                  ? "Matching Grounded Records..."
                  : "Find & Score Matching Apartments"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {hasSearched && !matches.length && (
        <StatusBanner>No current verified plans meet these criteria. Review the area, layout and budget with the renter.</StatusBanner>
      )}
      {/* Matched Apartment Results */}
      {matches.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-brand-blue-border bg-brand-blue-subtle/80 p-4">
            <div>
              <h2 className="text-base font-semibold text-brand-charcoal">
                Grounded Property Matches ({matches.length} evaluated)
              </h2>
              <p className="text-xs text-brand-slate">
                Scores reflect stated preferences. Confirm the exact unit, move-in date and fees with leasing.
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
            {matches.map((m) => {
              const checked = selectedPropertyIds.includes(m.property_id);
              return (
                <Card
                  key={m.property_id}
                  className={cn(
                    "transition-colors",
                    checked && "border-brand-blue ring-1 ring-brand-blue/20"
                  )}
                >
                  <CardContent className="p-5 space-y-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <Checkbox
                              checked={checked}
                              disabled={!m.hard_requirement_passed}
                              onChange={() => toggleSelection(m.property_id)}
                            />
                            <span className="text-base font-semibold text-brand-charcoal">
                              {m.property.property_name}
                            </span>
                          </label>
                          <VerificationBadge
                            status={m.verification_status}
                            daysSinceVerified={m.property.days_since_verified}
                          />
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
                          {m.property.locator_notes ? (
                            <Badge variant="slate" className="tabular-nums">
                              Send{" "}
                              {m.property.locator_notes.send_commission_pct ??
                                "—"}
                              % / Escort{" "}
                              {m.property.locator_notes.escort_commission_pct ??
                                "—"}
                              %
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {m.property.address}, {m.property.city},{" "}
                          {m.property.state} {m.property.postal_code}
                          {m.property.neighborhood
                            ? ` · ${m.property.neighborhood}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="rounded-lg bg-brand-charcoal px-3 py-1.5 text-right text-white">
                          <div className="text-[10px] uppercase tracking-wider text-[#B4BCCB]">
                            Fit Index
                          </div>
                          <div className="text-base font-semibold tabular-nums">
                            {m.match_score}/100
                          </div>
                        </div>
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

                    <p className="text-sm text-brand-slate">
                      {m.match_explanation}
                    </p>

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
                              {formatCurrency(fp.pricing_min)}
                              {fp.pricing_max &&
                              fp.pricing_max !== fp.pricing_min
                                ? `–${formatCurrency(fp.pricing_max)}`
                                : ""}
                              /mo est.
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
            })}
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
