import { NextResponse } from "next/server";
import { readBoundedJson } from "@/lib/security/rate-limit";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { draftClientFollowUp, searchProperties } from "@/lib/services/ai-locator";
import { getClientProfileBundle } from "@/lib/services/crm";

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
    const body = await readBoundedJson(request);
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

    const saved = bundle.searches[0];
    const current = saved ? await searchProperties(saved.search_criteria, {
      propertyIds: saved.matches.map((m) => m.property_id),
    }) : [];
    const latestMatches = saved?.matches.flatMap((m) => {
      const property = current.find((p) => p.id === m.property_id);
      return property ? [{
        property_name: property.property_name,
        city: property.city,
        verification_status: property.effective_verification_status,
      }] : [];
    }) ?? [];

    const result = await draftClientFollowUp(
      bundle.client,
      latestMatches,
      parsed.data.channel
    );
    return NextResponse.json(result);
  } catch {
    const message = "Unable to draft a follow-up. Check the current search and try again.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
