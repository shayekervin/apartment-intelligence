import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { canManage, intake } from "@/lib/intake/server";
import Coverage, { type Report } from "./workspace";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { authUserId } = await requireAgentSession();
  if (!(await canManage(authUserId))) notFound();
  return (
    <Coverage
      startRentCast={(await searchParams).view === "rentcast"}
      initial={await intake<Report>(authUserId, "report", { group: "city" })}
    />
  );
}
