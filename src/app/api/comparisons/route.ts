import { NextResponse } from "next/server";
import { readBoundedJson } from "@/lib/security/rate-limit";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createComparisonReportRecord,
  listAgentComparisons,
} from "@/lib/services/comparisons";
import { comparisonCreateSchema } from "@/lib/validations/schemas";

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const comparisons = await listAgentComparisons(session.authUserId);
  return NextResponse.json({ comparisons });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readBoundedJson(request);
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
    if (err instanceof Error && err.message === "Client not found.") {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }
    const message = "Could not create this report. Refresh and select communities with current verified plans.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
