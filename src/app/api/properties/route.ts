import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createSharedProperty,
  listSharedPropertiesForAgent,
} from "@/lib/services/properties";
import { propertyCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";

export async function GET(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const properties = await listSharedPropertiesForAgent(session.authUserId, {
    city: searchParams.get("city") || undefined,
    verificationStatus: searchParams.get("verification") || undefined,
    search: searchParams.get("q") || undefined,
  });
  return NextResponse.json({ properties });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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
    });
    return NextResponse.json({ property }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message =
      err instanceof Error ? err.message : "Failed to create property.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
