import { canManage } from "@/lib/intake/server";
import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { recordPropertyVerificationAndPricing } from "@/lib/services/properties";
import { pricingCreateSchema } from "@/lib/validations/schemas";

export async function POST(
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

  if (!(await canManage(session.authUserId))) {
    return NextResponse.json(
      { error: "Only inventory administrators can edit shared property data." },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = pricingCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid verification record.",
        },
        { status: 400 }
      );
    }

    const property = await recordPropertyVerificationAndPricing(
      session.authUserId,
      id,
      {
        ...parsed.data,
        floor_plan_id: parsed.data.floor_plan_id || null,
        source_url: parsed.data.source_url || null,
      }
    );
    if (!property) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }
    return NextResponse.json({ property }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Failed to record verification." }, { status: 400 });
  }
}
