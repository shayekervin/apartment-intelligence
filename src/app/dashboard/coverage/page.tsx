import { notFound } from "next/navigation";
import { requireAgentSession } from "@/lib/auth/service";
import { canManage, intake } from "@/lib/intake/server";
import Coverage, { type Report } from "./workspace";

export default async function Page() {
  const { authUserId } = await requireAgentSession();
  if (!(await canManage(authUserId))) notFound();
  return (
    <Coverage
      initial={await intake<Report>(authUserId, "report", { group: "city" })}
    />
  );
}
