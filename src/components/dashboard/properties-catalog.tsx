"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building, Plus, Search, ArrowRight, ExternalLink } from "lucide-react";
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
  VerificationBadge,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { fitLabels, reviewOffers } from "@/lib/services/offer-fit";
const emptySearch = {beds:"", baths:"", cap:"", date:"", basis:"BASE", method:"", status:""};
import { formatCurrency } from "@/lib/utils";
import type { PropertyWithIntelligence } from "@/types/domain";

export function PropertiesCatalog({
  initialProperties, startAdding=false,
}: {
  initialProperties: PropertyWithIntelligence[];
  startAdding?: boolean;
}) {
  const router = useRouter();
  const [properties, setProperties] = useState(initialProperties);
  const [query, setQuery] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");
  const [verFilter, setVerFilter] = useState("ALL");
  const [screeningFilter, setScreeningFilter] = useState("ALL");
  const [showAdd, setShowAdd] = useState(startAdding);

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
  const [amenities, setAmenities] = useState(
    "Gym, Covered Parking, Pool, In-Unit Washer/Dryer"
  );
  const [description, setDescription] = useState("");
  const [sourceName, setSourceName] = useState(
    "Leasing Office Direct Confirmation"
  );
  const [verStatus, setVerStatus] = useState("VERIFIED");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cities = useMemo(
    () => Array.from(new Set(properties.map((p) => p.city))).sort(),
    [properties]
  );

  const [search, setSearch] = useState(emptySearch);
  const setField = (key:keyof typeof emptySearch, value:string) =>
    setSearch(old=>({...old,[key]:value}));
  const reviews = useMemo(()=>new Map(properties.map(p=>[p.id,reviewOffers(p,{
    bedroom_count:search.beds ? Number(search.beds) : null,
    bathroom_count:search.baths ? Number(search.baths) : null,
    budget_max:search.cap ? Number(search.cap) : null,
    budget_basis:search.basis==="TOTAL"?"TOTAL":"BASE",
    move_in_date:search.date || null,
  })])),[properties,search]);
  const filtered = useMemo(() => {
    return properties.filter((p) => {
      const review = reviews.get(p.id)!;
      if (search.status && fitLabels[review.status]!==search.status) return false;
      if (!search.status && review.status===2) return false;
      if (search.method && !p.floor_plans.some(plan=>plan.referral_methods?.some(m=>m===search.method))) return false;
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
        const hay = `${p.property_name} ${p.city} ${p.neighborhood || ""} ${
          p.address
        } ${p.amenities.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [properties, query, cityFilter, verFilter, screeningFilter, reviews, search]);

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
      <PageHeader
        title="DFW Property Intelligence Catalog"
        description="Shared market database with floor plans, source attribution, private locator payout rules, and strict verification window tracking."
        actions={
          <Button onClick={() => setShowAdd((v) => !v)}>
            <Plus className="h-4 w-4" />
            {showAdd ? "Close Form" : "Add Community"}
          </Button>
        }
      />

      {showAdd ? (
        <Card className="border-brand-blue-border">
          <CardHeader>
            <CardTitle>Add Shared Apartment Community</CardTitle>
            <CardDescription>
              Record verified community details and source attribution. Do not enter scraped or fabricated rates.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateProperty} className="space-y-4">
              {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="p_name">Property Name *</Label>
                  <Input
                    id="p_name"
                    required
                    placeholder="Katy Trail Meridian"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_address">Street Address *</Label>
                  <Input
                    id="p_address"
                    required
                    placeholder="3400 Carlisle St"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_neighborhood">
                    Neighborhood / Submarket
                  </Label>
                  <Input
                    id="p_neighborhood"
                    placeholder="Uptown"
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <Label htmlFor="p_city">City *</Label>
                  <Input
                    id="p_city"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_zip">ZIP Code *</Label>
                  <Input
                    id="p_zip"
                    required
                    placeholder="75204"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_phone">Leasing Phone</Label>
                  <Input
                    id="p_phone"
                    placeholder="(214) 555-0122"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_website">Official Website URL</Label>
                  <Input
                    id="p_website"
                    type="url"
                    placeholder="https://example.com"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="p_parking">Parking Information</Label>
                  <Input
                    id="p_parking"
                    placeholder="Covered structured garage included..."
                    value={parkingInfo}
                    onChange={(e) => setParkingInfo(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_pet">Pet Policy</Label>
                  <Input
                    id="p_pet"
                    placeholder="Up to 2 pets, $300 fee + $25/mo..."
                    value={petPolicy}
                    onChange={(e) => setPetPolicy(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="p_amenities">Amenities (comma-separated)</Label>
                <Input
                  id="p_amenities"
                  value={amenities}
                  onChange={(e) => setAmenities(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="p_desc">Description</Label>
                <Textarea
                  id="p_desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="p_source">Initial Verification Source</Label>
                  <Input
                    id="p_source"
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="p_ver">Verification Status</Label>
                  <Select
                    id="p_ver"
                    value={verStatus}
                    onChange={(e) => setVerStatus(e.target.value)}
                  >
                    <option value="VERIFIED">
                      VERIFIED (Confirmed by authorized source)
                    </option>
                    <option value="NEEDS_CONFIRMATION">
                      NEEDS CONFIRMATION
                    </option>
                    <option value="OUTDATED">OUTDATED</option>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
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
        <CardContent className="p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              id="prop_search"
              aria-label="Search properties"
              className="pl-9"
              placeholder="Search community, neighborhood, or amenity..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:flex lg:items-center">
            <Select
              id="prop_filter_city"
              className="w-full lg:w-40"
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              aria-label="Filter by city"
            >
              <option value="ALL">All DFW Cities</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select
              id="prop_filter_ver"
              className="w-full lg:w-48"
              value={verFilter}
              onChange={(e) => setVerFilter(e.target.value)}
              aria-label="Filter by verification status"
            >
              <option value="ALL">All Verification States</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="NEEDS_CONFIRMATION">NEEDS CONFIRMATION</option>
              <option value="OUTDATED">OUTDATED</option>
            </Select>
            <Select
              id="prop_filter_screening"
              className="w-full lg:w-52"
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

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
        {(["beds","baths","cap","date"] as const).map((k,i)=>
          <label key={k}>{["Bedrooms","Minimum baths","Maximum $/mo","Ready by"][i]}
            <Input type={k==="date"?"date":"number"} min={k==="date"?undefined:0} step={k==="baths"?0.5:1}
              value={search[k]} onChange={e=>setField(k,e.target.value)}/>
          </label>)}
        <label>Budget basis<Select value={search.basis} onChange={e=>setField("basis",e.target.value)}>
          <option value="BASE">Base rent</option><option value="TOTAL">Rent + required fees</option>
        </Select></label>
        <label>Referral method<Select value={search.method} onChange={e=>setField("method",e.target.value)}>
          <option value="">All records</option><option value="SEND">Send</option><option value="ESCORT">Escort</option>
        </Select></label>
        <label>Offer fit<Select value={search.status} onChange={e=>setField("status",e.target.value)}>
          <option value="">Matches + review</option>{fitLabels.map(s=><option key={s}>{s}</option>)}
        </Select></label>
        <Button variant="outline" onClick={()=>setSearch(emptySearch)}>Clear offer filters</Button>
      </div>
      {/* Property Cards */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Building className="h-5 w-5" />}
          title="No properties match your filters"
          description="Adjust your city, verification status, or screening filter criteria to view shared DFW communities."
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setSearch(emptySearch);
                setQuery("");
                setCityFilter("ALL");
                setVerFilter("ALL");
                setScreeningFilter("ALL");
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((p) => (
            <Card key={p.id} className="flex flex-col justify-between">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/dashboard/properties/${p.id}`}
                      className="text-base font-semibold text-brand-charcoal hover:text-brand-blue hover:underline"
                    >
                      {p.property_name}
                    </Link>
                    <p className="text-xs text-muted-foreground mt-0.5">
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
                <OfferSummary review={reviews.get(p.id)!}/>
                {!search.cap && !search.beds && !search.baths && !search.date &&
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-brand-gray-canvas px-3 py-2 text-xs">
                  <span className="text-brand-slate">
                    Recorded Range (Est.):{" "}
                    <strong className="text-brand-charcoal tabular-nums">
                      {p.min_rent !== null
                        ? `${formatCurrency(p.min_rent)}–${formatCurrency(
                            p.max_rent ?? p.min_rent
                          )}/mo`
                        : "Not on file"}
                    </strong>
                  </span>
                  <span className="text-muted-foreground">
                    {p.floor_plans.length} floor{" "}
                    {p.floor_plans.length === 1 ? "plan" : "plans"}
                  </span>
                </div>}

                {p.active_special ? (
                  <p className="text-xs text-brand-charcoal bg-brand-blue-subtle border border-brand-blue-border rounded-md px-2.5 py-1.5">
                    <strong className="text-brand-blue-hover">
                      Recorded Special:
                    </strong>{" "}
                    {p.active_special}
                  </p>
                ) : null}

                {p.locator_notes ? (
                  <div className="rounded-lg border border-brand-charcoal bg-brand-charcoal px-3 py-2.5 text-xs text-white space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-brand-gray">
                        Locator Payout:{" "}
                        <strong className="text-[#8FB2FF] tabular-nums">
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
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#B4BCCB]">
                        Agents Only
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] text-brand-gray">
                      {p.locator_notes.payout_speed_rating ===
                      "FAST_UNDER_30D" ? (
                        <span className="rounded bg-emerald-900/80 px-1.5 py-0.5 text-emerald-200">
                          Fast Payout (&lt;30d)
                        </span>
                      ) : null}
                      {p.locator_notes.min_credit_score ? (
                        <span className="rounded bg-brand-slate px-1.5 py-0.5">
                          {p.locator_notes.min_credit_score}+ Credit
                        </span>
                      ) : null}
                      {p.locator_notes.accepts_broken_leases ? (
                        <span className="rounded bg-brand-blue/30 px-1.5 py-0.5 text-[#D8E5FF]">
                          Broken Leases OK
                        </span>
                      ) : null}
                      {p.locator_notes.accepts_evictions ? (
                        <span className="rounded bg-amber-900/80 px-1.5 py-0.5 text-amber-200">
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

                <div className="pt-2 border-t border-border flex items-center justify-between">
                  {p.website_url ? (
                    <a
                      href={p.website_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-brand-charcoal"
                    >
                      Official Site
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      No website URL
                    </span>
                  )}

                  <Link
                    href={`/dashboard/properties/${p.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue-hover hover:underline"
                  >
                    Floor Plans &amp; Verification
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

function OfferSummary({review}:{review:ReturnType<typeof reviewOffers>}) {
  const plan = review.best?.plan, q = plan?.quote;
  return <div className="text-sm space-y-1">
    <strong>{fitLabels[review.status]}</strong> · {plan?.referral_methods?.join(" / ") || "Referral unavailable"}
    {plan && <p>{plan.floor_plan_name} {q?.unit && " · Unit "+q.unit}
      {q?.months && " · "+q.months+" months"} {q?.ready && " · Ready "+q.ready}</p>}
    {review.status===0 && plan?.pricing_min != null && <p>{formatCurrency(plan.pricing_min)} base
      {q?.fees!=null ? " + $"+q.fees+" fees = $"+(plan.pricing_min+q.fees).toFixed(2)+"/mo" : " · Fees unknown"}</p>}
    {plan?.checked_at && <p>Leasing office · {new Date(plan.checked_at).toLocaleDateString("en-US",{timeZone:"America/Chicago"})}</p>}
    {review.reasons.length>0 && <p>{review.reasons.join(" · ")}</p>}
  </div>;
}
