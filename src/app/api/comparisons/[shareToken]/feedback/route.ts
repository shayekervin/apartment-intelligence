import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { submitPublicComparisonFeedback } from "@/lib/services/comparisons";
import { comparisonFeedbackSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  context: { params: Promise<{ shareToken: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`comparison-feedback:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const { shareToken } = await context.params;
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(shareToken)) {
    return NextResponse.json({ error: "Comparison unavailable." }, { status: 404 });
  }

  try {
    const body = await readBoundedJson(request, 8192);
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
  } catch {
    return NextResponse.json({ error: "Unable to save feedback." }, { status: 400 });
  }
}
