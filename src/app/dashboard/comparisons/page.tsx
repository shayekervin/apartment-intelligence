import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listAgentComparisons } from "@/lib/services/comparisons";
import { listClients } from "@/lib/services/crm";
import { searchProperties } from "@/lib/services/ai-locator";
import { ComparisonsBuilder } from "@/components/dashboard/comparisons-builder";

export default async function DashboardComparisonsPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; propertyIds?: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const { clientId, propertyIds } = await searchParams;

  const [comparisons, clients, properties] = await Promise.all([
    listAgentComparisons(authUserId),
    listClients(authUserId),
    searchProperties({}),
  ]);

  const parsedPropIds = typeof propertyIds === "string"
    ? propertyIds.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;

  return (
    <ComparisonsBuilder
      initialComparisons={comparisons}
      clients={clients}
      properties={properties}
      key={[clientId, propertyIds].join(":")}
      defaultClientId={clients.find((c) => c.id === clientId)?.id}
      defaultPropertyIds={parsedPropIds}
    />
  );
}
