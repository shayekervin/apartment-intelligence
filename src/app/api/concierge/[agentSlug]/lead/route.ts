import { NextResponse } from "next/server";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { capturePublicConciergeLead } from "@/lib/services/concierge";
import { sendRenterConfirmationEmail } from "@/lib/services/email";
import { conciergeLeadCaptureSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-lead:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many submissions. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await readBoundedJson(request);
    const parsed = conciergeLeadCaptureSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Please complete required contact and consent fields.",
        },
        { status: 400 },
      );
    }

    await capturePublicConciergeLead({
      agentSlug,
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      phone: parsed.data.phone || null,
      consentGranted: parsed.data.consentGranted,
      consentText: parsed.data.consentText,
      criteria: parsed.data.criteria,
      transcript: parsed.data.transcript || null,
      shortlistIds: parsed.data.shortlistIds,
      requestedTourPropertyId: parsed.data.requestedTourPropertyId || null,
      preferredTourDate: parsed.data.preferredTourDate || null,
    });

    // Fire optional confirmation email without failing lead persistence
    let confirmationEmail: { sent: boolean; provider: string } = {
      sent: false,
      provider: "unconfigured",
    };
    try {
      const agent = await getPublicAgentBySlug(agentSlug);
      if (agent) {
        const result = await sendRenterConfirmationEmail({
          agent,
          renterName: parsed.data.fullName,
          renterEmail: parsed.data.email,
          criteria: parsed.data.criteria,
          requestedTourDate: parsed.data.preferredTourDate || null,
        });
        confirmationEmail = {
          sent: result.sent,
          provider: result.provider,
        };
      }
    } catch {
      confirmationEmail = { sent: false, provider: "error" };
    }

    return NextResponse.json(
      { ok: true, confirmationEmail: { sent: confirmationEmail.sent } },
      { status: 201 },
    );
  } catch (err) {
    const message =
      err instanceof Error && /^(Choose a valid tour date|Inventory changed|Choose up to three)/.test(err.message) ? err.message : "Unable to submit inquiry. Refresh the search and try again.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
