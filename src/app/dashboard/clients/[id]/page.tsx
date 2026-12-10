import React from "react";
import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { getClientProfileBundle } from "@/lib/services/crm";
import { ClientDetailView } from "@/components/dashboard/client-detail-view";

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const { id } = await params;
  const bundle = await getClientProfileBundle(authUserId, id);
  if (!bundle) {
    notFound();
  }
  return <ClientDetailView initialBundle={bundle} />;
}
