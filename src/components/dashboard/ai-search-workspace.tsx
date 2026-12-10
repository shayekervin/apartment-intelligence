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
  const [amenities, setAmenities] = useState(
    (initialCriteria?.amenities || []).join(", ")
  );
  const [pets, setPets] = useState(initialCriteria?.pet_requirements || "");
  const [moveIn, setMoveIn] = useState(initialCriteria?.move_in_date || "");

  const [extracting, setExtracting] = useState(false);
  const [searching, setSearching] = useState(false);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [matches, setMatches] = useState<ApartmentMatchResult[]>([]);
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
        setProviderMode(data.provider);
      }
    } finally {
      setExtracting(false);
    }
  }

  async function handleExecuteSearch(e: React.FormEvent) {
    e.preventDefault();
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
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Search failed.");
      } else {
        applyExtractedToInputs(data.criteria);
        setFollowUps(data.followUpQuestions || []);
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            AI Apartment Search & Matching Desk
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Extract structured housing criteria from renter conversations and match against grounded DFW property records.
          </p>
        </div>
        {providerMode ? (
          <Badge variant={providerMode === "openai" ? "teal" : "amber"}>
            Engine:{" "}
            {providerMode === "openai"
              ? "OpenAI Structured JSON"
              : "Deterministic Grounded Mode (Set OPENAI_API_KEY for live LLM)"}
          </Badge>
        ) : null}
      </div>

      <form onSubmit={handleExecuteSearch} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Intake & Extraction Card */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-teal-800" />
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
                  className="text-xs font-medium text-teal-800 hover:underline"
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
              <Sparkles className="h-4 w-4 text-teal-800" />
              {extracting ? "Extracting Criteria..." : "Extract Structured Criteria"}
            </Button>

            {followUps.length > 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1.5">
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
              Review or adjust extracted parameters. Hard constraints (max budget, bedrooms, pet policy) are strictly enforced.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {error}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label>Cities</Label>
                <Input
                  placeholder="Dallas, Irving, Frisco"
                  value={cities}
                  onChange={(e) => setCities(e.target.value)}
                />
              </div>
              <div>
                <Label>DFW Neighborhoods</Label>
                <Input
                  placeholder="Uptown, Deep Ellum, Bishop Arts"
                  value={neighborhoods}
                  onChange={(e) => setNeighborhoods(e.target.value)}
                />
              </div>
              <div>
                <Label>Commute Destination</Label>
                <Input
                  placeholder="Downtown Dallas"
                  value={commuteDest}
                  onChange={(e) => setCommuteDest(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div>
                <Label>Max Budget ($/mo)</Label>
                <Input
                  type="number"
                  placeholder="1500"
                  value={budgetMax}
                  onChange={(e) => setBudgetMax(e.target.value)}
                />
              </div>
              <div>
                <Label>Bedrooms</Label>
                <Select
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
                <Label>Min Bathrooms</Label>
                <Input
                  type="number"
                  step="0.5"
                  placeholder="1"
                  value={bathrooms}
                  onChange={(e) => setBathrooms(e.target.value)}
                />
              </div>
              <div>
                <Label>Target Move-In</Label>
                <Input
                  placeholder="February"
                  value={moveIn}
                  onChange={(e) => setMoveIn(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label>Parking Requirement</Label>
                <Input
                  placeholder="Covered"
                  value={parking}
                  onChange={(e) => setParking(e.target.value)}
                />
              </div>
              <div>
                <Label>Amenities (comma-separated)</Label>
                <Input
                  placeholder="Gym, Pool, In-Unit Washer/Dryer"
                  value={amenities}
                  onChange={(e) => setAmenities(e.target.value)}
                />
              </div>
              <div>
                <Label>Pets</Label>
                <Input
                  placeholder="Cat or 40 lb dog"
                  value={pets}
                  onChange={(e) => setPets(e.target.value)}
                />
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Fair Housing compliant: evaluates objective property attributes only.
              </p>
              <Button type="submit" disabled={searching}>
                <Search className="h-4 w-4" />
                {searching
                  ? "Matching Grounded Records..."
                  : "Find & Score Matching Apartments"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Matched Apartment Results */}
      {matches.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-teal-900/20 bg-teal-50/70 p-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Grounded Property Matches ({matches.length} evaluated)
              </h2>
              <p className="text-xs text-slate-600">
                Fit Index reflects heuristic alignment with stated criteria (not an objective probability). Always confirm non-verified rates before quoting.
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
                  className={
                    checked
                      ? "border-teal-700 ring-1 ring-teal-700/20"
                      : undefined
                  }
                >
                  <CardContent className="p-5 space-y-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelection(m.property_id)}
                              className="h-4 w-4 rounded border-slate-300 text-teal-800 focus:ring-teal-700"
                            />
                            <span className="text-base font-semibold text-slate-900">
                              {m.property.property_name}
                            </span>
                          </label>
                          <VerificationBadge
                            status={m.verification_status}
                            daysSinceVerified={m.property.days_since_verified}
                          />
                          {m.hard_requirement_passed ? (
                            <Badge variant="teal">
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
                        <p className="text-xs text-slate-500">
                          {m.property.address}, {m.property.city},{" "}
                          {m.property.state} {m.property.postal_code}
                          {m.property.neighborhood
                            ? ` · ${m.property.neighborhood}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="rounded-lg bg-slate-900 px-3 py-1.5 text-right text-white">
                          <div className="text-[10px] uppercase tracking-wider text-slate-300">
                            Fit Index
                          </div>
                          <div className="text-base font-semibold tabular-nums">
                            {m.match_score}/100
                          </div>
                        </div>
                        <Link
                          href={`/dashboard/properties/${m.property_id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Verify / Details
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>

                    <p className="text-sm text-slate-700">{m.match_explanation}</p>

                    {/* Matching Floor Plans */}
                    {m.matching_floor_plans.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {m.matching_floor_plans.map((fp) => (
                          <div
                            key={fp.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
                          >
                            <span className="font-semibold text-slate-900">
                              {fp.floor_plan_name}
                            </span>{" "}
                            · {fp.bedrooms}BR/{fp.bathrooms}BA
                            {fp.square_feet ? ` · ${fp.square_feet} sf` : ""} ·{" "}
                            <span className="font-semibold text-teal-900 tabular-nums">
                              {formatCurrency(fp.pricing_min)}
                              {fp.pricing_max && fp.pricing_max !== fp.pricing_min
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
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                        <span className="font-semibold">
                          Disclosed Mismatches & Verification Notes:{" "}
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
            <ul className="divide-y divide-slate-100 text-xs">
              {recentSearches.slice(0, 6).map((s) => (
                <li
                  key={s.id}
                  className="py-2 flex items-center justify-between"
                >
                  <div>
                    <span className="font-semibold text-slate-900">
                      {s.search_name}
                    </span>
                    {s.client_name ? (
                      <span className="text-slate-500">
                        {" "}
                        · Client: {s.client_name}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-slate-500">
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
