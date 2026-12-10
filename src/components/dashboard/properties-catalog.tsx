"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building, Plus, Search, ArrowRight, ExternalLink } from "lucide-react";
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
import { formatCurrency } from "@/lib/utils";
import type { PropertyWithIntelligence } from "@/types/domain";

export function PropertiesCatalog({
  initialProperties,
}: {
  initialProperties: PropertyWithIntelligence[];
}) {
  const router = useRouter();
  const [properties, setProperties] = useState(initialProperties);
  const [query, setQuery] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");
  const [verFilter, setVerFilter] = useState("ALL");
  const [screeningFilter, setScreeningFilter] = useState("ALL");
  const [showAdd, setShowAdd] = useState(false);

  // Add property state
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("Dallas");
  const [postalCode, setPostalCode] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [phone, setPhone] = useState("");
  const [parkingInfo, setParkingInfo] = useState("");
  const [petPolicy, setPetPolicy] = useState("");
  const [amenities, setAmenities] = useState("Gym, Covered Parking, Pool, In-Unit Washer/Dryer");
  const [description, setDescription] = useState("");
  const [sourceName, setSourceName] = useState("Leasing Office Direct Confirmation");
  const [verStatus, setVerStatus] = useState("VERIFIED");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cities = useMemo(
    () => Array.from(new Set(properties.map((p) => p.city))).sort(),
    [properties]
  );

  const filtered = useMemo(() => {
    return properties.filter((p) => {
      if (cityFilter !== "ALL" && p.city !== cityFilter) return false;
      if (
        verFilter !== "ALL" &&
        p.effective_verification_status !== verFilter
      ) {
        return false;
      }
      if (screeningFilter !== "ALL") {
        const ln = p.locator_notes;
        if (!ln) return false;
        if (screeningFilter === "BROKEN_LEASES" && !ln.accepts_broken_leases)
          return false;
        if (screeningFilter === "EVICTIONS" && !ln.accepts_evictions)
          return false;
        if (
          screeningFilter === "CRIMINAL_OK" &&
          !ln.accepts_criminal_background
        )
          return false;
        if (
          screeningFilter === "CREDIT_600" &&
          (ln.min_credit_score === null ||
            ln.min_credit_score === undefined ||
            ln.min_credit_score > 600)
        )
          return false;
        if (
          screeningFilter === "FAST_PAYOUT" &&
          ln.payout_speed_rating !== "FAST_UNDER_30D"
        )
          return false;
      }
      if (query.trim()) {
        const q = query.toLowerCase();
        const hay = `${p.property_name} ${p.city} ${p.neighborhood || ""} ${p.address} ${p.amenities.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [properties, query, cityFilter, verFilter, screeningFilter]);

  async function handleCreateProperty(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property_name: name,
          address,
          city,
          state: "TX",
          postal_code: postalCode,
          neighborhood: neighborhood || null,
          website_url: websiteUrl || "",
          phone: phone || null,
          parking_information: parkingInfo || null,
          pet_policy: petPolicy || null,
          description: description || null,
          amenities: amenities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          source_name: sourceName,
          source_type: "LEASING_OFFICE",
          verification_status: verStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create property.");
      } else if (data.property) {
        setProperties((prev) => [data.property, ...prev]);
        setName("");
        setAddress("");
        setPostalCode("");
        setNeighborhood("");
        setWebsiteUrl("");
        setPhone("");
        setShowAdd(false);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            DFW Property Intelligence Catalog
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Shared market database with floor plans, source attribution, and strict verification window tracking.
          </p>
        </div>
        <Button onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-4 w-4" />
          {showAdd ? "Close Form" : "Add Community"}
        </Button>
      </div>

      {showAdd ? (
        <Card className="border-teal-800/30">
          <CardHeader>
            <CardTitle>Add Shared Apartment Community</CardTitle>
            <CardDescription>
              Record verified community details and source attribution. Do not enter scraped or fabricated rates.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateProperty} className="space-y-4">
              {error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {error}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label>Property Name *</Label>
                  <Input
                    required
                    placeholder="Katy Trail Meridian"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Street Address *</Label>
                  <Input
                    required
                    placeholder="3400 Carlisle St"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Neighborhood / Submarket</Label>
                  <Input
                    placeholder="Uptown"
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <Label>City *</Label>
                  <Input
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </div>
                <div>
                  <Label>ZIP Code *</Label>
                  <Input
                    required
                    placeholder="75204"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Leasing Phone</Label>
                  <Input
                    placeholder="(214) 555-0122"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Official Website URL</Label>
                  <Input
                    type="url"
                    placeholder="https://example.com"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label>Parking Information</Label>
                  <Input
                    placeholder="Covered structured garage included..."
                    value={parkingInfo}
                    onChange={(e) => setParkingInfo(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Pet Policy</Label>
                  <Input
                    placeholder="Up to 2 pets, $300 fee + $25/mo..."
                    value={petPolicy}
                    onChange={(e) => setPetPolicy(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label>Amenities (comma-separated)</Label>
                <Input
                  value={amenities}
                  onChange={(e) => setAmenities(e.target.value)}
                />
              </div>

              <div>
                <Label>Description</Label>
                <Textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label>Initial Verification Source</Label>
                  <Input
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Verification Status</Label>
                  <Select
                    value={verStatus}
                    onChange={(e) => setVerStatus(e.target.value)}
                  >
                    <option value="VERIFIED">VERIFIED (Confirmed by authorized source)</option>
                    <option value="NEEDS_CONFIRMATION">NEEDS CONFIRMATION</option>
                    <option value="OUTDATED">OUTDATED</option>
                  </Select>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowAdd(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Create Property Record"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search community, neighborhood, or amenity..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              className="w-40"
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
            >
              <option value="ALL">All DFW Cities</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select
              className="w-48"
              value={verFilter}
              onChange={(e) => setVerFilter(e.target.value)}
            >
              <option value="ALL">All Verification States</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="NEEDS_CONFIRMATION">NEEDS CONFIRMATION</option>
              <option value="OUTDATED">OUTDATED</option>
            </Select>
            <Select
              className="w-56"
              value={screeningFilter}
              onChange={(e) => setScreeningFilter(e.target.value)}
              aria-label="Second-chance and payout filters"
            >
              <option value="ALL">All Screening &amp; Payouts</option>
              <option value="BROKEN_LEASES">Broken Leases OK</option>
              <option value="EVICTIONS">Prior Evictions OK</option>
              <option value="CRIMINAL_OK">Background Case-by-Case</option>
              <option value="CREDIT_600">Credit Score ≤ 600</option>
              <option value="FAST_PAYOUT">Fast Payout (&lt; 30d)</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Property Cards */}
      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Building className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-3 text-sm text-slate-600">
              No properties match your selected filters.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((p) => (
            <Card key={p.id} className="flex flex-col justify-between">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/dashboard/properties/${p.id}`}
                      className="text-base font-semibold text-slate-900 hover:text-teal-800 hover:underline"
                    >
                      {p.property_name}
                    </Link>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {p.address}, {p.city}, {p.state} {p.postal_code}
                      {p.neighborhood ? ` · ${p.neighborhood}` : ""}
                    </p>
                  </div>
                  <VerificationBadge
                    status={p.effective_verification_status}
                    daysSinceVerified={p.days_since_verified}
                  />
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-600">
                    Recorded Range (Est.):{" "}
                    <strong className="text-slate-900 tabular-nums">
                      {p.min_rent !== null
                        ? `${formatCurrency(p.min_rent)}–${formatCurrency(p.max_rent ?? p.min_rent)}/mo`
                        : "Not on file"}
                    </strong>
                  </span>
                  <span className="text-slate-500">
                    {p.floor_plans.length} floor{" "}
                    {p.floor_plans.length === 1 ? "plan" : "plans"}
                  </span>
                </div>

                {p.active_special ? (
                  <p className="text-xs text-teal-900 bg-teal-50/70 border border-teal-800/15 rounded-md px-2.5 py-1.5">
                    <strong>Recorded Special:</strong> {p.active_special}
                  </p>
                ) : null}

                {p.locator_notes ? (
                  <div className="rounded-md border border-slate-200 bg-slate-900 px-2.5 py-2 text-xs text-slate-100 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        Locator Payout:{" "}
                        <strong className="text-teal-300 tabular-nums">
                          Send{" "}
                          {p.locator_notes.send_commission_pct !== null
                            ? `${p.locator_notes.send_commission_pct}%`
                            : "—"}{" "}
                          · Escort{" "}
                          {p.locator_notes.escort_commission_pct !== null
                            ? `${p.locator_notes.escort_commission_pct}%`
                            : "—"}
                          {p.locator_notes.flat_bonus_amount
                            ? ` (+$${p.locator_notes.flat_bonus_amount} bonus)`
                            : ""}
                        </strong>
                      </span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-400">
                        Agents Only
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-300">
                      {p.locator_notes.payout_speed_rating === "FAST_UNDER_30D" ? (
                        <span className="rounded bg-emerald-900/70 px-1.5 py-0.5 text-emerald-200">
                          Fast Payout (&lt;30d)
                        </span>
                      ) : null}
                      {p.locator_notes.min_credit_score ? (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5">
                          {p.locator_notes.min_credit_score}+ Credit
                        </span>
                      ) : null}
                      {p.locator_notes.accepts_broken_leases ? (
                        <span className="rounded bg-teal-900/70 px-1.5 py-0.5 text-teal-200">
                          Broken Leases OK
                        </span>
                      ) : null}
                      {p.locator_notes.accepts_evictions ? (
                        <span className="rounded bg-amber-900/70 px-1.5 py-0.5 text-amber-200">
                          Evictions OK
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-1.5">
                  {p.is_demo_seed ? (
                    <Badge variant="slate">DEMO SEED</Badge>
                  ) : null}
                  {p.amenities.slice(0, 5).map((a) => (
                    <Badge key={a} variant="default">
                      {a}
                    </Badge>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  {p.website_url ? (
                    <a
                      href={p.website_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
                    >
                      Official Site
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-xs text-slate-400">No website URL</span>
                  )}

                  <Link
                    href={`/dashboard/properties/${p.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                  >
                    Floor Plans & Verification
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
