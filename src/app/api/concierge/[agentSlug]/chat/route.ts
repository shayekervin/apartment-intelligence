import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import { conciergeChatSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-chat:${ip}`, 25, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait a moment before sending another message." },
      { status: 429 }
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await request.json();
    const parsed = conciergeChatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid search message." },
        { status: 400 }
      );
    }

    const result = await runPublicConciergeTurn({
      agentSlug,
      message: parsed.data.message,
      history: parsed.data.history,
      currentCriteria: parsed.data.currentCriteria,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Concierge search unavailable.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
