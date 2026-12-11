import React from "react";
import Link from "next/link";
import { ArrowRight, DollarSign, Receipt, Zap } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const COST_BUCKETS = [
  {
    title: "Upfront Move-In Costs (One-Time)",
    icon: Receipt,
    rows: [
      { label: "Application fee", note: "Typically per adult applicant; non-refundable." },
      { label: "Admin / holding fee", note: "Locks the unit off the market while screening runs." },
      { label: "Security deposit", note: "Varies by credit approval; ask if refundable or surety bond." },
      { label: "Prorated first month's rent", note: "Calculated from your move-in date to month-end." },
      { label: "Movers & utility setup", note: "Elevator reservation deposit, internet activation, and supplies." },
    ],
  },
  {
    title: "Fixed Community Add-Ons (Monthly)",
    icon: DollarSign,
    rows: [
      { label: "Valet trash & pest control", note: "Commonly mandatory even if you don't use it daily." },
      { label: "Package locker / tech package", note: "Some properties bundle smart locks, Wi-Fi, or Fetch." },
      { label: "Parking & storage", note: "Unassigned vs. reserved garage spaces, EV spots, or storage units." },
      { label: "Pet rent", note: "Charged monthly per pet in addition to any upfront pet fee." },
    ],
  },
  {
    title: "Variable Utilities & Protection (Monthly)",
    icon: Zap,
    rows: [
      { label: "Electricity (Texas deregulated market)", note: "Compare kWh rates by usage tier and contract length." },
      { label: "Water, sewer & gas", note: "Often sub-metered or allocated based on occupancy and square footage." },
      { label: "Home internet", note: "Confirm which fiber/cable providers serve the exact building." },
      { label: "Renters insurance", note: "Usually required for lease compliance (liability + personal property)." },
    ],
  },
];

export default function TotalRentBudgetGuidePage() {
  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 space-y-10">
        <div className="space-y-3">
          <Badge variant="blue" className="rounded-full px-3 py-0.5">
            Renter Guide
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal sm:text-4xl">
            Building a Total Monthly Rent Budget
          </h1>
          <p className="text-base text-brand-slate leading-relaxed max-w-2xl">
            Base rent is only part of what you pay each month. Use this framework to compare communities apples-to-apples based on your true all-in monthly cost.
          </p>
        </div>

        <div className="rounded-xl border border-brand-blue-border bg-brand-blue-subtle/60 p-5 text-sm text-brand-charcoal">
          <strong>Pro tip:</strong> When comparing two apartments with the same base rent, always ask the leasing office for a written <em>total monthly fee sheet</em> (base rent + mandatory add-ons + average utilities). Two properties with identical base rents can differ by $150–$250/month once fees are included.
        </div>

        <div className="space-y-6">
          {COST_BUCKETS.map((bucket) => {
            const Icon = bucket.icon;
            return (
              <Card key={bucket.title}>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Icon className="h-5 w-5 text-brand-blue shrink-0" />
                    {bucket.title}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="divide-y divide-border text-sm">
                    {bucket.rows.map((row) => (
                      <div
                        key={row.label}
                        className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                      >
                        <dt className="font-semibold text-brand-charcoal">
                          {row.label}
                        </dt>
                        <dd className="text-xs sm:text-sm text-brand-slate sm:text-right">
                          {row.note}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-6 shadow-subtle">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-brand-charcoal">
              Continue reading renter guides
            </p>
            <div className="flex flex-wrap gap-4 text-xs font-medium text-brand-blue-hover">
              <Link href="/guides/leasing-specials" className="hover:underline">
                Net Effective Rent Calculator →
              </Link>
              <Link href="/guides/move-in-checklist" className="hover:underline">
                Move-In Checklist →
              </Link>
            </div>
          </div>
          <Link
            href="/how-it-works"
            className={cn(buttonVariants({ variant: "default", size: "sm" }))}
          >
            How Apartment Intelligence Works
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </PublicSiteShell>
  );
}
