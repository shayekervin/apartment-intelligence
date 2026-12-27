import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { upsertRenterPreferences } from "@/lib/services/crm";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";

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
    const parsed = extractedPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid preferences payload.",
        },
        { status: 400 }
      );
    }

    const preferences = await upsertRenterPreferences(
      session.authUserId,
      session.profile.id,
      id,
      parsed.data
    );
    return NextResponse.json({ preferences });
  } catch {
    return NextResponse.json({ error: "Failed to save preferences." }, { status: 400 });
  }
}
