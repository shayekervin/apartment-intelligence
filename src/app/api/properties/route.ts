import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createSharedProperty,
  listSharedPropertiesForAgent,
} from "@/lib/services/properties";
import { propertyCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import {
  intakeAdminDeniedResponse,
  requireIntakeAdmin,
} from "@/lib/auth/intake-admin";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

export async function GET(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const { searchParams } = new URL(request.url);
  const properties = await listSharedPropertiesForAgent(session.authUserId, {
    city: searchParams.get("city") || undefined,
    verificationStatus: searchParams.get("verification") || undefined,
    search: searchParams.get("q") || undefined,
  });
  return NextResponse.json(
    { properties },
    { headers: PRIVATE_NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Shared catalog writes go through the server-side intake-admin boundary.
  const guard = await requireIntakeAdmin();
  if (!guard.ok) return intakeAdminDeniedResponse(guard.status);

  try {
    const body = await request.json();
    const parsed = propertyCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid property payload." },
        { status: 400 }
      );
    }

    const property = await createSharedProperty(session.authUserId, {
      ...parsed.data,
      website_url: parsed.data.website_url || null,
      source_url: parsed.data.source_url || null,
      verified_at: parsed.data.verified_at || null,
    }, guard.db);
    return NextResponse.json({ property }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to create property.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
