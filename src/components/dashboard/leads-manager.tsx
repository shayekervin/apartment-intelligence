"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Inbox, ShieldCheck, ArrowRight, Sparkles } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge, Select } from "@/components/ui/primitives";
import { EmptyState, PageHeader } from "@/components/ui/workspace-primitives";
import { formatDateShort } from "@/lib/utils";
import type { LeadRecord, LeadStatus } from "@/types/domain";

const LEAD_STATUSES: LeadStatus[] = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "CONVERTED",
  "ARCHIVED",
];

export function LeadsManager({ initialLeads }: { initialLeads: LeadRecord[] }) {
  const router = useRouter();
  const [leads, setLeads] = useState(initialLeads);

  async function handleStatusChange(id: string, status: LeadStatus) {
    setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, status } : l)));
    await fetch("/api/leads", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inbound Leads & Consent Audit"
        description="Renters captured from your public AI Concierge link and manual intakes, with verifiable consent timestamps."
      />

      {leads.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No inbound leads yet"
          description="Share your Renter Concierge link from the sidebar so prospective DFW renters can complete conversational intake with explicit contact consent."
          action={
            <Link
              href="/dashboard/clients"
              className={buttonVariants({ variant: "outline" })}
            >
              Add Client Manually
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {leads.map((lead) => (
            <Card key={lead.id}>
              <CardHeader className="pb-3 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">
                      {lead.client_name || "Renter Lead"}
                    </CardTitle>
                    <Badge variant="blue">{lead.source}</Badge>
                    <Badge variant="emerald">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Consent: {lead.consent_status}
                    </Badge>
                  </div>
                  <CardDescription className="mt-1">
                    {[lead.client_email, lead.client_phone]
                      .filter(Boolean)
                      .join(" · ")}{" "}
                    · Captured {formatDateShort(lead.created_at)}
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Select
                    className="w-full sm:w-36 h-9 text-xs"
                    value={lead.status}
                    onChange={(e) =>
                      handleStatusChange(lead.id, e.target.value as LeadStatus)
                    }
                    aria-label={`Lead status for ${
                      lead.client_name || "renter"
                    }`}
                  >
                    {LEAD_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                  <Link
                    href={`/dashboard/search?clientId=${lead.client_id}`}
                    className={buttonVariants({
                      variant: "secondary",
                      size: "sm",
                    })}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-brand-blue" />
                    AI Match
                  </Link>
                  <Link
                    href={`/dashboard/clients/${lead.client_id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue-hover hover:underline shrink-0 px-1"
                  >
                    Client Profile
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardHeader>
              {lead.intake_transcript ? (
                <CardContent>
                  <div className="rounded-lg bg-brand-gray-canvas border border-border p-3 text-xs text-brand-slate whitespace-pre-line">
                    <span className="font-semibold text-brand-charcoal block mb-1">
                      Intake Summary / Transcript:
                    </span>
                    {lead.intake_transcript}
                  </div>
                  {lead.consent_text ? (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Recorded consent copy: &ldquo;{lead.consent_text}&rdquo;
                    </p>
                  ) : null}
                </CardContent>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
