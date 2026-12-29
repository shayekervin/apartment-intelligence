import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { SignJWT } from "jose";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as authService from "@/lib/auth/service";
import { verifySessionToken } from "@/lib/auth/session";
import { resetPgDatabaseForTests } from "@/lib/db";
import * as clientsRoute from "@/app/api/clients/route";
import * as clientByIdRoute from "@/app/api/clients/[id]/route";
import * as commissionsRoute from "@/app/api/commissions/route";
import * as comparisonsRoute from "@/app/api/comparisons/route";
import * as intakeSyncRoute from "@/app/api/intake/sync/route";
import * as leadsRoute from "@/app/api/leads/route";
import * as leadIntakeRoute from "@/app/api/leads/[id]/intake/route";
import * as profileRoute from "@/app/api/profile/route";
import * as propertiesRoute from "@/app/api/properties/route";
import * as propertyByIdRoute from "@/app/api/properties/[id]/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as toursRoute from "@/app/api/tours/route";

const secret = randomBytes(32).toString("hex");
const expectedSecurityHeaders = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const missingId = "00000000-0000-4000-8000-000000000000";

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate port")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function stopProcessGroup(pid: number): Promise<void> {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    return;
  }

  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      process.kill(-pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Process group already exited.
  }
}

describe("security headers, private cache-control, and JWT algorithm pinning", () => {
  let agent: Awaited<ReturnType<typeof authService.registerAgentAccount>>;
  const previousTestDbUri = process.env.PAI_TEST_DB_URI;

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    await resetPgDatabaseForTests();
    agent = await authService.registerAgentAccount(
      {
        fullName: "Headers Test Agent",
        email: "headers@security.test",
        password: "HeadersPassword123!",
      },
      { skipCookie: true }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    if (previousTestDbUri === undefined) {
      delete process.env.PAI_TEST_DB_URI;
    } else {
      process.env.PAI_TEST_DB_URI = previousTestDbUri;
    }
  });

  it("configures the expected security headers without a strict CSP in next.config.mjs", async () => {
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
    vi.stubEnv("PAI_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("PAI_TEST_DB_URI", "");
    vi.stubEnv("PAI_ISOLATED_PREVIEW", "");

    const { default: nextConfig } = await import("../next.config.mjs");
    expect(typeof nextConfig.headers).toBe("function");
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe("/:path*");

    const map = Object.fromEntries(
      rules[0].headers.map((h: { key: string; value: string }) => [
        h.key.toLowerCase(),
        h.value,
      ])
    );
    expect(map).toEqual(expectedSecurityHeaders);
    expect(map["content-security-policy"]).toBeUndefined();
  });

  it(
    "sends security headers and private no-store on a live Next.js response",
    async () => {
      const port = await findFreePort();
      const nextBin = path.resolve(process.cwd(), "node_modules/.bin/next");
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_ENV: "development",
        NEXT_TELEMETRY_DISABLED: "1",
        PAI_DB_URI: "memory://",
        LOCAL_AUTH_JWT_SECRET: secret,
      };
      delete env.NEXT_PUBLIC_SUPABASE_URL;
      delete env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      delete env.PAI_ISOLATED_PREVIEW;
      delete env.PAI_TEST_DB_URI;

      const child = spawn(nextBin, ["dev", "-H", "127.0.0.1", "-p", String(port)], {
        cwd: process.cwd(),
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });

      try {
        const deadline = Date.now() + 45_000;
        let response: Response | null = null;
        while (Date.now() < deadline) {
          if (child.exitCode !== null) {
            throw new Error(`next dev exited early (${child.exitCode}): ${stderr}`);
          }
          try {
            response = await fetch(`http://127.0.0.1:${port}/api/profile`);
            break;
          } catch {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }

        if (!response) {
          throw new Error(`Timed out waiting for next dev response. stderr: ${stderr}`);
        }

        expect(response.status).toBe(401);
        for (const [key, value] of Object.entries(expectedSecurityHeaders)) {
          expect(response.headers.get(key)).toBe(value);
        }
        expect(response.headers.get("content-security-policy")).toBeNull();
        expect(response.headers.get("cache-control")).toBe("private, no-store");
      } finally {
        if (child.pid) {
          await stopProcessGroup(child.pid);
        }
      }
    },
    60_000
  );

  it("sets Cache-Control: private, no-store on unauthenticated 401 responses for all 12 authenticated GET routes", async () => {
    vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(null);

    const responses = await Promise.all([
      clientsRoute.GET(new Request("http://localhost/api/clients")),
      clientByIdRoute.GET(new Request(`http://localhost/api/clients/${missingId}`), {
        params: Promise.resolve({ id: missingId }),
      }),
      commissionsRoute.GET(),
      comparisonsRoute.GET(),
      intakeSyncRoute.GET(new Request("http://localhost/api/intake/sync")),
      leadsRoute.GET(),
      leadIntakeRoute.GET(new Request(`http://localhost/api/leads/${missingId}/intake`), {
        params: Promise.resolve({ id: missingId }),
      }),
      profileRoute.GET(),
      propertiesRoute.GET(new Request("http://localhost/api/properties")),
      propertyByIdRoute.GET(new Request(`http://localhost/api/properties/${missingId}`), {
        params: Promise.resolve({ id: missingId }),
      }),
      tasksRoute.GET(),
      toursRoute.GET(),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("sets Cache-Control: private, no-store on authenticated 200 responses for private GET routes", async () => {
    vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue({
      authUserId: agent.authUserId,
      profile: agent.profile,
    });

    const responses = await Promise.all([
      profileRoute.GET(),
      clientsRoute.GET(new Request("http://localhost/api/clients")),
      commissionsRoute.GET(),
      comparisonsRoute.GET(),
      leadsRoute.GET(),
      propertiesRoute.GET(new Request("http://localhost/api/properties")),
      tasksRoute.GET(),
      toursRoute.GET(),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("accepts HS256 JWTs and rejects HS384, HS512, and alg=none tokens", async () => {
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
    const key = new TextEncoder().encode(secret);
    const claims = {
      sub: "jwt-alg-test",
      email: "alg@security.test",
      role: "authenticated" as const,
    };

    const signWith = (alg: "HS256" | "HS384" | "HS512") =>
      new SignJWT({ email: claims.email, role: claims.role })
        .setProtectedHeader({ alg })
        .setSubject(claims.sub)
        .setIssuedAt()
        .setExpirationTime("7d")
        .sign(key);

    await expect(verifySessionToken(await signWith("HS256"))).resolves.toMatchObject(claims);
    await expect(verifySessionToken(await signWith("HS384"))).resolves.toBeNull();
    await expect(verifySessionToken(await signWith("HS512"))).resolves.toBeNull();

    const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const unsignedNone = `${encode({ alg: "none", typ: "JWT" })}.${encode({
      ...claims,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    })}.`;
    await expect(verifySessionToken(unsignedNone)).resolves.toBeNull();
  });
});
