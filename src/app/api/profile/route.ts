import { NextResponse } from "next/server";
import {
  getCurrentAgentSession,
  updateAgentProfile,
} from "@/lib/auth/service";
import { profileUpdateSchema } from "@/lib/validations/schemas";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const PROFILE_PATCH_KNOWN_ERRORS = [
  "Agent slug cannot be empty.",
  "That concierge URL slug is already claimed by another locator.",
  {
    match: /profiles_agent_slug_key/i,
    message: "That concierge URL slug is already claimed by another locator.",
  },
] as const;

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  return NextResponse.json(
    { profile: session.profile },
    { headers: PRIVATE_NO_STORE_HEADERS }
  );
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = profileUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid profile update." },
        { status: 400 }
      );
    }

    const profile = await updateAgentProfile(session.authUserId, parsed.data);
    return NextResponse.json({ profile });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Failed to update profile.",
      PROFILE_PATCH_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
