import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, ShieldAlert, KeyRound } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const CHECKLIST_SECTIONS = [
  {
    title: "1. Documents to Prepare Before You Tour",
    icon: FileText,
    items: [
      "Valid government-issued photo ID (driver's license or passport).",
      "Proof of income — typically 2–3 recent pay stubs, an offer letter on company letterhead, or 2 years of tax returns if self-employed (most DFW communities look for ~3x monthly base rent gross).",
      "Rental history with current and prior landlord contact info and lease end date.",
      "Pet details if applicable (vet vaccination records, weight, breed, and a clear photo).",
      "Vehicle info (license plate, make/model) for gate decals and garage passes.",
    ],
  },
  {
    title: "2. Hidden & Upfront Fees to Ask About",
    icon: ShieldAlert,
    items: [
      "Application fee (non-refundable per adult applicant) and administrative / holding fee.",
      "Security deposit or deposit-waiver programs — confirm whether it is refundable.",
      "Mandatory monthly add-ons: valet trash, pest control, package lockers, smart-home tech, or bundled internet/cable.",
      "Assigned or covered parking fees, storage closets, and reserved EV charging spots.",
      "Pet deposit, non-refundable pet fee, and monthly pet rent per animal.",
    ],
  },
  {
    title: "3. Move-In Week Essentials",
    icon: KeyRound,
    items: [
      "Set up renters insurance matching the property's required liability minimum (commonly $100,000) and list the property as an interested party.",
      "Schedule electricity (choose your REP plan early in Texas), water/trash activation if billed separately, and home internet installation.",
      "Complete the Move-In Inventory & Condition Form with dated photos before unpacking furniture so pre-existing wear isn't billed at move-out.",
      "List your licensed apartment locator on both the initial guest card and online lease application to keep your locating service free.",
    ],
  },
];

export default function MoveInChecklistGuidePage() {
  return (
    <PublicSiteShell>
      <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 space-y-10">
        <div className="space-y-3">
          <Badge variant="blue" className="rounded-full px-3 py-0.5">
            Renter Guide
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight text-brand-charcoal sm:text-4xl">
            The Ultimate Apartment Move-In Checklist
          </h1>
          <p className="text-base text-brand-slate leading-relaxed max-w-2xl">
            From application documents to spotting mandatory monthly add-ons, use this checklist to avoid last-minute surprises when leasing in Dallas–Fort Worth.
          </p>
        </div>

        <div className="space-y-6">
          {CHECKLIST_SECTIONS.map((section) => {
            const Icon = section.icon;
            return (
              <Card key={section.title}>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Icon className="h-5 w-5 text-brand-blue shrink-0" />
                    {section.title}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2.5 text-sm text-brand-slate">
                    {section.items.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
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
              <Link href="/guides/total-rent-budget" className="hover:underline">
                Total Monthly Rent Budget →
              </Link>
              <Link href="/guides/leasing-specials" className="hover:underline">
                How Leasing Specials Work →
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
