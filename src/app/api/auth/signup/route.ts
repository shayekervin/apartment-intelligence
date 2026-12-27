import { NextResponse } from "next/server";
import { registerAgentAccount } from "@/lib/auth/service";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { signupSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`signup:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many signup attempts. Please wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  if (process.env.PAI_PRIVATE_PILOT === "1") {
    return NextResponse.json(
      { error: "This private pilot is invite-only. Sign in with your pilot account." },
      { status: 403 }
    );
  }

  try {
    const body = await readBoundedJson(request, 4096);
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
  } catch {
    return NextResponse.json({ error: "Unable to create account." }, { status: 400 });
  }
}
