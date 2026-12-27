"use client";

import {tourLabel} from "@/lib/tour-time";
import React, { useState } from "react";
import {
  Building2,
  CalendarClock,
  ExternalLink,
  Mail,
  MapPin,
  Phone,
  Star,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Label, Textarea } from "@/components/ui/primitives";
import { SkipToContentLink, StatusBanner } from "@/components/ui/workspace-primitives";
import { TrecComplianceFooter } from "@/components/public/trec-compliance-footer";
import { cn, safeExternalUrl } from "@/lib/utils";
import type { PublicTourPassport } from "@/types/domain";

export function TourPassportClient({
  initialPassport,
}: {
  initialPassport: PublicTourPassport;
}) {
  const [passport, setPassport] = useState(initialPassport);
  const [rating, setRating] = useState<number>(
    initialPassport.post_tour_rating ?? 0
  );
  const [feedback, setFeedback] = useState(
    initialPassport.post_tour_feedback ?? ""
  );
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${passport.property.address}, ${passport.property.city}, ${passport.property.state} ${passport.property.postal_code}`
  )}`;

  async function submitUpdate(payload: {
    post_tour_rating?: number | null;
    post_tour_feedback?: string | null;
  }) {
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/tours/${passport.passport_token}/passport`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to save tour update.");
      } else if (data.passport) {
        setPassport(data.passport);
        setStatusMsg("Feedback saved for your locator.");
        setTimeout(() => setStatusMsg(null), 3000);
      }
    } catch {
      setError("Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-brand-charcoal flex flex-col">
      <SkipToContentLink />

      <header className="border-b border-border bg-white/95 backdrop-blur sticky top-0 z-10">
        <div className="mx-auto max-w-2xl px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-blue text-white">
              <Building2 className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-blue-hover">
                Mobile Tour Passport
              </p>
              <h1 className="text-base font-semibold text-brand-charcoal break-words">
                {passport.client_first_name}’s tour
              </h1>
            </div>
          </div>
          <Badge variant="blue" className="shrink-0">
            {passport.status}
          </Badge>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-2xl flex-1 px-4 py-6 space-y-5"
      >
        {statusMsg ? (
          <StatusBanner variant="success">{statusMsg}</StatusBanner>
        ) : null}
        {error ? (
          <StatusBanner variant="error">{error}</StatusBanner>
        ) : null}

        {passport.status === "REQUESTED" && (
          <StatusBanner variant="info">This is a requested date. Wait for your locator to confirm the appointment before traveling.</StatusBanner>
        )}
        {passport.status === "CANCELLED" && (
          <StatusBanner variant="info">This visit was canceled. Contact your locator for a new date.</StatusBanner>
        )}

        {/* Community & Appointment Details */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">
              {passport.property.property_name}
            </CardTitle>
            <CardDescription className="flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-brand-blue" />

              <strong className="text-brand-charcoal">
                {tourLabel(passport)}
              </strong>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-brand-slate">
            <p>
              <strong className="text-brand-charcoal">Address:</strong>{" "}
              {passport.property.address}, {passport.property.city},{" "}
              {passport.property.state} {passport.property.postal_code}
              {passport.property.neighborhood
                ? ` (${passport.property.neighborhood})`
                : ""}
            </p>
            {passport.property.phone ? (
              <p>
                <strong className="text-brand-charcoal">Leasing Phone:</strong>{" "}
                {passport.property.phone}
              </p>
            ) : null}
            {passport.property.parking_information ? (
              <p>
                <strong className="text-brand-charcoal">
                  Visitor / Resident Parking:
                </strong>{" "}
                {passport.property.parking_information}
              </p>
            ) : null}
            {passport.notes ? (
              <div className="rounded-lg border border-border bg-brand-gray/45 p-3">
                <span className="font-semibold text-brand-charcoal block mb-0.5">
                  Showing Notes from {passport.agent.full_name}
                </span>
                {passport.notes}
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 pt-2">
              <a
                href={mapsUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <MapPin className="h-3.5 w-3.5 text-brand-blue" />
                Open Directions
              </a>
              {safeExternalUrl(passport.property.website_url) ? (
                <a
                  href={safeExternalUrl(passport.property.website_url)}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Official Site
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
              {passport.agent.phone ? (
                <a
                  href={`tel:${passport.agent.phone}`}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "text-brand-blue-hover"
                  )}
                >
                  <Phone className="h-3.5 w-3.5" />
                  Call/Text {passport.agent.full_name.split(" ")[0]}
                </a>
              ) : null}
              <a
                href={`mailto:${passport.agent.email}`}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "text-brand-blue-hover"
                )}
              >
                <Mail className="h-3.5 w-3.5" />
                Email Locator
              </a>
            </div>
          </CardContent>
        </Card>

        {passport.status === "COMPLETED" && <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              How Did the Tour Go?
            </CardTitle>
            <CardDescription>
              Share quick impressions right after your visit so {passport.agent.full_name} can refine your shortlist or check unit availability.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Tour rating"
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-pressed={rating >= star}
                  onClick={() => setRating(star)}
                  className={`rounded-lg border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
                    rating >= star
                      ? "border-amber-400 bg-amber-50 text-amber-500"
                      : "border-border bg-white text-brand-slate/45 hover:text-amber-500"
                  }`}
                  aria-label={`Rate ${star} out of 5`}
                >
                  <Star className="h-5 w-5 fill-current" />
                </button>
              ))}
              {rating > 0 ? (
                <span className="text-xs font-semibold text-brand-charcoal ml-1 tabular-nums">
                  {rating}/5
                </span>
              ) : null}
            </div>

            <div>
              <Label htmlFor="tp_fb">Tour Impressions</Label>
              <Textarea
                id="tp_fb"
                maxLength={1000}
                rows={3}
                placeholder="Loved the courtyard light and garage access; asking about top-floor availability..."
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
              />
            </div>

            <Button
              type="button"
              disabled={saving || (rating === 0 && !feedback.trim())}
              onClick={() =>
                submitUpdate({
                  post_tour_rating: rating > 0 ? rating : null,
                  post_tour_feedback: feedback.trim() || null,
                })
              }
            >
              {saving ? "Sending..." : "Save Post-Tour Feedback"}
            </Button>
          </CardContent>
        </Card>}
      </main>
      <TrecComplianceFooter agent={passport.agent} />
    </div>
  );
}
