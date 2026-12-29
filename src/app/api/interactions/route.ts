import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { addInteractionRecord } from "@/lib/services/crm";
import { interactionCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = interactionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid interaction." },
        { status: 400 }
      );
    }

    const interaction = await addInteractionRecord(
      session.authUserId,
      session.profile.id,
      parsed.data
    );
    return NextResponse.json({ interaction }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message =
      err instanceof Error ? err.message : "Failed to save interaction.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
