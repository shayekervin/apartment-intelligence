import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createCommissionRecord,
  listAgentCommissions,
  updateCommissionRecord,
} from "@/lib/services/commissions";
import {
  commissionCreateSchema,
  commissionUpdateSchema,
} from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { SupabaseWriteError } from "@/lib/supabase/write-error";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const COMMISSION_POST_KNOWN_ERRORS = ["Client not found."] as const;

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const commissions = await listAgentCommissions(session.authUserId);
  return NextResponse.json(
    { commissions },
    { headers: PRIVATE_NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = commissionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid commission payload." },
        { status: 400 }
      );
    }
    const commission = await createCommissionRecord(
      session.authUserId,
      session.profile.id,
      parsed.data
    );
    return NextResponse.json({ commission }, { status: 201 });
  } catch (err) {
    if((err instanceof SupabaseWriteError && err.conflict === "commissions_one_per_tour") || (err instanceof Error && err.message.includes("commissions_one_per_tour"))) return NextResponse.json({error:"This tour already has a commission. Refresh the ledger."},{status:409});
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to save commission.",
      COMMISSION_POST_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = commissionUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid commission update." },
        { status: 400 }
      );
    }
    const { id, ...updates } = parsed.data;
    const commission = await updateCommissionRecord(
      session.authUserId,
      id,
      updates
    );
    if (!commission) {
      return NextResponse.json(
        { error: "Commission record not found." },
        { status: 404 }
      );
    }
    return NextResponse.json({ commission });
  } catch (err) {
    if((err instanceof SupabaseWriteError && err.conflict === "commissions_one_per_tour") || (err instanceof Error && err.message.includes("commissions_one_per_tour"))) return NextResponse.json({error:"This tour already has a commission. Refresh the ledger."},{status:409});
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to update commission.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
