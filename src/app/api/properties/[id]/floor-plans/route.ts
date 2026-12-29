import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { addFloorPlanToProperty } from "@/lib/services/properties";
import { floorPlanCreateSchema, uuidParamSchema } from "@/lib/validations/schemas";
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
    const parsed = floorPlanCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid floor plan." },
        { status: 400 }
      );
    }
    const floorPlan = await addFloorPlanToProperty(
      session.authUserId,
      id,
      parsed.data,
      guard.db
    );
    return NextResponse.json({ floorPlan }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to add floor plan.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
