import { NextResponse } from "next/server";
import { authenticateAgent } from "@/lib/auth/service";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { loginSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`login:${ip}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute and try again." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid credentials." },
        { status: 400 }
      );
    }

    const { profile } = await authenticateAgent(
      parsed.data.email,
      parsed.data.password
    );
    return NextResponse.json({ profile });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid email or password.";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
