import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listAgentComparisons } from "@/lib/services/comparisons";
import { listClients } from "@/lib/services/crm";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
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
    listSharedPropertiesForAgent(authUserId),
  ]);

  const parsedPropIds = propertyIds
    ? propertyIds.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;

  return (
    <ComparisonsBuilder
      initialComparisons={comparisons}
      clients={clients}
      properties={properties.filter(p=>p.floor_plans.some(f=>f.approved))}
      defaultClientId={clientId}
      defaultPropertyIds={parsedPropIds}
    />
  );
}
