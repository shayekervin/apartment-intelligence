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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function HomePage() {
  return (
    <PublicSiteShell>
      {/* Hero Section */}
      <section className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-3xl space-y-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-800/20 bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">
              Dallas–Fort Worth Apartment Locating OS
            </span>
            <h1 className="text-4xl font-semibold tracking-tight text-slate-950 sm:text-5xl leading-[1.12]">
              Give one independent locator the operational reach of an entire brokerage.
            </h1>
            <p className="text-lg text-slate-600 leading-relaxed">
              Project Apartment Intelligence pairs a private locator CRM and verified Dallas–Fort Worth property database with an agent-branded AI Renter Concierge — turning unstructured renter conversations into accurate, transparent apartment shortlists.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/signup"
                className="inline-flex items-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-900 shadow-sm"
              >
                Start Locator Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/how-it-works"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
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
              <Sparkles className="h-6 w-6 text-teal-800 mb-1" />
              <CardTitle>Conversational Intake</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-slate-600">
              Renters describe commute, budget, bedrooms, pets, and parking in plain English on your branded link without creating an account upfront.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <Building className="h-6 w-6 text-teal-800 mb-1" />
              <CardTitle>Verified DFW Inventory</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-slate-600">
              Every community displays an explicit <strong>VERIFIED</strong>, <strong>NEEDS CONFIRMATION</strong>, or <strong>OUTDATED</strong> status tied to real source timestamps.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <FileSpreadsheet className="h-6 w-6 text-teal-800 mb-1" />
              <CardTitle>Shareable Reports</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-slate-600">
              Send mobile-friendly apartment comparison reports with floor plans, verified fee disclosures, pros &amp; cons, and your personal locator notes.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <ShieldCheck className="h-6 w-6 text-teal-800 mb-1" />
              <CardTitle>Tenant-Isolated CRM</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-slate-600">
              PostgreSQL Row Level Security isolates your leads, client notes, searches, tours, and follow-up tasks while sharing market property intelligence.
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Human + AI Philosophy */}
      <section className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center">
          <div className="space-y-4">
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              More intelligent locating, without making it less human.
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Generic AI chatbots hallucinate apartment prices and ignore daily leasing concessions. Our platform grounds every match strictly in recorded database facts and keeps the licensed locator in control of rate verification, guest-card registration, and the client relationship.
            </p>
            <ul className="space-y-2.5 text-sm text-slate-700 pt-2">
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

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              Example Renter Intake → Structured Match
            </p>
            <div className="rounded-xl bg-white border border-slate-200 p-4 text-sm text-slate-800">
              &ldquo;I&rsquo;m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym.&rdquo;
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg bg-white border border-slate-200 p-2.5">
                <span className="text-slate-500 block">City &amp; Commute</span>
                <strong className="text-slate-900">Dallas · Downtown Dallas</strong>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2.5">
                <span className="text-slate-500 block">Layout &amp; Max Budget</span>
                <strong className="text-slate-900">1 Bedroom · $1,500/mo</strong>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2.5">
                <span className="text-slate-500 block">Parking &amp; Amenities</span>
                <strong className="text-slate-900">Covered · Gym</strong>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2.5">
                <span className="text-slate-500 block">Move-In Target</span>
                <strong className="text-slate-900">February</strong>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicSiteShell>
  );
}
