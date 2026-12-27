import React from "react";
import Link from "next/link";
import { ExternalLink, ShieldCheck } from "lucide-react";
import type { PublicAgentProfile } from "@/types/domain";
import { safeExternalUrl } from "@/lib/utils";

const DEFAULT_TREC_CONSUMER_PROTECTION_URL =
  "https://www.trec.texas.gov/sites/default/files/pdf-forms/CN%201-5_0.pdf";

export function TrecComplianceFooter({
  agent,
}: {
  agent?: Omit<PublicAgentProfile, "id"> | null;
}) {
  const consumerNoticeUrl =
    safeExternalUrl(agent?.consumer_protection_url) || DEFAULT_TREC_CONSUMER_PROTECTION_URL;

  return (
    <footer className="mt-10 border-t border-border bg-white">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 space-y-3 text-xs text-brand-slate">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="font-semibold text-brand-charcoal flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-blue" />
              Texas Real Estate Brokerage &amp; Fair Housing Disclosures
            </p>
            {agent ? (
              <p className="text-brand-slate">
                Agent: <strong className="text-brand-charcoal">{agent.full_name}</strong>
                {agent.trec_license_number
                  ? ` (TREC License #${agent.trec_license_number})`
                  : ""}
                {agent.sponsoring_broker_name
                  ? ` · Sponsoring Broker: ${agent.sponsoring_broker_name}`
                  : ""}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <a
              href={consumerNoticeUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
            >
              TREC Consumer Protection Notice
              <ExternalLink className="h-3 w-3" />
            </a>
            {safeExternalUrl(agent?.iabs_url) ? (
              <a
                href={safeExternalUrl(agent?.iabs_url)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
              >
                TREC Information About Brokerage Services (IABS)
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="text-muted-foreground">
                IABS Form: Request directly from {agent?.full_name || "locator"}
              </span>
            )}
          </div>
        </div>

        <div className="pt-2 border-t border-border/70 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-[11px] text-muted-foreground">
          <span>
            Equal Housing Opportunity. All apartment rates, concessions, and availability are non-guaranteed database snapshots subject to leasing office confirmation.
          </span>
          <div className="flex gap-4 shrink-0">
            <Link href="/privacy" className="hover:text-brand-charcoal">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-brand-charcoal">
              Terms
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
