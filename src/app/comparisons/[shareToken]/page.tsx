import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Building2,
  ExternalLink,
  Phone,
  Mail,
  CheckCircle2,
  AlertTriangle,
  MapPin,
} from "lucide-react";
import { getPublicComparisonByShareToken } from "@/lib/services/comparisons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, VerificationBadge } from "@/components/ui/primitives";
import { ComparisonFeedbackControls } from "@/components/public/comparison-feedback-controls";
import { TrecComplianceFooter } from "@/components/public/trec-compliance-footer";
import { formatCurrency, formatDateShort } from "@/lib/utils";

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
    <div className="min-h-screen bg-slate-50">
      {/* Agent-Branded Top Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-800 text-white">
              <Building2 className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                Curated Apartment Comparison Report
              </p>
              <h1 className="text-xl font-semibold text-slate-900">
                {report.title}
              </h1>
            </div>
          </div>

          {report.agent ? (
            <div className="text-xs sm:text-right text-slate-600">
              <p className="font-semibold text-slate-900">
                Prepared by {report.agent.full_name}
              </p>
              {report.agent.business_name ? (
                <p>{report.agent.business_name}</p>
              ) : null}
              <div className="mt-1 flex flex-wrap sm:justify-end gap-3">
                {report.agent.phone ? (
                  <a
                    href={`tel:${report.agent.phone}`}
                    className="inline-flex items-center gap-1 font-medium text-teal-800 hover:underline"
                  >
                    <Phone className="h-3 w-3" />
                    {report.agent.phone}
                  </a>
                ) : null}
                <a
                  href={`mailto:${report.agent.email}`}
                  className="inline-flex items-center gap-1 font-medium text-teal-800 hover:underline"
                >
                  <Mail className="h-3 w-3" />
                  {report.agent.email}
                </a>
              </div>
            </div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        {/* Accuracy & Non-Guaranteed Pricing Banner */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2 shadow-sm">
          {report.summary_note ? (
            <p className="text-sm text-slate-800 leading-relaxed">
              {report.summary_note}
            </p>
          ) : null}
          <p className="text-xs text-slate-500">
            <strong>Important Pricing Disclosure:</strong> Apartment base rents, specials, and unit availability change daily and are never guaranteed until confirmed by the property&apos;s leasing office at application. Incomplete fee schedules are never shown as confirmed totals.
          </p>
        </div>

        {/* Property Cards */}
        <div className="space-y-6">
          {report.items.map((item, idx) => {
            const p = item.property;
            const latestSource = p.sources[0];
            const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
              `${p.address}, ${p.city}, ${p.state} ${p.postal_code}`
            )}`;

            return (
              <Card key={item.id} className="overflow-hidden">
                <CardHeader className="border-b border-slate-100 bg-slate-50/60">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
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
                      <p className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-2">
                        <span>
                          {p.address}, {p.city}, {p.state} {p.postal_code}
                          {p.neighborhood ? ` · ${p.neighborhood}` : ""}
                        </span>
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-teal-800 hover:underline"
                        >
                          <MapPin className="h-3 w-3" />
                          Map
                        </a>
                        {p.website_url ? (
                          <a
                            href={p.website_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-teal-800 hover:underline"
                          >
                            Property Website
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                      </p>
                    </div>

                    <div className="sm:text-right">
                      <span className="text-[11px] uppercase tracking-wider text-slate-500 block">
                        Recorded Base Rent (Est.)
                      </span>
                      <span className="text-lg font-semibold text-slate-900 tabular-nums">
                        {p.min_rent !== null
                          ? `${formatCurrency(p.min_rent)} – ${formatCurrency(
                              p.max_rent ?? p.min_rent
                            )}/mo`
                          : "Confirm with Leasing"}
                      </span>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-5 sm:p-6 space-y-5">
                  {item.agent_notes ? (
                    <div className="rounded-lg border border-teal-800/20 bg-teal-50/70 p-3.5 text-sm text-teal-950">
                      <span className="font-semibold block text-xs uppercase tracking-wider text-teal-800 mb-1">
                        Locator&apos;s Personal Note
                      </span>
                      {item.agent_notes}
                    </div>
                  ) : null}

                  {/* Floor Plans */}
                  {p.floor_plans.length > 0 ? (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                        Recorded Floor Plans
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {p.floor_plans.map((fp) => (
                          <div
                            key={fp.id}
                            className="rounded-lg border border-slate-200 px-3 py-2 text-xs flex items-center justify-between"
                          >
                            <div>
                              <p className="font-semibold text-slate-900">
                                {fp.floor_plan_name}
                              </p>
                              <p className="text-slate-500">
                                {fp.bedrooms === 0
                                  ? "Studio"
                                  : `${fp.bedrooms} BR`}{" "}
                                / {fp.bathrooms} BA
                                {fp.square_feet ? ` · ${fp.square_feet} sf` : ""}
                              </p>
                            </div>
                            <div className="text-right tabular-nums">
                              <p className="font-semibold text-slate-900">
                                {formatCurrency(fp.pricing_min)}
                                {fp.pricing_max &&
                                fp.pricing_max !== fp.pricing_min
                                  ? `–${formatCurrency(fp.pricing_max)}`
                                  : ""}
                              </p>
                              <p className="text-[11px] text-slate-500">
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
                    <div className="rounded-lg bg-slate-50 p-3.5 space-y-1.5">
                      <p className="font-semibold text-slate-900">
                        Estimated Monthly & Move-In Fee Status
                      </p>
                      <p className="text-slate-700">
                        {item.estimated_monthly_note}
                      </p>
                      <p className="text-slate-600">
                        {item.verified_move_in_fees_note}
                      </p>
                      {p.active_special ? (
                        <p className="font-medium text-teal-900">
                          Special on record: {p.active_special}
                        </p>
                      ) : null}
                    </div>

                    <div className="rounded-lg bg-slate-50 p-3.5 space-y-1.5">
                      <p className="font-semibold text-slate-900">
                        Parking & Pet Policies
                      </p>
                      <p className="text-slate-700">
                        <strong>Parking:</strong>{" "}
                        {p.parking_information || "Confirm directly with community"}
                      </p>
                      <p className="text-slate-700">
                        <strong>Pets:</strong>{" "}
                        {p.pet_policy || "Confirm pet fee & breed policy with community"}
                      </p>
                    </div>
                  </div>

                  {/* Pros & Cons */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                    <div>
                      <p className="font-semibold text-emerald-900 flex items-center gap-1.5 mb-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                        Strengths & Highlights
                      </p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-700">
                        {item.pros.map((pro, i) => (
                          <li key={i}>{pro}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <p className="font-semibold text-amber-900 flex items-center gap-1.5 mb-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                        Considerations & Verification Caveats
                      </p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-700">
                        {item.cons.map((con, i) => (
                          <li key={i}>{con}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Amenities & Source Attribution Footer */}
                  <div className="pt-3 border-t border-slate-100 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap gap-1.5">
                      {p.amenities.map((a) => (
                        <Badge key={a} variant="default">
                          {a}
                        </Badge>
                      ))}
                    </div>

                    <div className="text-[11px] text-slate-500 shrink-0">
                      Last verified:{" "}
                      {p.last_verified_at
                        ? formatDateShort(p.last_verified_at)
                        : "Unconfirmed"}
                      {latestSource ? ` (${latestSource.source_name})` : ""}
                      {latestSource?.source_url ? (
                        <>
                          {" · "}
                          <a
                            href={latestSource.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-teal-800 hover:underline"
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
          <Card className="border-teal-800/20 bg-teal-50/50">
            <CardContent className="p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Ready to tour any of these communities?
                </p>
                <p className="text-xs text-slate-600">
                  Connect with {report.agent.full_name} to re-verify today&apos;s exact unit pricing and schedule tours at zero cost to you.
                </p>
              </div>
              <Link
                href={`/search/${report.agent.agent_slug}`}
                className="inline-flex items-center justify-center rounded-lg bg-teal-800 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-900"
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
