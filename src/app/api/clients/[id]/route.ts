import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  deleteClientSafely,
  getClientProfileBundle,
  updateClientRecord,
} from "@/lib/services/crm";
import { clientUpdateSchema, uuidParamSchema } from "@/lib/validations/schemas";
import type { ClientStatus } from "@/types/domain";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";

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
      { error: "Invalid client ID." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const bundle = await getClientProfileBundle(session.authUserId, id);
  if (!bundle) {
    return NextResponse.json(
      { error: "Client not found." },
      { status: 404, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  return NextResponse.json(bundle, { headers: PRIVATE_NO_STORE_HEADERS });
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
  if (!uuidParamSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid client ID." }, { status: 400 });
  }

  try {
    const body = await request.json();
    const parsed = clientUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update." },
        { status: 400 }
      );
    }

    const updated = await updateClientRecord(session.authUserId, id, {
      ...parsed.data,
      status: parsed.data.status as ClientStatus | undefined,
    });
    if (!updated) {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }
    return NextResponse.json({ client: updated });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message =
      err instanceof Error ? err.message : "Failed to update client.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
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
  let result: Awaited<ReturnType<typeof deleteClientSafely>>;
  try {
    result = await deleteClientSafely(session.authUserId, id);
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;
    throw err;
  }
  if (!result.deleted) {
    return NextResponse.json(
      { error: result.reason || "Unable to delete client." },
      { status: 400 }
    );
  }
  return NextResponse.json({ deleted: true });
}
