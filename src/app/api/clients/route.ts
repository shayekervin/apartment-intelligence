import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { createClientRecord, listClients } from "@/lib/services/crm";
import { clientCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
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
  const clients = await listClients(session.authUserId, {
    search: searchParams.get("q") || undefined,
    status: searchParams.get("status") || undefined,
    includeArchived: searchParams.get("archived") === "true",
  });

  return NextResponse.json({ clients }, { headers: PRIVATE_NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = clientCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid client payload." },
        { status: 400 }
      );
    }

    const client = await createClientRecord(
      session.authUserId,
      session.profile.id,
      parsed.data
    );
    return NextResponse.json({ client }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(err, "Failed to create client.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
