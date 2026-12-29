import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createComparisonReportRecord,
  listAgentComparisons,
} from "@/lib/services/comparisons";
import { comparisonCreateSchema } from "@/lib/validations/schemas";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const COMPARISON_POST_KNOWN_ERRORS = [
  "Client not found.",
  "None of the selected properties could be found.",
] as const;

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const comparisons = await listAgentComparisons(session.authUserId);
  return NextResponse.json(
    { comparisons },
    { headers: PRIVATE_NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = comparisonCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid comparison report payload.",
        },
        { status: 400 }
      );
    }

    const report = await createComparisonReportRecord(
      session.authUserId,
      session.profile.id,
      {
        client_id: parsed.data.client_id || null,
        title: parsed.data.title,
        summary_note: parsed.data.summary_note || null,
        status: parsed.data.status,
        properties: parsed.data.properties,
      }
    );
    return NextResponse.json({ comparison: report }, { status: 201 });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Failed to create comparison report.",
      COMPARISON_POST_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
