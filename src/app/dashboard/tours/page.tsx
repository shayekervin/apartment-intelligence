import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listClients, listTours } from "@/lib/services/crm";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { ToursManager } from "@/components/dashboard/tours-manager";

export default async function ToursPage() {
  const { authUserId } = await requireAgentSession();
  const [tours, clients, allProps] = await Promise.all([
    listTours(authUserId),
    listClients(authUserId),
    listSharedPropertiesForAgent(authUserId),
  ]);
  const properties = allProps
    .filter((p) => p.property_status !== "INACTIVE")
    .map((p) => ({
      id: p.id,
      property_name: p.property_name,
      city: p.city,
    }));

  return (
    <ToursManager
      initialTours={tours}
      clients={clients}
      properties={properties}
    />
  );
}
