import { getPropertyByIdForAgent } from "@/lib/services/properties";
import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { draftClientFollowUp } from "@/lib/services/ai-locator";
import { getClientProfileBundle } from "@/lib/services/crm";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const followUpSchema = z.object({
  clientId: z.string().uuid(),
  channel: z.enum(["sms", "email"]).default("sms"),
});

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = followUpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid clientId is required." },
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

    const latestMatches = await Promise.all(
      (bundle.searches[0]?.matches ?? []).map(async (m) => {
        const property = await getPropertyByIdForAgent(session.authUserId, m.property_id);
        return {
          property_name: m.property_name,
          city: m.city,
          verification_status: m.verification_status,
          verification_date: getAuthoritativeVerificationDate(property?.sources ?? []),
        };
      })
    );

    const result = await draftClientFollowUp(
      bundle.client,
      latestMatches,
      parsed.data.channel
    );
    return NextResponse.json(result);
  } catch (err) {
    const message = toSafeErrorMessage(err, "Failed to draft follow-up.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
