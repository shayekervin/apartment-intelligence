import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listTours } from "@/lib/services/crm";
import { listAgentCommissions } from "@/lib/services/commissions";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { CommissionsManager } from "@/components/dashboard/commissions-manager";

export default async function CommissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tour?: string; view?: string; created?: string }>;
}) {
  const { authUserId, profile } = await requireAgentSession();
  const { tour, view, created } = await searchParams;
  const [commissions, properties, tours] = await Promise.all([
    listAgentCommissions(authUserId),
    listSharedPropertiesForAgent(authUserId),
    tour ? listTours(authUserId) : [],
  ]);

  const origin = tours.find((t) => t.id === tour && t.status === "COMPLETED");
  const existing = commissions.find((c) => c.tour_id && c.tour_id === tour);
  if (
    tour &&
    (!origin?.referral_method || !origin.confirmation_note || existing)
  )
    return (
      <a
        className="text-brand-blue"
        href={
          existing
            ? "/dashboard/commissions#deal-" + existing.id
            : "/dashboard/tours"
        }
      >
        {existing
          ? "This lease is already recorded. View commission"
          : "No eligible completed referral. Return to tours"}
      </a>
    );
  return (
    <>
      {created && commissions.some((c) => c.id === created) && (
        <p
          role="status"
          className="mb-3 text-sm font-medium text-brand-blue-hover"
        >
          Lease recorded. Open Invoice to copy or print the draft. Nothing was
          sent.
        </p>
      )}
      <CommissionsManager
        key={tour || view || "all"}
        overdueOnly={view === "overdue"}
        origin={
          origin
            ? {
                id: origin.id,
                property_id: origin.property_id,
                client_id: origin.client_id,
                client_name: origin.client_name,
                property_name: origin.property_name,
                guest_card_registered: origin.guest_card_registered,
                referral_method: origin.referral_method,
              }
            : undefined
        }
        initialCommissions={commissions}
        properties={properties.filter((p) => !p.is_demo_seed)}
        profile={profile}
      />
    </>
  );
}
