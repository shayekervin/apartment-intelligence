import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
  FileSpreadsheet,
  Building,
} from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export default function HomePage() {
  return (
    <PublicSiteShell>
      {/* Hero Section */}
      <section className="border-b border-border bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-3xl space-y-6">
            <Badge variant="blue" className="rounded-full px-3 py-1">
              Dallas–Fort Worth Apartment Locating OS
            </Badge>
            <h1 className="text-4xl font-semibold tracking-tight text-brand-charcoal sm:text-5xl leading-[1.12]">
              Give one independent locator the operational reach of an entire brokerage.
            </h1>
            <p className="text-lg text-brand-slate leading-relaxed">
              Project Apartment Intelligence pairs a private locator CRM and verified Dallas–Fort Worth property database with an agent-branded AI Renter Concierge — turning unstructured renter conversations into accurate, transparent apartment shortlists.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/signup"
                className={cn(
                  buttonVariants({ variant: "default", size: "lg" })
                )}
              >
                Start Locator Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/how-it-works"
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" })
                )}
              >
                See How It Works
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Core Pillars */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader>
              <Sparkles className="h-6 w-6 text-brand-blue mb-1" />
              <CardTitle>Conversational Intake</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-brand-slate leading-relaxed">
              Renters describe commute, budget, bedrooms, pets, and parking in plain English on your branded link without creating an account upfront.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <Building className="h-6 w-6 text-brand-blue mb-1" />
              <CardTitle>Verified DFW Inventory</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-brand-slate leading-relaxed">
              Every community displays an explicit <strong className="text-brand-charcoal">VERIFIED</strong>, <strong className="text-brand-charcoal">NEEDS CONFIRMATION</strong>, or <strong className="text-brand-charcoal">OUTDATED</strong> status tied to real source timestamps.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <FileSpreadsheet className="h-6 w-6 text-brand-blue mb-1" />
              <CardTitle>Shareable Reports</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-brand-slate leading-relaxed">
              Send mobile-friendly apartment comparison reports with floor plans, verified fee disclosures, pros &amp; cons, and your personal locator notes.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <ShieldCheck className="h-6 w-6 text-brand-blue mb-1" />
              <CardTitle>Tenant-Isolated CRM</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-brand-slate leading-relaxed">
              PostgreSQL Row Level Security isolates your leads, client notes, searches, tours, and follow-up tasks while sharing market property intelligence.
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Human + AI Philosophy */}
      <section className="border-t border-border bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center">
          <div className="space-y-4">
            <h2 className="text-2xl font-semibold tracking-tight text-brand-charcoal sm:text-3xl">
              More intelligent locating, without making it less human.
            </h2>
            <p className="type-body text-brand-slate leading-relaxed">
              Generic AI chatbots hallucinate apartment prices and ignore daily leasing concessions. Our platform grounds every match strictly in recorded database facts and keeps the licensed locator in control of rate verification, guest-card registration, and the client relationship.
            </p>
            <ul className="space-y-2.5 text-sm text-brand-charcoal pt-2">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                Zero fabricated pricing, unit availability, or move-in fee totals
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                Deterministic Fair-Housing-compliant apartment matching
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                Explicit renter AI disclosure and consent tracking on every lead
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-border bg-brand-gray/55 p-6 space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-blue-hover">
              Example Renter Intake → Structured Match
            </p>
            <div className="rounded-lg bg-white border border-border p-4 text-sm text-brand-charcoal shadow-subtle">
              &ldquo;I&rsquo;m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym.&rdquo;
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg bg-white border border-border p-3">
                <span className="text-muted-foreground block">City &amp; Commute</span>
                <strong className="text-brand-charcoal">Dallas · Downtown Dallas</strong>
              </div>
              <div className="rounded-lg bg-white border border-border p-3">
                <span className="text-muted-foreground block">Layout &amp; Max Budget</span>
                <strong className="text-brand-charcoal">1 Bedroom · $1,500/mo</strong>
              </div>
              <div className="rounded-lg bg-white border border-border p-3">
                <span className="text-muted-foreground block">Parking &amp; Amenities</span>
                <strong className="text-brand-charcoal">Covered · Gym</strong>
              </div>
              <div className="rounded-lg bg-white border border-border p-3">
                <span className="text-muted-foreground block">Move-In Target</span>
                <strong className="text-brand-charcoal">February</strong>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicSiteShell>
  );
}
