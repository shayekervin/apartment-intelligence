import { GroundedValue } from "@/components/ui/grounded-value";
import {
  ComparisonUpdatedNotice,
  StrengthsHighlightsSection,
} from "@/components/ui/match-rationale";
import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Building2,
  ExternalLink,
  Phone,
  Mail,
  AlertTriangle,
  MapPin,
} from "lucide-react";
import { getPublicComparisonByShareToken } from "@/lib/services/comparisons";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, VerificationBadge } from "@/components/ui/primitives";
import { SkipToContentLink } from "@/components/ui/workspace-primitives";
import { ComparisonFeedbackControls } from "@/components/public/comparison-feedback-controls";
import { TrecComplianceFooter } from "@/components/public/trec-compliance-footer";
import { formatDateShort, safeExternalUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function PublicComparisonReportPage({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;
  const report = await getPublicComparisonByShareToken(shareToken);
  if (!report) {
    notFound();
  }

  return (
    <div className="min-h-screen bg-background text-brand-charcoal flex flex-col">
      <SkipToContentLink />

      {/* Agent-Branded Top Header */}
      <header className="border-b border-border bg-white">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-blue text-white">
              <Building2 className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-blue-hover">
                Curated Apartment Comparison Report
              </p>
              <h1 className="text-xl font-semibold tracking-tight text-brand-charcoal">
                {report.title}
              </h1>
            </div>
          </div>

          {report.agent ? (
            <div className="text-xs sm:text-right text-brand-slate">
              <p className="font-semibold text-brand-charcoal">
                Prepared by {report.agent.full_name}
              </p>
              {report.agent.business_name ? (
                <p>{report.agent.business_name}</p>
              ) : null}
              <div className="mt-1 flex flex-wrap sm:justify-end gap-3">
                {report.agent.phone ? (
                  <a
                    href={`tel:${report.agent.phone}`}
                    className="inline-flex items-center gap-1 font-medium text-brand-blue-hover hover:underline"
                  >
                    <Phone className="h-3 w-3" />
                    {report.agent.phone}
                  </a>
                ) : null}
                <a
                  href={`mailto:${report.agent.email}`}
                  className="inline-flex items-center gap-1 font-medium text-brand-blue-hover hover:underline"
                >
                  <Mail className="h-3 w-3" />
                  {report.agent.email}
                </a>
              </div>
            </div>
          ) : null}
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 space-y-6"
      >
        {/* Accuracy & Non-Guaranteed Pricing Banner */}
        <div className="rounded-xl border border-border bg-white p-4 sm:p-5 space-y-2 shadow-subtle">
          {report.summary_note ? (
            <p className="text-sm text-brand-charcoal leading-relaxed">
              {report.summary_note}
            </p>
          ) : null}
          <p className="type-supporting">
            <strong className="text-brand-charcoal">
              Important Pricing Disclosure:
            </strong>{" "}
            Apartment base rents, specials, and unit availability change daily and are never guaranteed until confirmed by the property&apos;s leasing office at application. Incomplete fee schedules are never shown as confirmed totals.
          </p>
        </div>

        {report.has_updates_since_shared ? (
          <ComparisonUpdatedNotice scope="report" />
        ) : null}

        {/* Property Cards */}
        <div className="space-y-6">
          {report.items.map((item, idx) => {
            const p = item.property;
            const verificationDate = getAuthoritativeVerificationDate(p.sources);
            const latestSource = p.sources.find(source =>
              source.verification_status === "VERIFIED" && verificationDate !== null &&
              new Date(source.last_checked_at).getTime() === Date.parse(verificationDate)
            );
            const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
              `${p.address}, ${p.city}, ${p.state} ${p.postal_code}`
            )}`;

            return (
              <Card key={item.id} className="overflow-hidden">
                <CardHeader className="border-b border-border bg-brand-gray/45">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-charcoal text-xs font-semibold text-white">
                          {idx + 1}
                        </span>
                        <CardTitle className="text-lg">
                          {p.property_name}
                        </CardTitle>
                        <VerificationBadge
                          status={p.effective_verification_status}
                          daysSinceVerified={p.days_since_verified}
                        />
                      </div>
                      <p className="mt-1 text-xs text-brand-slate flex flex-wrap items-center gap-2">
                        <span>
                          {p.address}, {p.city}, {p.state} {p.postal_code}
                          {p.neighborhood ? ` · ${p.neighborhood}` : ""}
                        </span>
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
                        >
                          <MapPin className="h-3 w-3" />
                          Map
                        </a>
                        {safeExternalUrl(p.website_url) ? (
                          <a
                            href={safeExternalUrl(p.website_url)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
                          >
                            Property Website
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                      </p>
                    </div>

                    <div className="sm:text-right">
                      <span className="text-lg font-semibold text-brand-charcoal tabular-nums">
                        <GroundedValue value={p.min_rent} max={p.max_rent} verifiedAt={verificationDate} label="base rent" />
                      </span>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-5 sm:p-6 space-y-5">
                  {item.updated_since_shared ? (
                    <ComparisonUpdatedNotice
                      scope="card"
                      updatedFields={item.updated_fields}
                    />
                  ) : null}

                  {item.agent_notes ? (
                    <div className="rounded-lg border border-brand-blue-border bg-brand-blue-subtle p-3.5 text-sm text-brand-charcoal">
                      <span className="font-semibold block text-xs uppercase tracking-wider text-brand-blue-hover mb-1">
                        Locator&apos;s Personal Note
                      </span>
                      {item.agent_notes}
                    </div>
                  ) : null}

                  {/* Floor Plans */}
                  {p.floor_plans.length > 0 ? (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                        Recorded Floor Plans
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {p.floor_plans.map((fp) => (
                          <div
                            key={fp.id}
                            className="rounded-lg border border-border px-3 py-2 text-xs flex items-center justify-between gap-2"
                          >
                            <div>
                              <p className="font-semibold text-brand-charcoal">
                                {fp.floor_plan_name}
                              </p>
                              <p className="text-muted-foreground">
                                {fp.bedrooms === 0
                                  ? "Studio"
                                  : `${fp.bedrooms} BR`}{" "}
                                / {fp.bathrooms} BA
                                {fp.square_feet ? ` · ${fp.square_feet} sf` : ""}
                              </p>
                            </div>
                            <div className="text-right tabular-nums">
                              <p className="font-semibold text-brand-charcoal">
                                <GroundedValue value={fp.pricing_min} max={fp.pricing_max} verifiedAt={verificationDate} />
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {fp.availability_status}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Cost & Policy Grid */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                    <div className="rounded-lg border border-border/60 bg-brand-gray/45 p-3.5 space-y-1.5">
                      <p className="font-semibold text-brand-charcoal">
                        Estimated Monthly &amp; Move-In Fee Status
                      </p>
                      <p className="text-brand-charcoal">
                        {item.estimated_monthly_note}
                      </p>
                      <p className="text-brand-slate">
                        {item.verified_move_in_fees_note}
                      </p>
                      {p.active_special ? (
                        <p className="font-medium text-brand-blue-hover">
                          Special on record: {p.active_special}
                        </p>
                      ) : null}
                    </div>

                    <div className="rounded-lg border border-border/60 bg-brand-gray/45 p-3.5 space-y-1.5">
                      <p className="font-semibold text-brand-charcoal">
                        Parking &amp; Pet Policies
                      </p>
                      <p className="text-brand-charcoal">
                        <strong>Parking:</strong>{" "}
                        {p.parking_information || "Confirm directly with community"}
                      </p>
                      <p className="text-brand-charcoal">
                        <strong>Pets:</strong>{" "}
                        {p.pet_policy || "Confirm pet fee & breed policy with community"}
                      </p>
                    </div>
                  </div>

                  {/* Pros & Cons */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                    <StrengthsHighlightsSection items={item.pros} />

                    <div>
                      <p className="font-semibold text-amber-900 flex items-center gap-1.5 mb-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                        Considerations &amp; Verification Caveats
                      </p>
                      {item.cons.length > 0 ? (
                        <ul className="list-disc pl-4 space-y-1 text-brand-slate">
                          {item.cons.map((con, i) => (
                            <li key={i}>{con}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-brand-slate">
                          No record gaps flagged when shared.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Amenities & Source Attribution Footer */}
                  <div className="pt-3 border-t border-border/70 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap gap-1.5">
                      {p.amenities.length > 0 ? (
                        p.amenities.map((a) => (
                          <Badge key={a} variant="default">
                            {a}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No recorded amenities on file
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-muted-foreground shrink-0">
                      Last verified:{" "}
                      {verificationDate
                        ? formatDateShort(verificationDate)
                        : "Unconfirmed"}
                      {latestSource ? ` (${latestSource.source_name})` : ""}
                      {safeExternalUrl(latestSource?.source_url) ? (
                        <>
                          {" · "}
                          <a
                            href={safeExternalUrl(latestSource?.source_url)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-brand-blue-hover hover:underline"
                          >
                            Source Link
                          </a>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Interactive Renter Feedback Controls */}
                  <ComparisonFeedbackControls
                    shareToken={report.share_token}
                    comparisonPropertyId={item.id}
                    initialReaction={item.renter_reaction}
                    initialComment={item.renter_comment}
                  />
                </CardContent>
              </Card>
            );
          })}
        </div>

        {report.agent ? (
          <Card className="border-brand-blue-border bg-brand-blue-subtle/60">
            <CardContent className="p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-brand-charcoal">
                  Ready to tour any of these communities?
                </p>
                <p className="type-supporting mt-0.5">
                  Connect with {report.agent.full_name} to re-verify today&apos;s exact unit pricing and schedule tours at zero cost to you.
                </p>
              </div>
              <Link
                href={`/search/${report.agent.agent_slug}`}
                className={buttonVariants({ variant: "default", size: "sm" })}
              >
                Request Tours via Concierge
              </Link>
            </CardContent>
          </Card>
        ) : null}
      </main>
      <TrecComplianceFooter agent={report.agent} />
    </div>
  );
}
