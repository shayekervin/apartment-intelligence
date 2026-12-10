import React from "react";
import { PublicSiteShell } from "@/components/public/site-shell";

export default function TermsPlaceholderPage() {
  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 space-y-6">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <strong>LEGAL REVIEW REQUIRED (PLACEHOLDER):</strong> These Terms of Service are an MVP placeholder and must be reviewed and approved by legal counsel and brokerage compliance prior to production launch.
        </div>

        <h1 className="text-3xl font-semibold text-slate-900">
          Terms of Service (Draft Placeholder)
        </h1>

        <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-semibold text-slate-900">
            1. Non-Guaranteed Apartment Pricing &amp; Availability
          </h2>
          <p>
            All apartment pricing, floor-plan dimensions, move-in specials, fees, and availability statuses displayed on the platform or in shared comparison reports represent recorded informational snapshots and are never guaranteed offers. Rates and availability must be confirmed directly with the apartment community&apos;s leasing office prior to application.
          </p>
          <h2 className="text-base font-semibold text-slate-900">
            2. Locator Professional Responsibility &amp; Fair Housing
          </h2>
          <p>
            Subscribing apartment locators remain responsible for maintaining required real estate licensure (e.g., TREC compliance in Texas), verifying property information prior to client representation, and adhering strictly to Federal, State, and Local Fair Housing laws.
          </p>
          <h2 className="text-base font-semibold text-slate-900">
            3. Data Rights &amp; Authorized Sources
          </h2>
          <p>
            Users may only enter property information obtained from authorized sources (such as direct leasing office confirmation, official property materials, on-site tours, or licensed inventory feeds) and may not scrape restricted websites or bypass access controls.
          </p>
        </div>
      </div>
    </PublicSiteShell>
  );
}
