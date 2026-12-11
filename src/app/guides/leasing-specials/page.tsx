import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { NetEffectiveRentCalculator } from "@/components/public/net-effective-rent-calculator";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const TIPS = [
  {
    title: "Upfront Concessions vs. Self-Prorating",
    body: "Most communities apply '4 weeks free' to your first or second month rather than lowering every invoice automatically. If you want a consistent monthly budget, set the saved money aside and draw from it evenly across the lease.",
  },
  {
    title: "Always Check Renewal Sticker Shock",
    body: "When your initial lease expires, renewal increases are almost always calculated off the base rent — not the discounted net effective rent. Verify that the base rate still fits your long-term comfort zone.",
  },
  {
    title: "Compare 12-Month vs. 15-Month Terms",
    body: "Sometimes a 14- or 15-month lease unlocks an extra free week or lower base rate. Run both options through the calculator above to see which term actually saves more per month.",
  },
  {
    title: "Watch the Look-&-Lease Window",
    body: "Bonus credits (like $500 off or waived admin fees) often expire 48–72 hours after your first tour. Ask your locator to confirm exact eligibility rules before visiting.",
  },
];

export default function LeasingSpecialsGuidePage() {
  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 space-y-10">
        <div className="space-y-3">
          <Badge variant="blue" className="rounded-full px-3 py-0.5">
            Renter Guide
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal sm:text-4xl">
            How Apartment Leasing Specials Work
          </h1>
          <p className="text-base text-brand-slate leading-relaxed max-w-2xl">
            Understand the difference between base rent and net effective rent — and calculate your real monthly savings before signing a lease.
          </p>
        </div>

        <NetEffectiveRentCalculator />

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {TIPS.map((tip) => (
            <Card key={tip.title}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-start gap-2">
                  <Sparkles className="h-4 w-4 text-brand-blue shrink-0 mt-0.5" />
                  {tip.title}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-brand-slate leading-relaxed">
                {tip.body}
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className="border-border bg-brand-gray/45">
          <CardContent className="p-5 flex items-start gap-3 text-xs text-brand-slate">
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
            <p>
              <strong className="text-brand-charcoal">Important Disclosure:</strong>{" "}
              Leasing specials, free-rent weeks, and look-and-lease credits change daily and are subject to minimum lease terms, unit selection, and leasing office confirmation at application.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-6 shadow-subtle">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-brand-charcoal">
              Continue reading renter guides
            </p>
            <div className="flex flex-wrap gap-4 text-xs font-medium text-brand-blue-hover">
              <Link href="/guides/move-in-checklist" className="hover:underline">
                Move-In Checklist →
              </Link>
              <Link href="/guides/total-rent-budget" className="hover:underline">
                Total Monthly Rent Budget →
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
