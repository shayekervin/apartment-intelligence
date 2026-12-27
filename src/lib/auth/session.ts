import { randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { z } from "zod";
import { withSystemAuthDb } from "@/lib/db";

export const SESSION_COOKIE_NAME = "pai_session";
const sessionSeconds = 7 * 24 * 60 * 60;

// Next.js may load separate copies of a module in development. Use a single
// ephemeral process key, never a known secret shared by different installs.
declare global {
  var __paiDevelopmentKey: Uint8Array | undefined;
}

function getJwtSecret(): Uint8Array {
  const secret = process.env.LOCAL_AUTH_JWT_SECRET?.trim();
  // Reject the checked-in .env.example placeholder and former dev default.
  if (secret && !/^(change-this|project-apartment-intelligence-local-dev-)/i.test(secret)) {
    if (Buffer.byteLength(secret) < 32) {
      throw new Error("LOCAL_AUTH_JWT_SECRET must contain at least 32 bytes.");
    }
    return new TextEncoder().encode(secret);
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Configure a private LOCAL_AUTH_JWT_SECRET for local sessions.");
  }
  return (globalThis.__paiDevelopmentKey ??= randomBytes(32));
}

// Fail before creating an account if this server cannot issue a session.
export function assertLocalSessionReady(): void {
  getJwtSecret();
}

const sessionSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().email(),
  role: z.literal("authenticated"),
  jti: z.string().uuid(),
});

export type SessionClaims = Omit<z.infer<typeof sessionSchema>, "jti">;

export async function signSessionToken(claims: SessionClaims): Promise<string> {
  const id = randomUUID();
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
  const token = await new SignJWT({ email: claims.email, role: claims.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setJti(id)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(getJwtSecret());

  // Only the identifier is persisted. A valid signature alone cannot restore
  // a signed-out session, including after a process restart.
  await withSystemAuthDb(async (tx) => {
    await tx.query("DELETE FROM private.local_sessions WHERE expires_at <= now()");
    await tx.query(
      "INSERT INTO private.local_sessions(id, user_id, expires_at) VALUES ($1, $2, to_timestamp($3))",
      [id, claims.sub, expires]
    );
  });
  return token;
}

async function readSignedClaims(token: string) {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      algorithms: ["HS256"],
      requiredClaims: ["exp", "iat"],
      maxTokenAge: sessionSeconds,
    });
    return sessionSchema.parse(payload);
  } catch {
    return null;
  }
}

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  const claims = await readSignedClaims(token);
  if (!claims) return null;
  const { jti, ...identity } = claims;
  const session = await withSystemAuthDb((tx) =>
    tx.query(
      "SELECT 1 FROM private.local_sessions WHERE id = $1 AND user_id = $2 AND expires_at > now()",
      [jti, identity.sub]
    )
  );
  return session.rows.length ? identity : null;
}

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export async function setLocalSessionCookie(claims: SessionClaims): Promise<void> {
  const token = await signSessionToken(claims);
  (await cookies()).set(SESSION_COOKIE_NAME, token, cookieOptions(sessionSeconds));
}

export async function clearLocalSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const claims = token && await readSignedClaims(token);
  if (claims) {
    await withSystemAuthDb((tx) =>
      tx.query("DELETE FROM private.local_sessions WHERE id = $1 AND user_id = $2", [
        claims.jti, claims.sub,
      ])
    );
  }
  cookieStore.set(SESSION_COOKIE_NAME, "", cookieOptions(0));
}

export async function readLocalSessionClaims(): Promise<SessionClaims | null> {
  const raw = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  return raw ? verifySessionToken(raw) : null;
}
