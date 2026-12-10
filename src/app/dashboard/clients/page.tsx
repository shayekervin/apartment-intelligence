import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listClients } from "@/lib/services/crm";
import { ClientsManager } from "@/components/dashboard/clients-manager";

export default async function ClientsPage() {
  const { authUserId } = await requireAgentSession();
  const clients = await listClients(authUserId, { includeArchived: true });
  return <ClientsManager initialClients={clients} />;
}
