import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  deleteClientSafely,
  getClientProfileBundle,
  updateClientRecord,
} from "@/lib/services/crm";
import { clientUpdateSchema } from "@/lib/validations/schemas";
import type { ClientStatus } from "@/types/domain";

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
  const bundle = await getClientProfileBundle(session.authUserId, id);
  if (!bundle) {
    return NextResponse.json({ error: "Client not found." }, { status: 404 });
  }
  return NextResponse.json(bundle);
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
  } catch {
    return NextResponse.json({ error: "Failed to update client." }, { status: 400 });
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
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid identifier." }, { status: 400 });
  }
  try {
    const result = await deleteClientSafely(session.authUserId, id);
    if (!result.deleted) {
      if (result.reason === "Client not found.") {
        return NextResponse.json({ error: result.reason }, { status: 404 });
      }
      return NextResponse.json(
        { error: result.reason?.startsWith("Archive the client") ? result.reason : "Unable to delete client." },
        { status: 400 }
      );
    }
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: "Unable to delete client." }, { status: 400 });
  }
}
