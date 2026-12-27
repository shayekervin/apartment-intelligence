import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  getPropertyByIdForAgent,
  upsertPropertyLocatorNotes,
} from "@/lib/services/properties";
import { locatorNotesUpdateSchema } from "@/lib/validations/schemas";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid identifier." }, { status: 400 });
  }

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
  } catch {
    return NextResponse.json({ error: "Failed to update locator commission notes." }, { status: 400 });
  }
}
