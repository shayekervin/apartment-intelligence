import { readBoundedJson } from "@/lib/security/rate-limit";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createTourRecord,
  listTours,
  updateTourRecord,
} from "@/lib/services/crm";
import { tourCreateSchema, tourUpdateSchema } from "@/lib/validations/schemas";

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tours = await listTours(session.authUserId);
  return NextResponse.json({ tours });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readBoundedJson(request);
    const parsed = tourCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid tour payload." },
        { status: 400 },
      );
    }
    const tour = await createTourRecord(
      session.authUserId,
      session.profile.id,
      parsed.data,
    );
    return NextResponse.json({ tour }, { status: 201 });
  } catch (err) {
    if (err instanceof Error && err.message.includes("tours_confirmed_slot"))
      return NextResponse.json(
        { error: "You already have a confirmed tour at that time." },
        { status: 409 },
      );
    const message = tourError(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readBoundedJson(request);
    const parsed = tourUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid tour update." },
        { status: 400 },
      );
    }
    const { id, ...updates } = parsed.data;
    const tour = await updateTourRecord(session.authUserId, id, updates);
    if (!tour) {
      return NextResponse.json({ error: "Tour not found." }, { status: 404 });
    }
    return NextResponse.json({ tour });
  } catch (err) {
    if (err instanceof Error && err.message.includes("tours_confirmed_slot"))
      return NextResponse.json(
        { error: "You already have a confirmed tour at that time." },
        { status: 409 },
      );
    const message = tourError(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

// Only display fixed instructions. Database errors may include private row data.
function tourError(err: unknown) {
  const instructions = new Set([
    "Choose a time to confirm this tour.",
    "Record the property confirmation.",
    "Choose today or a later date.",
    "Enter guest card evidence.",
    "Log the guest card and phone confirmation before booking.",
    "Record fresh leasing office confirmation for this time.",
    "Wait until the appointment starts before recording a visit.",
    "This community requires an escort.",
    "No referral approval for this community.",
    "Confirm a time before completing a tour.",
  ]);
  return err instanceof Error && instructions.has(err.message)
    ? err.message
    : "Tour could not be saved. Refresh and check the booking details.";
}
