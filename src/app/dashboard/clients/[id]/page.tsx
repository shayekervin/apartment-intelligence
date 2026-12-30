import React from "react";
import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { getClientProfileBundle } from "@/lib/services/crm";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { ClientDetailView } from "@/components/dashboard/client-detail-view";
import { uuidParamSchema } from "@/lib/validations/schemas";

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ debug?: string }>;
}) {
  const { authUserId, profile } = await requireAgentSession();
  const [{ id }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({} as { debug?: string }),
  ]);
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
  const debugScore =
    resolvedSearchParams?.debug === "score" &&
    bundle.client.agent_id === profile.id;
  return (
    <ClientDetailView
      initialBundle={bundle}
      properties={properties.map((p) => ({
        id: p.id,
        property_name: p.property_name,
        city: p.city,
      }))}
      debugScore={debugScore}
    />
  );
}
