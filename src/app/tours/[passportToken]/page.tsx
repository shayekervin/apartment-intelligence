import React from "react";
import { notFound } from "next/navigation";
import { getPublicTourPassportByToken } from "@/lib/services/crm";
import { TourPassportClient } from "@/components/public/tour-passport-client";

export const dynamic = "force-dynamic";

export default async function PublicTourPassportPage({
  params,
}: {
  params: Promise<{ passportToken: string }>;
}) {
  const { passportToken } = await params;
  const passport = await getPublicTourPassportByToken(passportToken);
  if (!passport) {
    notFound();
  }
  return <TourPassportClient initialPassport={passport} />;
}
