import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { addFloorPlanToProperty } from "@/lib/services/properties";
import { floorPlanCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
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
      parsed.data
    );
    return NextResponse.json({ floorPlan }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message =
      err instanceof Error ? err.message : "Failed to add floor plan.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
