import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export default function HowItWorksPage() {
  const steps = [
    {
      step: "01",
      title: "Share Your Branded Renter Concierge Link",
      body: "Every locator receives a dedicated /search/[your-slug] page. Share it on social profiles, texts, or email signatures so renters can start searching immediately without creating an account.",
    },
    {
      step: "02",
      title: "Conversational Intake & Structured Extraction",
      body: "Renters describe their commute, budget, bedrooms, pets, and move-in month naturally. The AI extracts structured preferences and asks at most 1–2 concise follow-up questions.",
    },
    {
      step: "03",
      title: "Deterministic Matching & Verification Audit",
      body: "Our engine evaluates shared Dallas–Fort Worth property records across budget, geography, floor plans, parking, pets, and amenities — flagging any unconfirmed or outdated rates.",
    },
    {
      step: "04",
      title: "Curated Comparison Reports & Tours",
      body: "When a renter opts in with explicit consent, their profile, preferences, and shortlist appear in your private CRM so you can verify live pricing, send a comparison report, and book tours.",
    },
  ];

  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6 space-y-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-blue-hover">
            Product Workflow
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal sm:text-4xl">
            How Apartment Intelligence connects locators and renters
          </h1>
          <p className="text-base text-brand-slate leading-relaxed">
            Two connected experiences — an operational SaaS workspace for independent locators and a zero-friction AI concierge for renters — powered by one verified property database.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {steps.map((s) => (
            <Card key={s.step}>
              <CardHeader>
                <span className="text-xs font-mono font-semibold text-brand-blue-hover">
                  STEP {s.step}
                </span>
                <CardTitle className="text-lg">{s.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-brand-slate leading-relaxed">
                {s.body}
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-white p-6 sm:p-8 shadow-subtle flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-brand-charcoal">
              Ready to test the full workflow end to end?
            </h2>
            <p className="text-sm text-brand-slate mt-0.5">
              Create an independent locator account in seconds and open your live Renter Concierge link.
            </p>
          </div>
          <Link
            href="/signup"
            className={cn(
              buttonVariants({ variant: "default", size: "lg" }),
              "shrink-0"
            )}
          >
            Create Workspace
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </PublicSiteShell>
  );
}
