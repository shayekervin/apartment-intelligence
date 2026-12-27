import React from "react";
import { notFound } from "next/navigation";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import { RenterConciergeExperience } from "@/components/concierge/renter-concierge-experience";

export const dynamic = "force-dynamic";

export default async function PublicAgentConciergePage({
  params,
}: {
  params: Promise<{ agentSlug: string }>;
}) {
  const { agentSlug } = await params;
  const agent = await getPublicAgentBySlug(agentSlug);
  if (!agent) {
    notFound();
  }
  const { id: _id, ...branding } = agent;
  return <RenterConciergeExperience agent={branding} />;
}
