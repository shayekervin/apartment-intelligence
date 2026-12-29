import { NextResponse } from "next/server";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { submitPublicComparisonFeedback } from "@/lib/services/comparisons";
import { comparisonFeedbackSchema } from "@/lib/validations/schemas";

const COMPARISON_FEEDBACK_KNOWN_ERRORS = [
  "Invalid share token.",
  "Invalid reaction value.",
  "Comparison report not found or not shared.",
  "Property entry not found in this comparison report.",
] as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ shareToken: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`comparison-feedback:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait a moment." },
      { status: 429 }
    );
  }

  const { shareToken } = await context.params;

  try {
    const body = await request.json();
    const parsed = comparisonFeedbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid feedback input." },
        { status: 400 }
      );
    }

    const updated = await submitPublicComparisonFeedback(shareToken, {
      comparison_property_id: parsed.data.comparison_property_id,
      renter_reaction: parsed.data.renter_reaction,
      renter_comment: parsed.data.renter_comment ?? null,
    });

    return NextResponse.json({ feedback: updated });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Unable to save feedback.",
      COMPARISON_FEEDBACK_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
