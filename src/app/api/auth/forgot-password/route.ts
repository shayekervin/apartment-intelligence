import { after, NextResponse } from "next/server";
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

    after(async () => {
      try { await requestPasswordReset(parsed.data.email); }
      catch { console.warn("Password reset delivery could not be completed."); }
    });
    return NextResponse.json({ ok: true, message: "If an account exists for that email, a password reset link will be sent." });
  } catch {
    return NextResponse.json(
      { error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
