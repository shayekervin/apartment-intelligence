import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { getLeadIntakeDetails } from "@/lib/services/crm";
import { PRIVATE_NO_STORE_HEADERS as headers } from "@/lib/security/headers";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getCurrentAgentSession();
  if (!session) return NextResponse.json({ error:"Unauthorized" }, { status:401, headers });
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error:"Lead not found" }, { status:404, headers });
  try {
    const detail = await getLeadIntakeDetails(session.authUserId, session.profile.id, id);
    if (!detail) return NextResponse.json({ error:"Lead not found" }, { status:404, headers });
    return NextResponse.json(detail, { headers });
  } catch {
    return NextResponse.json({ error:"Intake details unavailable" }, { status:503, headers });
  }
}
