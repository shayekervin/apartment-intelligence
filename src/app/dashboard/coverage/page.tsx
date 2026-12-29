import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { intake } from "@/lib/intake/server";
import { requireIntakeAdmin } from "@/lib/auth/intake-admin";
import Coverage, { type Report } from "./workspace";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  await requireAgentSession();
  // Coverage goes through the server-side intake-admin boundary.
  const guard = await requireIntakeAdmin();
  if (!guard.ok) {
    if (guard.status === 503) throw Error("Service unavailable.");
    notFound();
  }
  const { authUserId, db } = guard;
  return (
    <Coverage
      startView={(await searchParams).view}
      initial={await intake<Report>(authUserId, "report", { group: "city" }, db)}
    />
  );
}
