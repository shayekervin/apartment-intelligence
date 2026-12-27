import React from "react";
import { z } from "zod";
import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { listAgentSearches } from "@/lib/services/ai-locator";
import { getClientProfileBundle, listClients } from "@/lib/services/crm";
import { AiSearchWorkspace } from "@/components/dashboard/ai-search-workspace";

export default async function DashboardSearchPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const { clientId } = await searchParams;
  if (clientId && !z.string().uuid().safeParse(clientId).success) notFound();

  const [clients, recentSearches, selectedClientBundle] = await Promise.all([
    listClients(authUserId),
    listAgentSearches(authUserId),
    clientId ? getClientProfileBundle(authUserId, clientId) : Promise.resolve(null),
  ]);

  if (clientId && !selectedClientBundle) notFound();
  return (
    <AiSearchWorkspace
      key={clientId || "standalone"}
      clients={clients}
      recentSearches={recentSearches}
      initialClientId={selectedClientBundle?.client.id}
      initialCriteria={selectedClientBundle?.preferences || undefined}
    />
  );
}
