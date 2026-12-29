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
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const CLIENT_PATCH_KNOWN_ERRORS = [
  "Unable to read the existing record. Please try again.",
] as const;

const CLIENT_DELETE_KNOWN_REASONS = [
  "Client not found.",
  "Archive the client before permanently deleting to prevent accidental data loss.",
] as const;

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

    const message = toSafeErrorMessage(
      err,
      "Failed to update client.",
      CLIENT_PATCH_KNOWN_ERRORS
    );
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
    const safeReason =
      result.reason &&
      (CLIENT_DELETE_KNOWN_REASONS as readonly string[]).includes(result.reason)
        ? result.reason
        : "Unable to delete client.";
    return NextResponse.json({ error: safeReason }, { status: 400 });
  }
  return NextResponse.json({ deleted: true });
}
