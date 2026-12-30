import { listAgentCommissions } from "@/lib/services/commissions";
import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { canEditCatalog } from "@/lib/auth/catalog-ui-permission";
import { listClients, listTours } from "@/lib/services/crm";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { ToursManager } from "@/components/dashboard/tours-manager";

export default async function ToursPage() {
  const { authUserId } = await requireAgentSession();
  const [tours, clients, allProps, deals] = await Promise.all([
    listTours(authUserId),
    listClients(authUserId),
    listSharedPropertiesForAgent(authUserId),
    listAgentCommissions(authUserId),
  ]);
  const properties = allProps
    .filter((p) => !p.is_demo_seed && !p.catalog_research_only && p.property_status !== "INACTIVE")
    .map((p) => ({
      id: p.id,
      property_name: p.property_name,
      city: p.city,
    }));

  return (
    <ToursManager
      canEdit={await canEditCatalog()}
      linkedDeals={Object.fromEntries(
        deals.filter((d) => d.tour_id).map((d) => [d.tour_id!, d.id]),
      )}
      initialTours={tours}
      clients={clients}
      properties={properties}
    />
  );
}
