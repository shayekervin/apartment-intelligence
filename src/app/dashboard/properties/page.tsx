import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { PropertiesCatalog } from "@/components/dashboard/properties-catalog";

export default async function PropertiesPage() {
  const { authUserId } = await requireAgentSession();
  const properties = await listSharedPropertiesForAgent(authUserId);
  return <PropertiesCatalog initialProperties={properties} />;
}
