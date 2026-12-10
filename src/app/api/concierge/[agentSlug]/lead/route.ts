import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { capturePublicConciergeLead } from "@/lib/services/concierge";
import { conciergeLeadCaptureSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-lead:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many submissions. Please wait a minute and try again." },
      { status: 429 }
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await request.json();
    const parsed = conciergeLeadCaptureSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Please complete required contact and consent fields.",
        },
        { status: 400 }
      );
    }

    const saved = await capturePublicConciergeLead({
      agentSlug,
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      phone: parsed.data.phone || null,
      consentGranted: parsed.data.consentGranted,
      consentText: parsed.data.consentText,
      criteria: parsed.data.criteria,
      transcript: parsed.data.transcript || null,
      requestedTourPropertyId: parsed.data.requestedTourPropertyId || null,
      preferredTourDate: parsed.data.preferredTourDate || null,
    });

    return NextResponse.json({ ok: true, ...saved }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to submit inquiry.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
