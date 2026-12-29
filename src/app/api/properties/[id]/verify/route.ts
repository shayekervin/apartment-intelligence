import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { recordPropertyVerificationAndPricing } from "@/lib/services/properties";
import { pricingCreateSchema, uuidParamSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import {
  intakeAdminDeniedResponse,
  requireIntakeAdmin,
} from "@/lib/auth/intake-admin";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Shared catalog writes go through the server-side intake-admin boundary.
  const guard = await requireIntakeAdmin();
  if (!guard.ok) return intakeAdminDeniedResponse(guard.status);
  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid property ID." }, { status: 400 });
  }

  try {
    const body = await request.json();
    const parsed = pricingCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid verification record.",
        },
        { status: 400 }
      );
    }

    const property = await recordPropertyVerificationAndPricing(
      session.authUserId,
      id,
      {
        ...parsed.data,
        floor_plan_id: parsed.data.floor_plan_id || null,
        source_url: parsed.data.source_url || null,
      },
      guard.db
    );
    if (!property) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }
    return NextResponse.json({ property }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to record verification.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
