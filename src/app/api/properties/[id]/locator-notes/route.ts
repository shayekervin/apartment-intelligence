import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  getPropertyByIdForAgent,
  upsertPropertyLocatorNotes,
} from "@/lib/services/properties";
import { locatorNotesUpdateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";

export async function PUT(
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
    const parsed = locatorNotesUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid locator commission notes.",
        },
        { status: 400 }
      );
    }

    await upsertPropertyLocatorNotes(session.authUserId, id, parsed.data);
    const property = await getPropertyByIdForAgent(session.authUserId, id);
    return NextResponse.json({ property });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message =
      err instanceof Error
        ? err.message
        : "Failed to update locator commission notes.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
