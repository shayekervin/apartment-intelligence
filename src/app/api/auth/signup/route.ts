import { NextResponse } from "next/server";
import { registerAgentAccount } from "@/lib/auth/service";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { signupSchema } from "@/lib/validations/schemas";

const SIGNUP_KNOWN_ERRORS = [
  "An account with this email address already exists.",
  {
    match: /already registered/i,
    message: "An account with this email address already exists.",
  },
  "Unable to reserve an agent slug. Please try again.",
] as const;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`signup:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many signup attempts. Please wait a minute and try again." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid registration details.",
          issues: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const result = await registerAgentAccount(parsed.data);
    return NextResponse.json(
      {
        profile: result.profile,
        requiresEmailConfirmation: Boolean(result.requiresEmailConfirmation),
      },
      { status: 201 }
    );
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Unable to create account.",
      SIGNUP_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
