import { NextResponse } from "next/server";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { capturePublicConciergeLead } from "@/lib/services/concierge";
import { sendRenterConfirmationEmail } from "@/lib/services/email";
import { conciergeLeadCaptureSchema } from "@/lib/validations/schemas";

const CONCIERGE_LEAD_KNOWN_ERRORS = [
  "Explicit renter consent is required before saving personal data.",
  "Renter full name and email are required.",
  "Apartment locator profile not found.",
  "Choose up to three different communities.",
  "Choose a valid tour date of today or later.",
  "Inventory changed. Refresh your search or clear your selections.",
] as const;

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
    const body = await request.json();
    const parsed = conciergeLeadCaptureSchema.safeParse(body);
    if (!parsed.success) {
      const isTourRequest = Boolean(
        body &&
          typeof body === "object" &&
          "requestedTourPropertyId" in body &&
          (body as { requestedTourPropertyId?: unknown }).requestedTourPropertyId
      );
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            (isTourRequest
              ? "Name, email, consent, and preferred tour date are required to request a tour."
              : "Please complete required contact and consent fields."),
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
    const message = toSafeErrorMessage(
      err,
      "Unable to submit inquiry.",
      CONCIERGE_LEAD_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
