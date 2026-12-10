import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createTourRecord,
  listTours,
  updateTourStatus,
} from "@/lib/services/crm";
import { tourCreateSchema } from "@/lib/validations/schemas";

const tourPatchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED"]),
});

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
    const message =
      err instanceof Error ? err.message : "Failed to schedule tour.";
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
    const parsed = tourPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid tour update." },
        { status: 400 }
      );
    }
    const tour = await updateTourStatus(
      session.authUserId,
      parsed.data.id,
      parsed.data.status
    );
    if (!tour) {
      return NextResponse.json({ error: "Tour not found." }, { status: 404 });
    }
    return NextResponse.json({ tour });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update tour.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
