import { NextResponse } from "next/server";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import { renterMatches, renterChoice } from "@/lib/services/renter-choices";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import {
  conciergeChatSchema,
  extractedPreferencesSchema,
} from "@/lib/validations/schemas";

const CONCIERGE_CHAT_KNOWN_ERRORS = [
  "Apartment locator profile not found.",
] as const;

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
      { status: 429 },
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await request.json();
    if (body?.mode === "guided") {
      const parsed = extractedPreferencesSchema.safeParse(body.criteria);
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
        matches: matches.map((m) => renterChoice(m, parsed.data)),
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
      matches: result.matches.map((m) => renterChoice(m, result.criteria)),
    });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Concierge search unavailable.",
      CONCIERGE_CHAT_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
