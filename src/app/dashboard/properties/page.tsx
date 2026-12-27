import { canManage } from "@/lib/intake/server";
import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { PropertiesCatalog } from "@/components/dashboard/properties-catalog";

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const properties = await listSharedPropertiesForAgent(authUserId);
  return (
    <PropertiesCatalog
      startAdding={(await searchParams).add === "1"}
      canEdit={await canManage(authUserId)}
      initialProperties={properties}
    />
  );
}
