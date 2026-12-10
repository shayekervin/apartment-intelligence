import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listClients } from "@/lib/services/crm";
import { listAgentCommissions } from "@/lib/services/commissions";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { CommissionsManager } from "@/components/dashboard/commissions-manager";

export default async function CommissionsPage() {
  const { authUserId, profile } = await requireAgentSession();
  const [commissions, clients, properties] = await Promise.all([
    listAgentCommissions(authUserId),
    listClients(authUserId),
    listSharedPropertiesForAgent(authUserId),
  ]);

  return (
    <CommissionsManager
      initialCommissions={commissions}
      clients={clients}
      properties={properties}
      profile={profile}
    />
  );
}
