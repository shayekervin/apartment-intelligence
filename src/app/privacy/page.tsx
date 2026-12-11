import React from "react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { StatusBanner } from "@/components/ui/workspace-primitives";

export default function PrivacyPlaceholderPage() {
  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 space-y-6">
        <StatusBanner variant="warning">
          <strong>LEGAL REVIEW REQUIRED (PLACEHOLDER):</strong> This document is an MVP operational placeholder and requires review and finalization by qualified legal counsel prior to commercial launch.
        </StatusBanner>

        <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal">
          Privacy Policy (Draft Placeholder)
        </h1>

        <div className="space-y-4 text-sm text-brand-slate leading-relaxed">
          <p>
            Project Apartment Intelligence collects account registration details from subscribing apartment locators and housing search inputs from prospective renters using agent-branded concierge links.
          </p>
          <h2 className="text-base font-semibold text-brand-charcoal">
            1. Renter Consent &amp; Data Isolation
          </h2>
          <p>
            Renters may explore initial conversational apartment recommendations without creating an account. Personal contact information (name, email, phone) is stored in a locator&apos;s private CRM workspace only after the renter checks an explicit consent box authorizing follow-up regarding apartment matches and tours.
          </p>
          <h2 className="text-base font-semibold text-brand-charcoal">
            2. Multi-Tenant Access Controls
          </h2>
          <p>
            Each subscribing apartment locator&apos;s client records, notes, searches, and leads are isolated via PostgreSQL Row Level Security.
          </p>
          <h2 className="text-base font-semibold text-brand-charcoal">
            3. AI Processing Disclosure
          </h2>
          <p>
            Conversational intake messages are processed to extract structured housing preferences (such as city, commute, budget, bedrooms, and amenities) and match against recorded apartment communities.
          </p>
        </div>
      </div>
    </PublicSiteShell>
  );
}
