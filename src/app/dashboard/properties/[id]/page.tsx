import React from "react";
import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { canEditCatalog } from "@/lib/auth/catalog-ui-permission";
import { getPropertyByIdForAgent } from "@/lib/services/properties";
import { PropertyDetailStudio } from "@/components/dashboard/property-detail-studio";
import { uuidParamSchema } from "@/lib/validations/schemas";

export default async function PropertyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  const { id } = await params;
  if (!uuidParamSchema.safeParse(id).success) {
    notFound();
  }
  const property = await getPropertyByIdForAgent(authUserId, id);
  if (!property) {
    notFound();
  }
  return (
    <PropertyDetailStudio
      canEdit={await canEditCatalog()}
      initialProperty={property}
      googleMapsApiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY}
    />
  );
}
