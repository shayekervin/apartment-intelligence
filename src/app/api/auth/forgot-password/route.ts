import { NextResponse } from "next/server";
import { requestPasswordReset } from "@/lib/auth/service";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { forgotPasswordSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`reset:${ip}`, 8, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many password reset requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = await readBoundedJson(request, 4096);
    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Enter a valid email." },
        { status: 400 }
      );
    }

    const result = await requestPasswordReset(parsed.data.email);
    return NextResponse.json({
      ok: true,
      mode: result.mode,
      message:
        result.mode === "supabase"
          ? "If an account exists for that email, a password reset link has been dispatched via Supabase Auth."
          : "Automated password reset is unavailable in this local workspace. Contact your workspace administrator.",
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
