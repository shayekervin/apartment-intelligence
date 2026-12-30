import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { canEditCatalog } from "@/lib/auth/catalog-ui-permission";
import { listClients, listTours } from "@/lib/services/crm";
import { listAgentCommissions } from "@/lib/services/commissions";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { CommissionsManager } from "@/components/dashboard/commissions-manager";

export default async function CommissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tour?: string; view?: string }>;
}) {
  const { authUserId, profile } = await requireAgentSession();
  const { tour, view } = await searchParams;
  const [commissions, clients, properties, tours] = await Promise.all([
    listAgentCommissions(authUserId),
    listClients(authUserId),
    listSharedPropertiesForAgent(authUserId),
    tour ? listTours(authUserId) : [],
  ]);

  const origin = tours.find((t) => t.id === tour && t.status === "COMPLETED");
  const existing = commissions.find((c) => c.tour_id && c.tour_id === tour);
  if (tour && (!origin || existing))
    return (
      <a
        className="text-brand-blue"
        href={
          existing
            ? "/dashboard/commissions#deal-" + existing.id
            : "/dashboard/tours"
        }
      >
        {existing
          ? "This lease is already recorded. View commission"
          : "Completed tour unavailable. Return to tours"}
      </a>
    );
  return (
    <CommissionsManager
      canEdit={await canEditCatalog()}
      key={tour || view || "all"}
      overdueOnly={view === "overdue"}
      origin={
        origin
          ? {
              id: origin.id,
              property_id: origin.property_id,
              client_id: origin.client_id,
              client_name: origin.client_name,
              property_name: origin.property_name,
              guest_card_registered: origin.guest_card_registered,
            }
          : undefined
      }
      initialCommissions={commissions}
      clients={clients}
      properties={properties.filter((p) => !p.is_demo_seed)}
      profile={profile}
    />
  );
}
