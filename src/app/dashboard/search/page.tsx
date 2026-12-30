import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listAgentSearches } from "@/lib/services/ai-locator";
import { getClientProfileBundle, listClients } from "@/lib/services/crm";
import { AiSearchWorkspace } from "@/components/dashboard/ai-search-workspace";
import { uuidParamSchema } from "@/lib/validations/schemas";

export default async function DashboardSearchPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; debug?: string }>;
}) {
  const { authUserId, profile } = await requireAgentSession();
  const { clientId, debug } = await searchParams;

  const [clients, recentSearches, selectedClientBundle] = await Promise.all([
    listClients(authUserId),
    listAgentSearches(authUserId),
    clientId && uuidParamSchema.safeParse(clientId).success
      ? getClientProfileBundle(authUserId, clientId)
      : Promise.resolve(null),
  ]);

  const ownsClient =
    !selectedClientBundle || selectedClientBundle.client.agent_id === profile.id;
  const debugScore = debug === "score" && ownsClient;

  return (
    <AiSearchWorkspace
      clients={clients}
      recentSearches={recentSearches}
      initialClientId={selectedClientBundle?.client.id}
      initialCriteria={selectedClientBundle?.preferences || undefined}
      debugScore={debugScore}
    />
  );
}
