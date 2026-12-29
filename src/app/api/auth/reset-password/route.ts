import { NextResponse } from "next/server";
import { resetLocalPassword } from "@/lib/auth/service";
import { resetPasswordSchema } from "@/lib/validations/schemas";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  if (!checkRateLimit(`reset-consume:${getClientIp(request)}`, 8, 60_000).allowed)
    return NextResponse.json({ error: "Too many attempts. Try again shortly." }, { status: 429 });
  try {
    const input = resetPasswordSchema.safeParse(await request.json());
    if (!input.success) return NextResponse.json({ error: "Enter a valid reset link and password (8–72 bytes)." }, { status: 400 });
    if (!await resetLocalPassword(input.data.token, input.data.password))
      return NextResponse.json({ error: "This reset link is invalid or expired. Request a new link." }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Unable to reset password. Try again." }, { status: 500 });
  }
}
