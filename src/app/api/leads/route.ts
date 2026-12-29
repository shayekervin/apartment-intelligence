import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { listLeads, updateLeadStatus } from "@/lib/services/crm";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const LEAD_PATCH_KNOWN_ERRORS = [
  "Unable to read the existing record. Please try again.",
] as const;

const leadPatchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "ARCHIVED"]),
});

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const leads = await listLeads(session.authUserId);
  return NextResponse.json({ leads }, { headers: PRIVATE_NO_STORE_HEADERS });
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = leadPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid lead update." },
        { status: 400 }
      );
    }
    const lead = await updateLeadStatus(
      session.authUserId,
      parsed.data.id,
      parsed.data.status
    );
    if (!lead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }
    return NextResponse.json({ lead });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to update lead.",
      LEAD_PATCH_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
