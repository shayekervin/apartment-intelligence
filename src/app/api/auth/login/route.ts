import { NextResponse } from "next/server";
import { authenticateAgent } from "@/lib/auth/service";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { loginSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`login:${ip}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = await readBoundedJson(request, 4096);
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
  } catch {
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
}
