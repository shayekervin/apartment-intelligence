import { NextResponse } from "next/server";
import { registerAgentAccount } from "@/lib/auth/service";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { signupSchema } from "@/lib/validations/schemas";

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
    const message =
      err instanceof Error ? err.message : "Unable to create account.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
