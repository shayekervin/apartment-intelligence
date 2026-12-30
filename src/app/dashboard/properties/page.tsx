import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { canEditCatalog } from "@/lib/auth/catalog-ui-permission";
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
      canEdit={await canEditCatalog()}
      startAdding={(await searchParams).add === "1"}
      initialProperties={properties}
    />
  );
}
