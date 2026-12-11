import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ForLocatorsPage() {
  const capabilities = [
    {
      title: "Private Multi-Tenant Client CRM",
      points: [
        "Pipeline tracking from New Lead through Shortlist Sent, Tour Scheduled, Applied, and Leased",
        "Row-Level Security ensures no other agent can ever view your clients, notes, or leads",
        "Archive safeguards prevent accidental client deletion",
      ],
    },
    {
      title: "DFW Property Verification Studio",
      points: [
        "Shared Dallas–Fort Worth property catalog eliminates redundant community setup",
        "Explicit VERIFIED (≤14d), NEEDS CONFIRMATION, and OUTDATED (>30d) badges",
        "Floor-plan pricing ranges, move-in specials, verified fee notes, and source attribution",
      ],
    },
    {
      title: "AI Locator & Follow-Up Desk",
      points: [
        "Extract structured search criteria from pasted DMs, texts, or call transcripts",
        "Deterministic Fair-Housing-compliant scoring with clear mismatch explanations",
        "One-click AI follow-up SMS/email drafting and mobile-friendly comparison reports",
      ],
    },
  ];

  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6 space-y-12">
        <div className="max-w-3xl space-y-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-blue-hover">
            For Independent Apartment Locators
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal sm:text-4xl">
            Stop stitching together spreadsheets, DMs, and stale rate sheets.
          </h1>
          <p className="text-base text-brand-slate leading-relaxed">
            Built specifically for licensed apartment locators starting in Dallas–Fort Worth who want faster research, cleaner client deliverables, and 24/7 lead intake without sacrificing accuracy.
          </p>
          <div className="pt-2">
            <Link
              href="/signup"
              className={buttonVariants({ variant: "default", size: "lg" })}
            >
              Launch Your Locator Workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {capabilities.map((cap) => (
            <Card key={cap.title}>
              <CardHeader>
                <CardTitle>{cap.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2.5 text-sm text-brand-slate">
                  {cap.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-brand-blue shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </PublicSiteShell>
  );
}
