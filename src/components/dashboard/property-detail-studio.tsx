"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Plus,
  ShieldAlert,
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
  PayoutSpeedRating,
  PropertyWithIntelligence,
  VerificationStatus,
} from "@/types/domain";

export function PropertyDetailStudio({
  initialProperty,
  googleMapsApiKey,
}: {
  initialProperty: PropertyWithIntelligence;
  googleMapsApiKey?: string;
}) {
  const router = useRouter();
  const [property, setProperty] = useState(initialProperty);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Edit core fields
  const [parkingInfo, setParkingInfo] = useState(
    property.parking_information || ""
  );
  const [petPolicy, setPetPolicy] = useState(property.pet_policy || "");
  const [amenitiesText, setAmenitiesText] = useState(
    property.amenities.join(", ")
  );
  const [websiteUrl, setWebsiteUrl] = useState(property.website_url || "");
  const [savingCore, setSavingCore] = useState(false);

  // Add floor plan
  const [fpName, setFpName] = useState("");
  const [fpBeds, setFpBeds] = useState("1");
  const [fpBaths, setFpBaths] = useState("1");
  const [fpSqft, setFpSqft] = useState("");
  const [fpMin, setFpMin] = useState("");
  const [fpMax, setFpMax] = useState("");
  const [fpAvail, setFpAvail] = useState("AVAILABLE");

  // Log Verification & Pricing
  const [verStatus, setVerStatus] = useState<VerificationStatus>("VERIFIED");
  const [sourceName, setSourceName] = useState("Leasing Office Phone Audit");
  const [sourceType, setSourceType] = useState("LEASING_OFFICE");
  const [minPrice, setMinPrice] = useState(
    property.min_rent ? String(property.min_rent) : ""
  );
  const [maxPrice, setMaxPrice] = useState(
    property.max_rent ? String(property.max_rent) : ""
  );
  const [specialOffer, setSpecialOffer] = useState(
    property.active_special || ""
  );
  const [feeNotes, setFeeNotes] = useState(property.verified_fee_notes || "");
  const [verNotes, setVerNotes] = useState("");
  const [verifying, setVerifying] = useState(false);

  // Private Locator-Only Commission & Guest-Card Intelligence
  const [mgmtCompany, setMgmtCompany] = useState(
    property.locator_notes?.management_company || ""
  );
  const [sendPct, setSendPct] = useState(
    property.locator_notes?.send_commission_pct !== null &&
      property.locator_notes?.send_commission_pct !== undefined
      ? String(property.locator_notes.send_commission_pct)
      : ""
  );
  const [escortPct, setEscortPct] = useState(
    property.locator_notes?.escort_commission_pct !== null &&
      property.locator_notes?.escort_commission_pct !== undefined
      ? String(property.locator_notes.escort_commission_pct)
      : ""
  );
  const [flatBonus, setFlatBonus] = useState(
    property.locator_notes?.flat_bonus_amount
      ? String(property.locator_notes.flat_bonus_amount)
      : ""
  );
  const [incomeMult, setIncomeMult] = useState(
    property.locator_notes?.income_requirement_multiplier
      ? String(property.locator_notes.income_requirement_multiplier)
      : "3.0"
  );
  const [guestCardRules, setGuestCardRules] = useState(
    property.locator_notes?.guest_card_rules || ""
  );
  const [payoutSpeed, setPayoutSpeed] = useState<string>(
    property.locator_notes?.payout_speed_rating || ""
  );
  const [minCreditScore, setMinCreditScore] = useState(
    property.locator_notes?.min_credit_score
      ? String(property.locator_notes.min_credit_score)
      : ""
  );
  const [acceptsBrokenLeases, setAcceptsBrokenLeases] = useState(
    Boolean(property.locator_notes?.accepts_broken_leases)
  );
  const [brokenLeaseCond, setBrokenLeaseCond] = useState(
    property.locator_notes?.broken_lease_conditions || ""
  );
  const [acceptsEvictions, setAcceptsEvictions] = useState(
    Boolean(property.locator_notes?.accepts_evictions)
  );
  const [evictionCond, setEvictionCond] = useState(
    property.locator_notes?.eviction_conditions || ""
  );
  const [acceptsCriminal, setAcceptsCriminal] = useState(
    Boolean(property.locator_notes?.accepts_criminal_background)
  );
  const [criminalCond, setCriminalCond] = useState(
    property.locator_notes?.background_conditions || ""
  );
  const [acceptsCoSigners, setAcceptsCoSigners] = useState(
    property.locator_notes?.accepts_co_signers ?? true
  );
  const [restrictedBreeds, setRestrictedBreeds] = useState(
    property.locator_notes?.restricted_dog_breeds || ""
  );
  const [savingLocatorNotes, setSavingLocatorNotes] = useState(false);

  async function handleSaveLocatorNotes(e: React.FormEvent) {
    e.preventDefault();
    setSavingLocatorNotes(true);
    try {
      const res = await fetch(
        `/api/properties/${property.id}/locator-notes`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            management_company: mgmtCompany || null,
            send_commission_pct: sendPct !== "" ? Number(sendPct) : null,
            escort_commission_pct: escortPct !== "" ? Number(escortPct) : null,
            flat_bonus_amount: flatBonus !== "" ? Number(flatBonus) : null,
            income_requirement_multiplier:
              incomeMult !== "" ? Number(incomeMult) : 3.0,
            guest_card_rules: guestCardRules || null,
            payout_speed_rating:
              (payoutSpeed as PayoutSpeedRating) || null,
            min_credit_score:
              minCreditScore !== "" ? Number(minCreditScore) : null,
            accepts_broken_leases: acceptsBrokenLeases,
            broken_lease_conditions: brokenLeaseCond || null,
            accepts_evictions: acceptsEvictions,
            eviction_conditions: evictionCond || null,
            accepts_criminal_background: acceptsCriminal,
            background_conditions: criminalCond || null,
            accepts_co_signers: acceptsCoSigners,
            restricted_dog_breeds: restrictedBreeds || null,
          }),
        }
      );
      const data = await res.json();
      if (res.ok && data.property) {
        setProperty(data.property);
        setBannerMsg("Private locator commission & guest-card rules saved.");
        router.refresh();
      }
    } finally {
      setSavingLocatorNotes(false);
    }
  }

  async function handleSaveCore(e: React.FormEvent) {
    e.preventDefault();
    setSavingCore(true);
    try {
      const res = await fetch(`/api/properties/${property.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parking_information: parkingInfo || null,
          pet_policy: petPolicy || null,
          website_url: websiteUrl || "",
          amenities: amenitiesText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (res.ok && data.property) {
        setProperty(data.property);
        setBannerMsg("Community details updated.");
        router.refresh();
      }
    } finally {
      setSavingCore(false);
    }
  }

  async function handleAddFloorPlan(e: React.FormEvent) {
    e.preventDefault();
    if (!fpName.trim()) return;
    const res = await fetch(`/api/properties/${property.id}/floor-plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        floor_plan_name: fpName,
        bedrooms: Number(fpBeds),
        bathrooms: Number(fpBaths),
        square_feet: fpSqft ? Number(fpSqft) : null,
        pricing_min: fpMin ? Number(fpMin) : null,
        pricing_max: fpMax ? Number(fpMax) : null,
        availability_status: fpAvail,
      }),
    });
    const data = await res.json();
    if (res.ok && data.floorPlan) {
      setProperty((prev) => ({
        ...prev,
        floor_plans: [...prev.floor_plans, data.floorPlan],
      }));
      setFpName("");
      setFpSqft("");
      setFpMin("");
      setFpMax("");
      setBannerMsg("Floor plan added.");
      router.refresh();
    }
  }

  async function handleRecordVerification(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    try {
      const res = await fetch(`/api/properties/${property.id}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verification_status: verStatus,
          source_name: sourceName,
          source_type: sourceType,
          source_url: property.website_url || "",
          minimum_price: minPrice ? Number(minPrice) : null,
          maximum_price: maxPrice ? Number(maxPrice) : null,
          special_offer: specialOffer || null,
          fee_notes: feeNotes || null,
          verification_notes: verNotes || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.property) {
        setProperty(data.property);
        setVerNotes("");
        setBannerMsg(`Recorded ${verStatus} audit entry.`);
        router.refresh();
      }
    } finally {
      setVerifying(false);
    }
  }

  const mapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${property.address}, ${property.city}, ${property.state} ${property.postal_code}`
  )}`;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/dashboard/properties"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to DFW Catalog
        </Link>
        <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold text-slate-900">
                {property.property_name}
              </h1>
              <VerificationBadge
                status={property.effective_verification_status}
                daysSinceVerified={property.days_since_verified}
              />
              {property.is_demo_seed ? (
                <Badge variant="slate">DEMO SEED</Badge>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-slate-600 flex flex-wrap items-center gap-2">
              <span>
                {property.address}, {property.city}, {property.state}{" "}
                {property.postal_code}
                {property.neighborhood ? ` · ${property.neighborhood}` : ""}
              </span>
              <a
                href={mapsSearchUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
              >
                <MapPin className="h-3.5 w-3.5" />
                Open in Google Maps
              </a>
              {property.website_url ? (
                <a
                  href={property.website_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                >
                  Official Website
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </p>
          </div>
          {bannerMsg ? <Badge variant="teal">{bannerMsg}</Badge> : null}
        </div>
      </div>

      {/* Prominent Accuracy Disclaimer */}
      {property.effective_verification_status !== "VERIFIED" ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-sm text-amber-950">
          <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              {property.effective_verification_status === "OUTDATED"
                ? "Pricing & Availability Record is OUTDATED"
                : "Pricing & Availability Require Confirmation"}
            </p>
            <p className="text-xs text-amber-900 mt-0.5">
              Do not represent recorded pricing as guaranteed rates. Contact the leasing office ({property.phone || "see official site"}) and log a fresh verification audit below before quoting move-in totals.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Floor Plans + Core Details */}
        <div className="space-y-6 lg:col-span-2">
          {/* Floor Plans Table & Entry */}
          <Card>
            <CardHeader>
              <CardTitle>Floor Plans & Recorded Pricing</CardTitle>
              <CardDescription>
                Estimated base rent ranges from authorized sources (non-guaranteed).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {property.floor_plans.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No floor plans recorded yet. Add one below.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2.5">Plan</th>
                        <th className="px-3 py-2.5">Layout</th>
                        <th className="px-3 py-2.5">Sq Ft</th>
                        <th className="px-3 py-2.5">Recorded Base Rent (Est.)</th>
                        <th className="px-3 py-2.5">Availability</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {property.floor_plans.map((fp) => (
                        <tr key={fp.id}>
                          <td className="px-3 py-2.5 font-semibold text-slate-900">
                            {fp.floor_plan_name}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {fp.bedrooms === 0 ? "Studio" : `${fp.bedrooms} BR`} /{" "}
                            {fp.bathrooms} BA
                          </td>
                          <td className="px-3 py-2.5 tabular-nums text-slate-700">
                            {fp.square_feet ? `${fp.square_feet} sf` : "—"}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums font-semibold text-slate-900">
                            {formatCurrency(fp.pricing_min)}
                            {fp.pricing_max && fp.pricing_max !== fp.pricing_min
                              ? ` – ${formatCurrency(fp.pricing_max)}`
                              : ""}
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge
                              variant={
                                fp.availability_status === "AVAILABLE"
                                  ? "teal"
                                  : fp.availability_status === "LIMITED"
                                  ? "amber"
                                  : "slate"
                              }
                            >
                              {fp.availability_status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <form
                onSubmit={handleAddFloorPlan}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
              >
                <p className="text-xs font-semibold text-slate-800">
                  Add Floor Plan Record
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                  <Input
                    className="sm:col-span-2"
                    placeholder="A3 - 1BR Den"
                    value={fpName}
                    onChange={(e) => setFpName(e.target.value)}
                  />
                  <Input
                    type="number"
                    placeholder="Beds"
                    value={fpBeds}
                    onChange={(e) => setFpBeds(e.target.value)}
                  />
                  <Input
                    type="number"
                    step="0.5"
                    placeholder="Baths"
                    value={fpBaths}
                    onChange={(e) => setFpBaths(e.target.value)}
                  />
                  <Input
                    type="number"
                    placeholder="Sq Ft"
                    value={fpSqft}
                    onChange={(e) => setFpSqft(e.target.value)}
                  />
                  <Select
                    value={fpAvail}
                    onChange={(e) => setFpAvail(e.target.value)}
                  >
                    <option value="AVAILABLE">AVAILABLE</option>
                    <option value="LIMITED">LIMITED</option>
                    <option value="WAITLIST">WAITLIST</option>
                    <option value="UNKNOWN">UNKNOWN</option>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    className="w-36"
                    type="number"
                    placeholder="Min Rent ($)"
                    value={fpMin}
                    onChange={(e) => setFpMin(e.target.value)}
                  />
                  <Input
                    className="w-36"
                    type="number"
                    placeholder="Max Rent ($)"
                    value={fpMax}
                    onChange={(e) => setFpMax(e.target.value)}
                  />
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    Add Plan
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Edit Policies & Amenities */}
          <Card>
            <CardHeader>
              <CardTitle>Policies, Amenities & Map Context</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {googleMapsApiKey && property.latitude && property.longitude ? (
                <iframe
                  title={`${property.property_name} map`}
                  className="h-52 w-full rounded-lg border border-slate-200"
                  loading="lazy"
                  src={`https://www.google.com/maps/embed/v1/place?key=${googleMapsApiKey}&q=${encodeURIComponent(
                    `${property.address}, ${property.city}, ${property.state}`
                  )}`}
                />
              ) : null}

              <form onSubmit={handleSaveCore} className="space-y-4">
                <div>
                  <Label>Official Website URL</Label>
                  <Input
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Parking Information</Label>
                  <Textarea
                    rows={2}
                    value={parkingInfo}
                    onChange={(e) => setParkingInfo(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Pet Policy</Label>
                  <Textarea
                    rows={2}
                    value={petPolicy}
                    onChange={(e) => setPetPolicy(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Amenities (comma-separated)</Label>
                  <Input
                    value={amenitiesText}
                    onChange={(e) => setAmenitiesText(e.target.value)}
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={savingCore}>
                    {savingCore ? "Saving..." : "Save Community Details"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Verification Audit Studio & Source History */}
        <div className="space-y-6">
          <Card className="border-teal-800/25">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-800" />
                Record Verification & Pricing
              </CardTitle>
              <CardDescription>
                Stamp a fresh source verification date and update active concessions or verified fee notes.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRecordVerification} className="space-y-3">
                <div>
                  <Label>Verification Status</Label>
                  <Select
                    value={verStatus}
                    onChange={(e) =>
                      setVerStatus(e.target.value as VerificationStatus)
                    }
                  >
                    <option value="VERIFIED">VERIFIED (Confirmed Today)</option>
                    <option value="NEEDS_CONFIRMATION">NEEDS CONFIRMATION</option>
                    <option value="OUTDATED">OUTDATED</option>
                  </Select>
                </div>

                <div>
                  <Label>Source Type</Label>
                  <Select
                    value={sourceType}
                    onChange={(e) => setSourceType(e.target.value)}
                  >
                    <option value="LEASING_OFFICE">Leasing Office Direct</option>
                    <option value="PROPERTY_WEBSITE">Official Property Website</option>
                    <option value="AGENT_TOUR">Agent On-Site Tour</option>
                    <option value="AUTHORIZED_FEED">Authorized Feed</option>
                  </Select>
                </div>

                <div>
                  <Label>Source Attribution *</Label>
                  <Input
                    required
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Min Rent ($)</Label>
                    <Input
                      type="number"
                      value={minPrice}
                      onChange={(e) => setMinPrice(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Max Rent ($)</Label>
                    <Input
                      type="number"
                      value={maxPrice}
                      onChange={(e) => setMaxPrice(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <Label>Special / Concession</Label>
                  <Input
                    placeholder="4 weeks free on 13+ mo lease"
                    value={specialOffer}
                    onChange={(e) => setSpecialOffer(e.target.value)}
                  />
                </div>

                <div>
                  <Label>Verified Fee Notes (Only confirmed fees)</Label>
                  <Textarea
                    rows={2}
                    placeholder="$75 app fee, $175 admin fee, $25/mo trash..."
                    value={feeNotes}
                    onChange={(e) => setFeeNotes(e.target.value)}
                  />
                </div>

                <div>
                  <Label>Audit Note</Label>
                  <Input
                    placeholder="Spoke with leasing consultant..."
                    value={verNotes}
                    onChange={(e) => setVerNotes(e.target.value)}
                  />
                </div>

                <Button type="submit" className="w-full" disabled={verifying}>
                  {verifying ? "Recording Audit..." : "Stamp Verification Record"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Private Locator-Only Commission & Guest-Card Rules */}
          <Card className="border-slate-900/20">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">
                  Locator Commission &amp; Guest-Card Rules
                </CardTitle>
                <Badge variant="slate">Agents Only</Badge>
              </div>
              <CardDescription className="text-xs">
                Protected by RLS — never exposed on public Renter Concierge or shared reports.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveLocatorNotes} className="space-y-3">
                <div>
                  <Label>Management Company</Label>
                  <Input
                    placeholder="e.g. Greystar / Cortland / Bell Partners"
                    value={mgmtCompany}
                    onChange={(e) => setMgmtCompany(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <Label>Send (%)</Label>
                    <Input
                      type="number"
                      step="5"
                      placeholder="50"
                      value={sendPct}
                      onChange={(e) => setSendPct(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Escort (%)</Label>
                    <Input
                      type="number"
                      step="5"
                      placeholder="100"
                      value={escortPct}
                      onChange={(e) => setEscortPct(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Bonus ($)</Label>
                    <Input
                      type="number"
                      placeholder="0"
                      value={flatBonus}
                      onChange={(e) => setFlatBonus(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Min Income Multiplier</Label>
                    <Input
                      type="number"
                      step="0.1"
                      value={incomeMult}
                      onChange={(e) => setIncomeMult(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Min Credit Score</Label>
                    <Input
                      type="number"
                      placeholder="600"
                      value={minCreditScore}
                      onChange={(e) => setMinCreditScore(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <Label>Commission Payout Speed Rating</Label>
                  <Select
                    value={payoutSpeed}
                    onChange={(e) => setPayoutSpeed(e.target.value)}
                  >
                    <option value="">Not rated yet</option>
                    <option value="FAST_UNDER_30D">Fast (Under 30 Days)</option>
                    <option value="STANDARD_30_60D">Standard (30–60 Days)</option>
                    <option value="SLOW_60_90D">Slow (60–90 Days)</option>
                    <option value="DIFFICULT">Difficult / Needs Escalation</option>
                  </Select>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                  <p className="font-semibold text-slate-800">
                    Second-Chance &amp; Screening Guidelines
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptsBrokenLeases}
                      onChange={(e) => setAcceptsBrokenLeases(e.target.checked)}
                    />
                    Accepts Broken Leases
                  </label>
                  {acceptsBrokenLeases ? (
                    <Input
                      className="h-8 text-xs bg-white"
                      placeholder="Conditions (e.g. > 24 months or zero balance)..."
                      value={brokenLeaseCond}
                      onChange={(e) => setBrokenLeaseCond(e.target.value)}
                    />
                  ) : null}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptsEvictions}
                      onChange={(e) => setAcceptsEvictions(e.target.checked)}
                    />
                    Accepts Prior Evictions
                  </label>
                  {acceptsEvictions ? (
                    <Input
                      className="h-8 text-xs bg-white"
                      placeholder="Eviction conditions..."
                      value={evictionCond}
                      onChange={(e) => setEvictionCond(e.target.value)}
                    />
                  ) : null}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptsCriminal}
                      onChange={(e) => setAcceptsCriminal(e.target.checked)}
                    />
                    Case-by-Case Background Review
                  </label>
                  {acceptsCriminal ? (
                    <Input
                      className="h-8 text-xs bg-white"
                      placeholder="Background lookback conditions..."
                      value={criminalCond}
                      onChange={(e) => setCriminalCond(e.target.value)}
                    />
                  ) : null}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptsCoSigners}
                      onChange={(e) => setAcceptsCoSigners(e.target.checked)}
                    />
                    Accepts Guarantors / Co-Signers
                  </label>
                </div>
                <div>
                  <Label>Restricted Dog Breeds</Label>
                  <Input
                    placeholder="Pit Bull, Rottweiler, Doberman..."
                    value={restrictedBreeds}
                    onChange={(e) => setRestrictedBreeds(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Guest-Card Registration Instructions</Label>
                  <Textarea
                    rows={2}
                    placeholder="Submit guest card 24h before tour; renter must list locator on application..."
                    value={guestCardRules}
                    onChange={(e) => setGuestCardRules(e.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={savingLocatorNotes}
                >
                  {savingLocatorNotes
                    ? "Saving Commission Intel..."
                    : "Save Private Locator Rules"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Source & Verification History */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">
                Source & Verification Trail ({property.sources.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {property.sources.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No verification sources logged yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs space-y-2.5">
                  {property.sources.map((src) => (
                    <li key={src.id} className="pt-2.5 first:pt-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {src.source_name}
                        </span>
                        <VerificationBadge status={src.verification_status} />
                      </div>
                      <p className="text-slate-500">
                        {src.source_type} · Checked{" "}
                        {formatDateShort(src.last_checked_at)}
                      </p>
                      {src.verification_notes ? (
                        <p className="text-slate-700">
                          {src.verification_notes}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
