import React from "react";
import { notFound } from "next/navigation";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import { getMissingRequiredFields } from "@/lib/config/completeness";
import { verifyRenterSessionToken } from "@/lib/security/renter-session";
import {
  renterChoice,
  renterMatchesWithCounts,
} from "@/lib/services/renter-choices";
import { resolveNoResultsMessage } from "@/lib/services/no-results-message";
import {
  RenterConciergeExperience,
  type RenterInitialSession,
} from "@/components/concierge/renter-concierge-experience";

export const dynamic = "force-dynamic";

export default async function PublicAgentConciergePage({
  params,
  searchParams,
}: {
  params: Promise<{ agentSlug: string }>;
  searchParams?: Promise<{ session?: string | string[] }>;
}) {
  const { agentSlug } = await params;
  const agent = await getPublicAgentBySlug(agentSlug);
  if (!agent) {
    notFound();
  }

  const resolvedSearchParams = searchParams ? await searchParams : {};
  const rawToken =
    typeof resolvedSearchParams.session === "string"
      ? resolvedSearchParams.session
      : Array.isArray(resolvedSearchParams.session)
        ? resolvedSearchParams.session[0] ?? ""
        : "";

  let initialSession: RenterInitialSession | null = null;
  let sessionExpired = false;

  if (rawToken) {
    const resumed = await verifyRenterSessionToken(rawToken, agent.agent_slug);
    if (!resumed) {
      sessionExpired = true;
    } else if (getMissingRequiredFields(resumed.criteria).length === 0) {
      const { matches, matchCounts } = await renterMatchesWithCounts(
        resumed.criteria
      );
      const choices = matches.map((m) => renterChoice(m, resumed.criteria));
      const validIds = new Set(choices.map((c) => c.id));
      const noResultsMessage =
        matches.length === 0
          ? await resolveNoResultsMessage(resumed.criteria)
          : null;
      initialSession = {
        criteria: resumed.criteria,
        matches: choices,
        matchCounts,
        noResultsMessage,
        shortlistIds: resumed.shortlistIds.filter((id) => validIds.has(id)),
        showStretch: resumed.showStretch,
        step: 1,
        resumeToken: rawToken,
        resumeExpiresAt: resumed.expiresAt,
      };
    } else {
      initialSession = {
        criteria: resumed.criteria,
        matches: [],
        matchCounts: null,
        shortlistIds: [],
        showStretch: resumed.showStretch,
        step: 0,
        resumeToken: rawToken,
        resumeExpiresAt: resumed.expiresAt,
      };
    }
  }

  return (
    <RenterConciergeExperience
      agent={agent}
      initialSession={initialSession}
      sessionExpired={sessionExpired}
    />
  );
}
