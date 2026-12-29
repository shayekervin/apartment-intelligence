import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  getPropertyByIdForAgent,
  updateSharedProperty,
} from "@/lib/services/properties";
import { propertyCreateSchema, uuidParamSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import {
  intakeAdminDeniedResponse,
  requireIntakeAdmin,
} from "@/lib/auth/intake-admin";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "Invalid property ID." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const property = await getPropertyByIdForAgent(session.authUserId, id);
  if (!property) {
    return NextResponse.json(
      { error: "Property not found." },
      { status: 404, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  return NextResponse.json({ property }, { headers: PRIVATE_NO_STORE_HEADERS });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Shared catalog writes go through the server-side intake-admin boundary.
  const guard = await requireIntakeAdmin();
  if (!guard.ok) return intakeAdminDeniedResponse(guard.status);
  const { id } = await context.params;
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid property ID." }, { status: 400 });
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
      verified_at:
        parsed.data.verified_at === "" ? null : parsed.data.verified_at,
    }, guard.db);
    if (!updated) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }
    return NextResponse.json({ property: updated });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to update property.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
