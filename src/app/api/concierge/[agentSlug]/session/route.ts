import { NextResponse } from "next/server";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import {
  RENTER_SESSION_QUERY_PARAM,
  createRenterSessionToken,
} from "@/lib/security/renter-session";
import { renterSessionCreateSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-session:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait a moment before trying again." },
      { status: 429 }
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await request.json();
    const parsed = renterSessionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid session payload." },
        { status: 400 }
      );
    }

    const agent = await getPublicAgentBySlug(agentSlug);
    if (!agent) {
      return NextResponse.json({ error: "Locator not found." }, { status: 404 });
    }

    const session = await createRenterSessionToken({
      agentSlug: agent.agent_slug,
      criteria: parsed.data.criteria,
      shortlistIds: parsed.data.shortlistIds,
      showStretch: parsed.data.showStretch,
    });
    if (!session) {
      return NextResponse.json(
        { error: "Resumable links are unavailable in this environment." },
        { status: 503 }
      );
    }

    return NextResponse.json({
      token: session.token,
      expiresAt: session.expiresAt,
      urlPath: `/search/${encodeURIComponent(agent.agent_slug)}?${RENTER_SESSION_QUERY_PARAM}=${encodeURIComponent(session.token)}`,
    });
  } catch (err) {
    const message = toSafeErrorMessage(err, "Unable to create resumable link.");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
