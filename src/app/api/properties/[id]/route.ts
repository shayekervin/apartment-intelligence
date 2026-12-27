import { canManage } from "@/lib/intake/server";
import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  getPropertyByIdForAgent,
  updateSharedProperty,
} from "@/lib/services/properties";
import { propertyCreateSchema } from "@/lib/validations/schemas";

export async function GET(
  _request: Request,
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
  const property = await getPropertyByIdForAgent(session.authUserId, id);
  if (!property) {
    return NextResponse.json({ error: "Property not found." }, { status: 404 });
  }
  return NextResponse.json({ property });
}

export async function PATCH(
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
    const parsed = propertyCreateSchema.partial().safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid property update." },
        { status: 400 }
      );
    }
    const updated = await updateSharedProperty(session.authUserId, id, {
      ...parsed.data,
      website_url:
        parsed.data.website_url === "" ? null : parsed.data.website_url,
    });
    if (!updated) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }
    return NextResponse.json({ property: updated });
  } catch {
    return NextResponse.json({ error: "Failed to update property." }, { status: 400 });
  }
}
