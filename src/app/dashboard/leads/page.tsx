import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listLeads } from "@/lib/services/crm";
import { LeadsManager } from "@/components/dashboard/leads-manager";

export default async function LeadsPage() {
  const { authUserId } = await requireAgentSession();
  const leads = await listLeads(authUserId);
  return <LeadsManager initialLeads={leads} />;
}
