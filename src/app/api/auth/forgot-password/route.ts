import { NextResponse } from "next/server";
import { requestPasswordReset } from "@/lib/auth/service";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { forgotPasswordSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`reset:${ip}`, 8, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many password reset requests. Try again shortly." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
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
          : "Reset token recorded in local auth store. Configure NEXT_PUBLIC_SUPABASE_URL & SMTP in .env.local for automated email delivery.",
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
