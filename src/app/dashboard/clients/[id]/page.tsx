import React from "react";
import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { getClientProfileBundle } from "@/lib/services/crm";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { ClientDetailView } from "@/components/dashboard/client-detail-view";
import { uuidParamSchema } from "@/lib/validations/schemas";

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const { id } = await params;
  if (!uuidParamSchema.safeParse(id).success) {
    notFound();
  }
  const [bundle, properties] = await Promise.all([
    getClientProfileBundle(authUserId, id),
    listSharedPropertiesForAgent(authUserId),
  ]);
  if (!bundle) {
    notFound();
  }
  return (
    <ClientDetailView
      initialBundle={bundle}
      properties={properties.map((p) => ({
        id: p.id,
        property_name: p.property_name,
        city: p.city,
      }))}
    />
  );
}
