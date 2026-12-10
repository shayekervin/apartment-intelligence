"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Inbox, ShieldCheck, ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Select } from "@/components/ui/primitives";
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
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Inbound Leads & Consent Audit
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Renters captured from your public AI Concierge link and manual intakes, with verifiable consent timestamps.
        </p>
      </div>

      {leads.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Inbox className="mx-auto h-9 w-9 text-slate-300" />
            <h3 className="mt-3 text-base font-semibold text-slate-900">
              No inbound leads yet
            </h3>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              Share your Renter Concierge link from the sidebar so prospective DFW renters can complete conversational intake with explicit contact consent.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {leads.map((lead) => (
            <Card key={lead.id}>
              <CardHeader className="pb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">
                      {lead.client_name || "Renter Lead"}
                    </CardTitle>
                    <Badge variant="teal">{lead.source}</Badge>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Consent: {lead.consent_status}
                    </span>
                  </div>
                  <CardDescription className="mt-1">
                    {[lead.client_email, lead.client_phone]
                      .filter(Boolean)
                      .join(" · ")}{" "}
                    · Captured {formatDateShort(lead.created_at)}
                  </CardDescription>
                </div>

                <div className="flex items-center gap-3">
                  <Select
                    className="w-36 h-9 text-xs"
                    value={lead.status}
                    onChange={(e) =>
                      handleStatusChange(lead.id, e.target.value as LeadStatus)
                    }
                    aria-label="Lead status"
                  >
                    {LEAD_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                  <Link
                    href={`/dashboard/clients/${lead.client_id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline shrink-0"
                  >
                    Client Profile
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardHeader>
              {lead.intake_transcript ? (
                <CardContent>
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-3 text-xs text-slate-700 whitespace-pre-line">
                    <span className="font-semibold text-slate-900 block mb-1">
                      Intake Summary / Transcript:
                    </span>
                    {lead.intake_transcript}
                  </div>
                  {lead.consent_text ? (
                    <p className="mt-2 text-[11px] text-slate-500">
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
