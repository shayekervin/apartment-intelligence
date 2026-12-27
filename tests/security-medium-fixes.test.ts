import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
import { randomBytes } from "node:crypto";
import { POST as chat } from "@/app/api/concierge/[agentSlug]/chat/route";
import { seedCommunities } from "../scripts/pilot-seed";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { GET as getClient } from "@/app/api/clients/[id]/route";
import { POST as addProperty } from "@/app/api/properties/route";
import { POST as intake } from "@/app/api/intake/route";
import { SESSION_COOKIE_NAME, verifySessionToken, signSessionToken } from "@/lib/auth/session";
import { safeExternalUrl } from "@/lib/utils";
import { registerAgentAccount } from "@/lib/auth/service";
import {
  addInteractionRecord,
  createClientRecord,
  createTaskRecord,
  createTourRecord,
} from "@/lib/services/crm";
import {
  createComparisonReportRecord,
  getPublicComparisonByShareToken,
} from "@/lib/services/comparisons";
import { createSharedProperty } from "@/lib/services/properties";
import {
  extractedPreferencesSchema,
  profileUpdateSchema,
  propertyCreateSchema,
  pricingCreateSchema,
} from "@/lib/validations/schemas";
import {
  MAX_RATE_LIMIT_BUCKETS,
  checkRateLimit,
  getClientIp,
  getRateLimitBucketCount,
  readBoundedJson,
} from "@/lib/security/rate-limit";

const cookieJar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => cookieJar }));

function jsonRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://example.test/", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("Security review and pilot boundaries", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    await resetPgDatabaseForTests();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  it("H1 and L4: missing or weak production keys fail closed and login hides errors", async () => {
    const credentials = { email: "session@medium.test", password: randomBytes(24).toString("hex") };
    const account = await registerAgentAccount(
      { fullName: "Session Agent", ...credentials },
      { skipCookie: true }
    );
    vi.stubEnv("NODE_ENV", "production");
    const claims = { role: "authenticated" as const, sub: account.authUserId, email: credentials.email };
    for (const secret of [undefined, "   ", "short", "change-this-" + "x".repeat(40)]) {
      vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
      await expect(signSessionToken(claims)).rejects.toThrow(/LOCAL_AUTH_JWT_SECRET/);
    }
    const denied = await login(jsonRequest(credentials));
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "Invalid email or password." });
    expect(cookieJar.set).not.toHaveBeenCalled();
  });

  it("revokes only the signed-out session and enforces server expiration and cookie flags", async () => {
    const credentials = { email: "logout@medium.test", password: randomBytes(24).toString("hex") };
    const account = await registerAgentAccount(
      { fullName: "Logout Agent", ...credentials },
      { skipCookie: true }
    );
    vi.stubEnv("NODE_ENV", "production");
    const key = randomBytes(32).toString("hex");
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", key);
    const loggedIn = await login(jsonRequest(credentials));
    expect(loggedIn.status).toBe(200);
    const [name, token, options] = cookieJar.set.mock.calls[0];
    expect(name).toBe(SESSION_COOKIE_NAME);
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    const claims = await verifySessionToken(token);
    expect(claims?.sub).toBe(account.authUserId);
    expect(await verifySessionToken(token + "x")).toBeNull();
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", undefined);
    expect(await verifySessionToken(token)).toBeNull();
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", key);
    const other = await signSessionToken(claims!);
    cookieJar.get.mockReturnValue({ value: token });
    const db = await getPgDatabase();
    await expect(withTenantDb(account.authUserId, tx =>
      tx.query("select * from private.local_sessions")
    )).rejects.toThrow(/permission denied/);
    expect((await logout(jsonRequest({}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await logout(jsonRequest({}))).status).toBe(200);
    expect(cookieJar.set).toHaveBeenLastCalledWith(
      name, "", expect.objectContaining({ maxAge: 0, httpOnly: true, secure: true })
    );
    expect(await verifySessionToken(token)).toBeNull();
    expect(await verifySessionToken(other)).toEqual(claims);
    const afterLogout = await getClient(jsonRequest({}), { params: Promise.resolve({ id: "malformed" }) });
    expect(afterLogout.status).toBe(401);
    await db.query("update private.local_sessions set expires_at=now() where user_id=$1", [account.authUserId]);
    expect(await verifySessionToken(other)).toBeNull();
  });

  it("L2 and L5: validates paths and intake reports, restricts shared writes to admins", async () => {
    const account = await registerAgentAccount({
      fullName: "Catalog Agent", email: "catalog@medium.test", password: randomBytes(24).toString("hex"),
    }, { skipCookie: true });
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", randomBytes(32).toString("hex"));
    const token = await signSessionToken({
      sub: account.authUserId, email: account.profile.email, role: "authenticated",
    });
    cookieJar.get.mockReturnValue({ value: token });
    const db = await getPgDatabase();
    const invalid = await getClient(jsonRequest({}), { params: Promise.resolve({ id: "malformed" }) });
    expect(invalid.status).toBe(400);
    const blocked = await addProperty(jsonRequest({ property_name: "Test" }));
    expect(blocked.status).toBe(403);

    await db.query("insert into intake.admins(user_id) values($1)", [account.authUserId]);
    const report = {
      action: "report", group: "city", area: "Dallas", issue: "", provider: "", offset: 0, search: "",
    };
    const headers = { origin: "https://example.test", host: "example.test" };
    expect((await intake(jsonRequest(report, headers))).status).toBe(200);
    for (const key of ["area", "issue", "provider"]) {
      const invalidReport = await intake(jsonRequest({ ...report, [key]: "x".repeat(201) }, headers));
      expect(invalidReport.status).toBe(400);
    }
  });

  it("H2: rejects unsafe links in writes and renders only web links from storage", () => {
    const profile = { fullName: "Test Locator", agentSlug: "test" };
    for (const url of ["javascript:void(0)", "data:text/plain,unsafe", "file:///index.html"]) {
      expect(profileUpdateSchema.safeParse({ ...profile, iabsUrl: url }).success).toBe(false);
      expect(profileUpdateSchema.safeParse({ ...profile, consumerProtectionUrl: url }).success).toBe(false);
      expect(propertyCreateSchema.partial().safeParse({ website_url: url }).success).toBe(false);
      expect(propertyCreateSchema.partial().safeParse({ source_url: url }).success).toBe(false);
      expect(pricingCreateSchema.safeParse({ source_url: url }).success).toBe(false);
      expect(safeExternalUrl(url)).toBeUndefined();
    }
    const url = "https://example.invalid/disclosure";
    expect(safeExternalUrl(url)).toBe(url);
    expect(profileUpdateSchema.safeParse({ ...profile, iabsUrl: url }).success).toBe(true);
    expect(pricingCreateSchema.safeParse({ source_url: url }).success).toBe(true);
  });

  it("disables private-pilot signup and bounds JSON during streaming before validation", async () => {
    vi.stubEnv("PAI_PRIVATE_PILOT", "1");
    expect((await signup(jsonRequest({}))).status).toBe(403);
    expect(await readBoundedJson(jsonRequest({ ok: true }))).toEqual({ ok: true });
    expect(await readBoundedJson(jsonRequest("é".repeat(20)), 30)).toBeUndefined();
    expect(await readBoundedJson(jsonRequest({}, { "content-type": "text/plain" }))).toBeUndefined();
    expect((await login(jsonRequest({ message: "x".repeat(5000) }))).status).toBe(400);
  });

  it("applies the chat limit even when a local caller rotates forwarding headers", async () => {
    vi.stubEnv("VERCEL", undefined);
    const context = { params: Promise.resolve({ agentSlug: "demo" }) };
    for (let n = 1; n <= 26; n++) {
      const request = jsonRequest({ message: "" }, {
        "x-forwarded-for": "192.0.2." + n,
        "x-real-ip": "192.0.2." + n,
        "x-vercel-forwarded-for": "192.0.2." + n,
      });
      const response = await chat(request, context);
      expect(response.status).toBe(n <= 25 ? 400 : 429);
      if (n === 26) expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
  });

  it("M1: database generated passport tokens use cryptographic randomness", async () => {
    const pg = await getPgDatabase();
    const def = await pg.query<{ src: string }>(
      "SELECT pg_get_functiondef('private.ensure_tour_passport_token'::regproc) AS src"
    );
    expect(def.rows[0].src).not.toMatch(/md5\(/);
    expect(def.rows[0].src).not.toMatch(/random\(\)/);
    expect(def.rows[0].src).toMatch(/gen_random_uuid\(\)/);

    const agent = await registerAgentAccount(
      { fullName: "Token Agent", email: "token@medium.test", password: "TokenPassword123!" },
      { skipCookie: true }
    );
    const client = await createClientRecord(agent.authUserId, agent.profile.id, {
      full_name: "Token Renter",
    });
    await pg.query("insert into intake.admins(user_id) values($1)", [agent.authUserId]);
    const property = await createSharedProperty(agent.authUserId, {
      property_name: "Token Test Court",
      address: "1 Token St",
      city: "Dallas",
      postal_code: "75201",
    });

    // Simulate the concierge lead path, which inserts tours without a passport token.
    const tokens = await withTenantDb(agent.authUserId, async (tx) => {
      const out: string[] = [];
      for (let i = 0; i < 3; i++) {
        const res = await tx.query<{ passport_token: string }>(
          `INSERT INTO public.tours (agent_id, client_id, property_id, scheduled_at, status)
           VALUES ($1, $2, $3, NOW() + ($4 || ' days')::interval, 'REQUESTED')
           RETURNING passport_token`,
          [agent.profile.id, client.id, property.id, String(10 + i)]
        );
        out.push(res.rows[0].passport_token);
      }
      return out;
    });
    for (const token of tokens) {
      expect(token).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(new Set(tokens).size).toBe(3);
  });

  it("M2 and M3: public comparisons hide internal ids and writes reject another agent's client", async () => {
    const owner = await registerAgentAccount(
      { fullName: "Owner Agent", email: "owner@medium.test", password: "OwnerPassword123!" },
      { skipCookie: true }
    );
    const outsider = await registerAgentAccount(
      { fullName: "Outsider Agent", email: "outsider@medium.test", password: "OutsiderPassword123!" },
      { skipCookie: true }
    );
    const ownerClient = await createClientRecord(owner.authUserId, owner.profile.id, {
      full_name: "Owner Renter",
    });
    const db = await getPgDatabase();
    await db.query("insert into intake.admins(user_id) values($1)", [owner.authUserId]);
    const [propertyId] = await seedCommunities(owner.authUserId);

    const comparison = await createComparisonReportRecord(owner.authUserId, owner.profile.id, {
      client_id: ownerClient.id,
      title: "Owner shortlist",
      status: "SHARED",
      properties: [{ property_id: propertyId }],
    });

    const publicReport = await getPublicComparisonByShareToken(comparison.share_token);
    expect(publicReport).not.toBeNull();
    expect(publicReport?.items.length).toBe(1);
    expect(publicReport?.agent?.full_name).toBe("Owner Agent");
    expect(publicReport?.client_id).toBeNull();
    expect(publicReport?.agent_id).toBe("");

    const raw = await withAnonDb(async (tx) => {
      const res = await tx.query<{ payload: Record<string, unknown> }>(
        "SELECT public.get_public_comparison_by_token($1) AS payload",
        [comparison.share_token]
      );
      return res.rows[0].payload;
    });
    expect(raw).not.toHaveProperty("client_id");
    expect(raw).not.toHaveProperty("agent_id");
    expect(raw.agent as Record<string, unknown>).not.toHaveProperty("id");
    expect(JSON.stringify(raw)).not.toContain(ownerClient.id);
    expect(JSON.stringify(raw)).not.toContain(owner.profile.id);

    // App layer rejects cross agent client references.
    await expect(
      createTourRecord(outsider.authUserId, outsider.profile.id, {
        client_id: ownerClient.id,
        property_id: propertyId,
        scheduled_at: "2099-03-01T15:00:00Z",
      })
    ).rejects.toThrow(/Client not found/);
    await expect(
      createTaskRecord(outsider.authUserId, outsider.profile.id, {
        client_id: ownerClient.id,
        title: "Cross tenant task",
      })
    ).rejects.toThrow(/Client not found/);
    await expect(
      addInteractionRecord(outsider.authUserId, outsider.profile.id, {
        client_id: ownerClient.id,
        interaction_type: "NOTE",
        content: "Cross tenant note",
      })
    ).rejects.toThrow(/Client not found/);
    await expect(
      createComparisonReportRecord(outsider.authUserId, outsider.profile.id, {
        client_id: ownerClient.id,
        title: "Cross tenant comparison",
        properties: [{ property_id: propertyId }],
      })
    ).rejects.toThrow(/Client not found/);

    // Database layer rejects direct writes that bypass the app checks.
    await expect(
      withTenantDb(outsider.authUserId, (tx) =>
        tx.query(
          `INSERT INTO public.tasks (agent_id, client_id, title) VALUES ($1, $2, 'Direct cross tenant task')`,
          [outsider.profile.id, ownerClient.id]
        )
      )
    ).rejects.toThrow(/row-level security/i);
    await expect(
      withTenantDb(outsider.authUserId, (tx) =>
        tx.query(
          `INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
           VALUES ($1, $2, 'NOTE', 'Direct cross tenant note')`,
          [outsider.profile.id, ownerClient.id]
        )
      )
    ).rejects.toThrow(/row-level security/i);

    // The owner can still write against their own client, and tasks without a client still work.
    const ownTask = await createTaskRecord(owner.authUserId, owner.profile.id, {
      client_id: ownerClient.id,
      title: "Owner task",
    });
    expect(ownTask.client_id).toBe(ownerClient.id);
    const unlinked = await createTaskRecord(outsider.authUserId, outsider.profile.id, {
      title: "Unlinked task",
    });
    expect(unlinked.client_id ?? null).toBeNull();
  });

  it("M4: extracted preferences reject oversized arrays and strings", () => {
    expect(
      extractedPreferencesSchema.safeParse({
        preferred_cities: Array.from({ length: 21 }, (_, i) => `City ${i}`),
      }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({ amenities: ["x".repeat(81)] }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({ additional_requirements: "x".repeat(1501) }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({
        preferred_cities: ["Dallas"],
        amenities: ["Pool"],
        additional_requirements: "Near a park",
      }).success
    ).toBe(true);
  });

  it("M5: ignores untrusted proxies, validates managed IPs and caps memory", () => {
    const req = (ip: string) => jsonRequest({}, {
      "x-vercel-forwarded-for": ip,
      "x-real-ip": "198.51.100.2",
      "x-forwarded-for": "192.0.2.99",
    });
    vi.stubEnv("VERCEL", undefined);
    expect(getClientIp(req("203.0.113.10"))).toBe("unknown");
    vi.stubEnv("VERCEL", "1");
    expect(getClientIp(req("203.0.113.10"))).toBe("203.0.113.10");
    expect(getClientIp(req("2001:DB8::1"))).toBe("2001:db8::1");
    for (const value of ["", "192.0.2.1, 1.1.1.1", "999.999.999.999", "abcd", "a".repeat(500)]) {
      expect(getClientIp(req(value))).toBe("unknown");
    }
    vi.useFakeTimers();
    expect(checkRateLimit("window", 1, 1000).allowed).toBe(true);
    expect(checkRateLimit("window", 1, 1000).allowed).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(checkRateLimit("window", 1, 1000).allowed).toBe(true);
    vi.useRealTimers();

    for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS + 250; i++) {
      checkRateLimit(`cap-test-${i}`, 5, 60_000);
    }
    expect(getRateLimitBucketCount()).toBeLessThanOrEqual(MAX_RATE_LIMIT_BUCKETS);
  });
});
