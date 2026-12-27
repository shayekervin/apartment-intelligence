import { readBoundedJson } from "@/lib/security/rate-limit";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createCommissionRecord,
  listAgentCommissions,
  updateCommissionRecord,
} from "@/lib/services/commissions";
import {
  commissionCreateSchema,
  commissionUpdateSchema,
} from "@/lib/validations/schemas";

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const commissions = await listAgentCommissions(session.authUserId);
  return NextResponse.json({ commissions });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readBoundedJson(request);
    const parsed = commissionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid commission payload.",
        },
        { status: 400 },
      );
    }
    const commission = await createCommissionRecord(
      session.authUserId,
      session.profile.id,
      parsed.data,
    );
    return NextResponse.json({ commission }, { status: 201 });
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("commissions_one_per_tour")
    )
      return NextResponse.json(
        { error: "This tour already has a commission. Refresh the ledger." },
        { status: 409 },
      );
    const message =
      "Check the lease and completed tour details, then try again.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readBoundedJson(request);
    const parsed = commissionUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid commission update.",
        },
        { status: 400 },
      );
    }
    const { id, ...updates } = parsed.data;
    const commission = await updateCommissionRecord(
      session.authUserId,
      id,
      updates,
    );
    if (!commission) {
      return NextResponse.json(
        { error: "Commission record not found." },
        { status: 404 },
      );
    }
    return NextResponse.json({ commission });
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("commissions_one_per_tour")
    )
      return NextResponse.json(
        { error: "This tour already has a commission. Refresh the ledger." },
        { status: 409 },
      );
    const message =
      "Check the lease and completed tour details, then try again.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
