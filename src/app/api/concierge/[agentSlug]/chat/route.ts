import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import { renterMatches, renterChoice } from "@/lib/services/renter-choices";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import {
  conciergeChatSchema,
  extractedPreferencesSchema,
} from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-chat:${ip}`, 25, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error:
          "Rate limit reached. Please wait a moment before sending another message.",
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await readBoundedJson(request);
    if (body && typeof body === "object" && "mode" in body && body.mode === "guided") {
      const parsed = extractedPreferencesSchema.safeParse("criteria" in body ? body.criteria : null);
      if (
        !parsed.success ||
        JSON.stringify(parsed.data).length > 6000 ||
        (!parsed.data.budget_max &&
          !parsed.data.preferred_cities.some((c) => c.trim()))
      ) {
        return NextResponse.json(
          { error: "Enter a city or a monthly budget." },
          { status: 400 },
        );
      }
      if (!(await getPublicAgentBySlug(agentSlug))) {
        return NextResponse.json(
          { error: "Locator not found." },
          { status: 404 },
        );
      }
      const matches = await renterMatches(parsed.data);
      return NextResponse.json({
        criteria: parsed.data,
        matches: matches.map(renterChoice),
      });
    }
    const parsed = conciergeChatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid search message." },
        { status: 400 },
      );
    }

    const result = await runPublicConciergeTurn({
      agentSlug,
      message: parsed.data.message,
      history: parsed.data.history,
      currentCriteria: parsed.data.currentCriteria,
    });
    return NextResponse.json({
      ...result,
      matches: result.matches.map(renterChoice),
    });
  } catch {
    return NextResponse.json({ error: "Concierge search unavailable." }, { status: 400 });
  }
}
