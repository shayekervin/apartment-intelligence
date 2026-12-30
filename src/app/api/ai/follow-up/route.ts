import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { draftClientFollowUp } from "@/lib/services/ai-locator";
import { getClientProfileBundle } from "@/lib/services/crm";
import { buildFollowUpMatchRecord } from "@/lib/services/draft-hardening";
import { getPropertyByIdForAgent } from "@/lib/services/properties";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { followUpDraftRequestSchema } from "@/lib/validations/schemas";
import type { FollowUpClientContext } from "@/types/domain";

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = followUpDraftRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Valid clientId is required." },
        { status: 400 }
      );
    }

    const bundle = await getClientProfileBundle(
      session.authUserId,
      parsed.data.clientId
    );
    if (!bundle) {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }

    const clientContext: FollowUpClientContext = {
      full_name: bundle.client.full_name,
      budget_min: bundle.preferences?.budget_min ?? bundle.client.budget_min,
      budget_max: bundle.preferences?.budget_max ?? bundle.client.budget_max,
      budget_soft: bundle.preferences?.budget_soft ?? null,
      bedroom_count:
        bundle.preferences?.bedroom_count ?? bundle.client.bedroom_count,
      move_in_date: bundle.preferences?.move_in_date ?? bundle.client.move_in_date,
      move_in_month: bundle.preferences?.move_in_month ?? null,
      move_in_year: bundle.preferences?.move_in_year ?? null,
    };

    const rawMatches = bundle.searches[0]?.matches ?? [];
    const selectedSet =
      parsed.data.selectedPropertyIds &&
      parsed.data.selectedPropertyIds.length > 0
        ? new Set(parsed.data.selectedPropertyIds)
        : null;
    const targetMatches = selectedSet
      ? rawMatches.filter((m) => selectedSet.has(m.property_id))
      : rawMatches;

    const latestMatches = await Promise.all(
      targetMatches.map(async (m) => {
        const property = await getPropertyByIdForAgent(
          session.authUserId,
          m.property_id
        );
        return buildFollowUpMatchRecord(property, {
          property_id: m.property_id,
          property_name: m.property_name,
          city: m.city,
          verification_status: m.verification_status,
        });
      })
    );

    const result = await draftClientFollowUp(
      clientContext,
      latestMatches,
      parsed.data.channel,
      { agentName: session.profile.full_name }
    );
    return NextResponse.json({
      ...result,
      channel: parsed.data.channel,
      allowed_records: latestMatches,
      client_context: clientContext,
    });
  } catch (err) {
    const message = toSafeErrorMessage(err, "Failed to draft follow-up.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
