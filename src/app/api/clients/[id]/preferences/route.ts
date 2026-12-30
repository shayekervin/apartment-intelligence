import { NextResponse } from "next/server";
import { validateMoveInMonthYear } from "@/lib/config/move-in";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { upsertRenterPreferences } from "@/lib/services/crm";
import { extractedPreferencesSchema, uuidParamSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const PREFERENCES_KNOWN_ERRORS = ["Client not found or access denied."] as const;

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid client ID." }, { status: 400 });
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

    const moveInCheck = validateMoveInMonthYear(
      parsed.data.move_in_month,
      parsed.data.move_in_year
    );
    if (!moveInCheck.valid) {
      return NextResponse.json(
        { error: moveInCheck.error },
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
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to save preferences.",
      PREFERENCES_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
