import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listLeads } from "@/lib/services/crm";
import { LeadsManager } from "@/components/dashboard/leads-manager";

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ lead?: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const leads = await listLeads(authUserId);
  const { lead } = await searchParams;
  return <LeadsManager key={lead} focusId={lead} initialLeads={leads} />;
}
