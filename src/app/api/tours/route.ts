import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createTourRecord,
  listTours,
  updateTourRecord,
} from "@/lib/services/crm";
import { tourCreateSchema, tourUpdateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { SupabaseWriteError } from "@/lib/supabase/write-error";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const TOUR_POST_KNOWN_ERRORS = [
  "Client not found.",
  "Choose a date and time in Central time.",
  "Choose another time. This Central time is invalid or occurs twice.",
] as const;

const TOUR_PATCH_KNOWN_ERRORS = [
  "Choose a time to confirm this tour.",
  "Confirm the new appointment time.",
  "Choose a date and time in Central time.",
  "Choose another time. This Central time is invalid or occurs twice.",
  "Unable to read the existing record. Please try again.",
] as const;

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const tours = await listTours(session.authUserId);
  return NextResponse.json({ tours }, { headers: PRIVATE_NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = tourCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid tour payload." },
        { status: 400 }
      );
    }
    const tour = await createTourRecord(
      session.authUserId,
      session.profile.id,
      parsed.data
    );
    return NextResponse.json({ tour }, { status: 201 });
  } catch (err) {
    if((err instanceof SupabaseWriteError && err.conflict === "tours_confirmed_slot") || (err instanceof Error && err.message.includes("tours_confirmed_slot"))) return NextResponse.json({error:"You already have a confirmed tour at that time."},{status:409});
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to schedule tour.",
      TOUR_POST_KNOWN_ERRORS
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
    const parsed = tourUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid tour update." },
        { status: 400 }
      );
    }
    const { id, ...updates } = parsed.data;
    const tour = await updateTourRecord(session.authUserId, id, updates);
    if (!tour) {
      return NextResponse.json({ error: "Tour not found." }, { status: 404 });
    }
    return NextResponse.json({ tour });
  } catch (err) {
    if((err instanceof SupabaseWriteError && err.conflict === "tours_confirmed_slot") || (err instanceof Error && err.message.includes("tours_confirmed_slot"))) return NextResponse.json({error:"You already have a confirmed tour at that time."},{status:409});
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to update tour.",
      TOUR_PATCH_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
