import { listAgentCommissions } from "@/lib/services/commissions";
import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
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
    .filter((p) => !p.is_demo_seed && p.property_status !== "INACTIVE")
    .map((p) => ({
      id: p.id,
      property_name: p.property_name,
      city: p.city,
      methods: Array.from(new Set(p.floor_plans.flatMap(plan=>plan.referral_methods ?? []))),
    }));

  return (
    <ToursManager
      linkedDeals={Object.fromEntries(
        deals.filter((d) => d.tour_id).map((d) => [d.tour_id!, d.id]),
      )}
      initialTours={tours}
      clients={clients}
      properties={properties}
    />
  );
}
