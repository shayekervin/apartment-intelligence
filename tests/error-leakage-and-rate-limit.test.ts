import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authService from "@/lib/auth/service";
import * as intakeAdmin from "@/lib/auth/intake-admin";
import * as intakeServer from "@/lib/intake/server";
import * as aiLocator from "@/lib/services/ai-locator";
import * as crm from "@/lib/services/crm";
import * as commissions from "@/lib/services/commissions";
import * as comparisons from "@/lib/services/comparisons";
import * as concierge from "@/lib/services/concierge";
import * as properties from "@/lib/services/properties";
import {
  MAX_RATE_LIMIT_BUCKETS,
  checkRateLimit,
  getClientIp,
  getRateLimitBucketCount,
  resetRateLimitStoreForTests,
} from "@/lib/security/rate-limit";
import * as intakeRoute from "@/app/api/intake/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as clientsRoute from "@/app/api/clients/route";
import * as clientByIdRoute from "@/app/api/clients/[id]/route";
import * as preferencesRoute from "@/app/api/clients/[id]/preferences/route";
import * as interactionsRoute from "@/app/api/interactions/route";
import * as leadsRoute from "@/app/api/leads/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as toursRoute from "@/app/api/tours/route";
import * as commissionsRoute from "@/app/api/commissions/route";
import * as profileRoute from "@/app/api/profile/route";
import * as comparisonsRoute from "@/app/api/comparisons/route";
import * as comparisonFeedbackRoute from "@/app/api/comparisons/[shareToken]/feedback/route";
import * as aiSearchRoute from "@/app/api/ai/search/route";
import * as propertiesRoute from "@/app/api/properties/route";
import * as passportRoute from "@/app/api/tours/[passportToken]/passport/route";
import * as conciergeChatRoute from "@/app/api/concierge/[agentSlug]/chat/route";
import * as conciergeLeadRoute from "@/app/api/concierge/[agentSlug]/lead/route";

const ID = "11111111-1111-4111-8111-111111111111";
const INTERNAL_ERROR_MESSAGE =
  "FATAL: relation public.clients_secret_xyz permission denied at pg_internal_host:5432";

function jsonRequest(url: string, method: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function intakeRequest(body: unknown, headers: Record<string, string>) {
  return intakeRoute.POST(jsonRequest("http://localhost/api/intake", "POST", body, headers));
}

const baseReport = {
  action: "report",
  group: "city",
  area: "",
  issue: "",
  provider: "",
  offset: 0,
  search: "",
};

const sessionFixture = {
  authUserId: ID,
  profile: {
    id: ID,
    auth_user_id: ID,
    full_name: "Test Agent",
    email: "agent@security.test",
    phone: null,
    agent_slug: "test-agent",
    business_name: null,
    profile_image: null,
    bio: null,
    market_focus: "Dallas–Fort Worth, TX",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  },
};

describe("M2 part 2: error leakage, intake hardening, and rate limiter", () => {
  beforeEach(() => {
    resetRateLimitStoreForTests();
  });

  afterEach(() => {
    resetRateLimitStoreForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("/api/intake origin and report bounds", () => {
    it.each(["not a url", "http://[invalid", "://bad"])(
      "returns 400 (not 500) for malformed Origin header (%s)",
      async (origin) => {
        const res = await intakeRequest(baseReport, { origin, host: "localhost" });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: "Invalid origin header." });
      }
    );

    it("keeps returning 403 for missing or mismatched valid Origin headers", async () => {
      const missing = await intakeRequest(baseReport, { host: "localhost" });
      expect(missing.status).toBe(403);

      const mismatched = await intakeRequest(baseReport, {
        origin: "https://evil.example",
        host: "localhost",
      });
      expect(mismatched.status).toBe(403);
    });

    it("rejects oversized area, issue, and provider fields with 400", async () => {
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      vi.spyOn(intakeAdmin, "requireIntakeAdmin").mockResolvedValue({
        ok: true,
        authUserId: ID,
        db: "local-admin",
      });
      const intakeSpy = vi.spyOn(intakeServer, "intake").mockResolvedValue({ ok: true });

      for (const override of [
        { area: "a".repeat(121) },
        { issue: "i".repeat(65) },
        { provider: "p".repeat(65) },
      ]) {
        const res = await intakeRequest(
          { ...baseReport, ...override },
          { origin: "http://localhost", host: "localhost" }
        );
        expect(res.status).toBe(400);
      }
      expect(intakeSpy).not.toHaveBeenCalled();

      const validRes = await intakeRequest(
        {
          ...baseReport,
          area: "a".repeat(120),
          issue: "i".repeat(64),
          provider: "p".repeat(64),
        },
        { origin: "http://localhost", host: "localhost" }
      );
      expect(validRes.status).toBe(200);
      expect(intakeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("rate limiter IP validation and eviction", () => {
    it.each(["::::", "...", "999.999.999.999", "deadbeef", "1.2.3", "2001:db8:::1"])(
      "rejects malformed IP candidate %s via net.isIP()",
      (badIp) => {
        const req = new Request("https://example.test/", {
          headers: { "x-vercel-forwarded-for": badIp },
        });
        expect(getClientIp(req)).toBe("unknown");

        const reqWithFallback = new Request("https://example.test/", {
          headers: {
            "x-vercel-forwarded-for": badIp,
            "x-real-ip": "198.51.100.2",
          },
        });
        expect(getClientIp(reqWithFallback)).toBe("198.51.100.2");
      }
    );

    it("accepts valid IPv4, IPv6, loopback, and IPv4-mapped IPv6 addresses", () => {
      const ip = (value: string) =>
        getClientIp(new Request("https://example.test/", { headers: { "x-real-ip": value } }));

      expect(ip("203.0.113.10")).toBe("203.0.113.10");
      expect(ip("2001:DB8::1")).toBe("2001:db8::1");
      expect(ip("::1")).toBe("::1");
      expect(ip("::ffff:192.0.2.1")).toBe("::ffff:192.0.2.1");
    });

    it("never evicts a blocked bucket when flooded with distinct keys, while still admitting new legitimate visitors", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-29T18:00:00.000Z"));

      const attackerKey = "attacker:203.0.113.9";
      for (let i = 0; i < 3; i++) {
        expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(true);
      }
      expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(false);

      expect(checkRateLimit("early-allowed", 5, 60_000).allowed).toBe(true);
      expect(checkRateLimit("later-allowed", 5, 60_000).allowed).toBe(true);

      for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS + 500; i++) {
        expect(checkRateLimit(`flood-${i}`, 5, 60_000).allowed).toBe(true);
      }

      expect(getRateLimitBucketCount()).toBe(MAX_RATE_LIMIT_BUCKETS);
      expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(false);
      expect(checkRateLimit("legit-visitor:198.51.100.7", 5, 60_000).allowed).toBe(true);

      vi.advanceTimersByTime(60_001);
      expect(checkRateLimit("post-expiry", 5, 60_000).allowed).toBe(true);
      expect(getRateLimitBucketCount()).toBe(1);
    });

    it("rejects new keys only when all tracked buckets are actively blocked, and recovers after expiry", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-29T18:00:00.000Z"));

      for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS; i++) {
        expect(checkRateLimit(`blocked-${i}`, 1, 60_000).allowed).toBe(true);
      }
      expect(getRateLimitBucketCount()).toBe(MAX_RATE_LIMIT_BUCKETS);

      const overflow = checkRateLimit("new-while-all-blocked", 5, 60_000);
      expect(overflow.allowed).toBe(false);
      expect(overflow.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(getRateLimitBucketCount()).toBe(MAX_RATE_LIMIT_BUCKETS);
      expect(checkRateLimit("blocked-0", 1, 60_000).allowed).toBe(false);

      vi.advanceTimersByTime(60_001);
      expect(checkRateLimit("post-expiry", 5, 60_000).allowed).toBe(true);
      expect(getRateLimitBucketCount()).toBe(1);
    });
  });

  describe("API error leakage protection", () => {
    function assertNoLeak(status: number, bodyText: string, expectedStatus: number, expectedError: string) {
      expect(status).toBe(expectedStatus);
      expect(JSON.parse(bodyText)).toEqual({ error: expectedError });
      expect(bodyText).not.toContain("FATAL");
      expect(bodyText).not.toContain("clients_secret_xyz");
      expect(bodyText).not.toContain("pg_internal_host");
    }

    it("returns generic safe messages for unexpected errors without leaking internal details", async () => {
      const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      const internalErr = () => new Error(INTERNAL_ERROR_MESSAGE);

      vi.spyOn(authService, "authenticateAgent").mockRejectedValue(internalErr());
      vi.spyOn(authService, "registerAgentAccount").mockRejectedValue(internalErr());
      vi.spyOn(crm, "createClientRecord").mockRejectedValue(internalErr());
      vi.spyOn(crm, "updateClientRecord").mockRejectedValue(internalErr());
      vi.spyOn(crm, "addInteractionRecord").mockRejectedValue(internalErr());
      vi.spyOn(crm, "createTaskRecord").mockRejectedValue(internalErr());
      vi.spyOn(crm, "createTourRecord").mockRejectedValue(internalErr());
      vi.spyOn(commissions, "createCommissionRecord").mockRejectedValue(internalErr());
      vi.spyOn(authService, "updateAgentProfile").mockRejectedValue(internalErr());
      vi.spyOn(comparisons, "createComparisonReportRecord").mockRejectedValue(internalErr());
      vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValue(internalErr());
      vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValue(internalErr());

      const cases: Array<{ name: string; run: () => Promise<Response>; status: number; error: string }> = [
        {
          name: "POST /api/auth/login",
          status: 401,
          error: "Unable to sign in. Please try again.",
          run: () =>
            loginRoute.POST(
              jsonRequest("http://localhost/api/auth/login", "POST", {
                email: "test@example.test",
                password: "Password123!",
              })
            ),
        },
        {
          name: "POST /api/auth/signup",
          status: 400,
          error: "Unable to create account.",
          run: () =>
            signupRoute.POST(
              jsonRequest("http://localhost/api/auth/signup", "POST", {
                fullName: "Test Agent",
                email: "new@example.test",
                password: "Password123!",
              })
            ),
        },
        {
          name: "POST /api/clients",
          status: 400,
          error: "Failed to create client.",
          run: () =>
            clientsRoute.POST(
              jsonRequest("http://localhost/api/clients", "POST", {
                full_name: "Test Client",
              })
            ),
        },
        {
          name: "PATCH /api/clients/[id]",
          status: 400,
          error: "Failed to update client.",
          run: () =>
            clientByIdRoute.PATCH(
              jsonRequest(`http://localhost/api/clients/${ID}`, "PATCH", {
                full_name: "Updated Client",
              }),
              { params: Promise.resolve({ id: ID }) }
            ),
        },
        {
          name: "POST /api/interactions",
          status: 400,
          error: "Failed to save interaction.",
          run: () =>
            interactionsRoute.POST(
              jsonRequest("http://localhost/api/interactions", "POST", {
                client_id: ID,
                interaction_type: "NOTE",
                content: "Test note",
              })
            ),
        },
        {
          name: "POST /api/tasks",
          status: 400,
          error: "Failed to create task.",
          run: () =>
            tasksRoute.POST(
              jsonRequest("http://localhost/api/tasks", "POST", {
                client_id: ID,
                title: "Test task",
              })
            ),
        },
        {
          name: "POST /api/tours",
          status: 400,
          error: "Failed to schedule tour.",
          run: () =>
            toursRoute.POST(
              jsonRequest("http://localhost/api/tours", "POST", {
                client_id: ID,
                property_id: ID,
                scheduled_at: "2099-03-01T15:00:00Z",
              })
            ),
        },
        {
          name: "POST /api/commissions",
          status: 400,
          error: "Failed to save commission.",
          run: () =>
            commissionsRoute.POST(
              jsonRequest("http://localhost/api/commissions", "POST", {
                client_id: ID,
                monthly_rent: 1500,
                commission_pct: 50,
              })
            ),
        },
        {
          name: "PATCH /api/profile",
          status: 400,
          error: "Failed to update profile.",
          run: () =>
            profileRoute.PATCH(
              jsonRequest("http://localhost/api/profile", "PATCH", {
                fullName: "Updated Agent",
                agentSlug: "updated-agent",
              })
            ),
        },
        {
          name: "POST /api/comparisons",
          status: 400,
          error: "Failed to create comparison report.",
          run: () =>
            comparisonsRoute.POST(
              jsonRequest("http://localhost/api/comparisons", "POST", {
                client_id: ID,
                title: "Shortlist",
                properties: [{ property_id: ID }],
              })
            ),
        },
        {
          name: "POST /api/tours/[passportToken]/passport",
          status: 400,
          error: "Unable to update Tour Passport.",
          run: () =>
            passportRoute.POST(
              jsonRequest("http://localhost/api/tours/token/passport", "POST", {
                post_tour_rating: 4,
              }),
              { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
            ),
        },
        {
          name: "POST /api/concierge/[agentSlug]/lead",
          status: 400,
          error: "Unable to submit inquiry.",
          run: () =>
            conciergeLeadRoute.POST(
              jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
                fullName: "Test Renter",
                email: "renter@example.test",
                consentGranted: true,
                consentText: "I consent to be contacted regarding apartments.",
                criteria: {},
              }),
              { params: Promise.resolve({ agentSlug: "test-agent" }) }
            ),
        },
      ];

      for (const c of cases) {
        const res = await c.run();
        const text = await res.text();
        assertNoLeak(res.status, text, c.status, c.error);
      }
      expect(logSpy).toHaveBeenCalledTimes(cases.length);
    });

    it.each<
      [string, number, string, string, () => Promise<Response>, (thrown: string) => void]
    >([
      [
        "POST /api/auth/login exact",
        401,
        "Invalid email or password.",
        "Invalid email or password.",
        () =>
          loginRoute.POST(
            jsonRequest("http://localhost/api/auth/login", "POST", {
              email: "test@example.test",
              password: "WrongPassword123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "authenticateAgent").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/login Supabase invalid credentials",
        401,
        "Invalid login credentials",
        "Invalid email or password.",
        () =>
          loginRoute.POST(
            jsonRequest("http://localhost/api/auth/login", "POST", {
              email: "test@example.test",
              password: "WrongPassword123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "authenticateAgent").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/login email not confirmed",
        401,
        "Email not confirmed",
        "Please confirm your email address before signing in.",
        () =>
          loginRoute.POST(
            jsonRequest("http://localhost/api/auth/login", "POST", {
              email: "test@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "authenticateAgent").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/login rate limit",
        401,
        "Too many requests: rate limit exceeded",
        "Too many sign-in attempts. Please wait a minute and try again.",
        () =>
          loginRoute.POST(
            jsonRequest("http://localhost/api/auth/login", "POST", {
              email: "test@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "authenticateAgent").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup duplicate exact",
        400,
        "An account with this email address already exists.",
        "An account with this email address already exists.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "dup@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup Supabase already registered",
        400,
        "User already registered",
        "An account with this email address already exists.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "dup@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup slug retry exhausted",
        400,
        "Unable to reserve an agent slug. Please try again.",
        "Unable to reserve an agent slug. Please try again.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "slug@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup rate limit",
        400,
        "For security purposes, you can only request this after 45 seconds.",
        "Too many signup attempts. Please wait a minute and try again.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "rate@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup weak password",
        400,
        "Password should be at least 8 characters.",
        "Choose a stronger password and try again.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "pw@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup invalid email",
        400,
        "Unable to validate email address: invalid format",
        "Enter a valid email address.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "bad@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/auth/signup signups disabled",
        400,
        "Signups not allowed for this instance",
        "New account signups are currently disabled.",
        () =>
          signupRoute.POST(
            jsonRequest("http://localhost/api/auth/signup", "POST", {
              fullName: "Test Agent",
              email: "off@example.test",
              password: "Password123!",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "registerAgentAccount").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/clients/[id] read error",
        400,
        "Unable to read the existing record. Please try again.",
        "Unable to read the existing record. Please try again.",
        () =>
          clientByIdRoute.PATCH(
            jsonRequest(`http://localhost/api/clients/${ID}`, "PATCH", { full_name: "Updated" }),
            { params: Promise.resolve({ id: ID }) }
          ),
        (msg) => {
          vi.spyOn(crm, "updateClientRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PUT /api/clients/[id]/preferences client missing",
        400,
        "Client not found or access denied.",
        "Client not found or access denied.",
        () =>
          preferencesRoute.PUT(
            jsonRequest(`http://localhost/api/clients/${ID}/preferences`, "PUT", { budget_max: 2000 }),
            { params: Promise.resolve({ id: ID }) }
          ),
        (msg) => {
          vi.spyOn(crm, "upsertRenterPreferences").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/interactions client missing",
        400,
        "Client not found.",
        "Client not found.",
        () =>
          interactionsRoute.POST(
            jsonRequest("http://localhost/api/interactions", "POST", {
              client_id: ID,
              interaction_type: "NOTE",
              content: "Test note",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "addInteractionRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/leads read error",
        400,
        "Unable to read the existing record. Please try again.",
        "Unable to read the existing record. Please try again.",
        () =>
          leadsRoute.PATCH(
            jsonRequest("http://localhost/api/leads", "PATCH", { id: ID, status: "CONTACTED" })
          ),
        (msg) => {
          vi.spyOn(crm, "updateLeadStatus").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tasks client missing",
        400,
        "Client not found.",
        "Client not found.",
        () =>
          tasksRoute.POST(
            jsonRequest("http://localhost/api/tasks", "POST", { client_id: ID, title: "Follow up" })
          ),
        (msg) => {
          vi.spyOn(crm, "createTaskRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tasks read error",
        400,
        "Unable to read the existing record. Please try again.",
        "Unable to read the existing record. Please try again.",
        () =>
          tasksRoute.PATCH(
            jsonRequest("http://localhost/api/tasks", "PATCH", { id: ID, status: "COMPLETED" })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTaskStatus").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours client missing",
        400,
        "Client not found.",
        "Client not found.",
        () =>
          toursRoute.POST(
            jsonRequest("http://localhost/api/tours", "POST", {
              client_id: ID,
              property_id: ID,
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "createTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours Central time format",
        400,
        "Choose a date and time in Central time.",
        "Choose a date and time in Central time.",
        () =>
          toursRoute.POST(
            jsonRequest("http://localhost/api/tours", "POST", {
              client_id: ID,
              property_id: ID,
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "createTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours DST ambiguous time",
        400,
        "Choose another time. This Central time is invalid or occurs twice.",
        "Choose another time. This Central time is invalid or occurs twice.",
        () =>
          toursRoute.POST(
            jsonRequest("http://localhost/api/tours", "POST", {
              client_id: ID,
              property_id: ID,
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "createTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tours missing scheduled_at",
        400,
        "Choose a time to confirm this tour.",
        "Choose a time to confirm this tour.",
        () =>
          toursRoute.PATCH(
            jsonRequest("http://localhost/api/tours", "PATCH", {
              id: ID,
              status: "CONFIRMED",
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tours confirm rescheduled time",
        400,
        "Confirm the new appointment time.",
        "Confirm the new appointment time.",
        () =>
          toursRoute.PATCH(
            jsonRequest("http://localhost/api/tours", "PATCH", {
              id: ID,
              status: "CONFIRMED",
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tours Central time format",
        400,
        "Choose a date and time in Central time.",
        "Choose a date and time in Central time.",
        () =>
          toursRoute.PATCH(
            jsonRequest("http://localhost/api/tours", "PATCH", {
              id: ID,
              status: "CONFIRMED",
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tours DST ambiguous time",
        400,
        "Choose another time. This Central time is invalid or occurs twice.",
        "Choose another time. This Central time is invalid or occurs twice.",
        () =>
          toursRoute.PATCH(
            jsonRequest("http://localhost/api/tours", "PATCH", {
              id: ID,
              status: "CONFIRMED",
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/tours read error",
        400,
        "Unable to read the existing record. Please try again.",
        "Unable to read the existing record. Please try again.",
        () =>
          toursRoute.PATCH(
            jsonRequest("http://localhost/api/tours", "PATCH", {
              id: ID,
              status: "CONFIRMED",
              scheduled_at: "2099-03-01T15:00:00Z",
            })
          ),
        (msg) => {
          vi.spyOn(crm, "updateTourRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons client missing",
        400,
        "Client not found.",
        "Client not found.",
        () =>
          comparisonsRoute.POST(
            jsonRequest("http://localhost/api/comparisons", "POST", {
              client_id: ID,
              title: "Shortlist",
              properties: [{ property_id: ID }],
            })
          ),
        (msg) => {
          vi.spyOn(comparisons, "createComparisonReportRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons properties missing",
        400,
        "None of the selected properties could be found.",
        "None of the selected properties could be found.",
        () =>
          comparisonsRoute.POST(
            jsonRequest("http://localhost/api/comparisons", "POST", {
              client_id: ID,
              title: "Shortlist",
              properties: [{ property_id: ID }],
            })
          ),
        (msg) => {
          vi.spyOn(comparisons, "createComparisonReportRecord").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/profile empty slug",
        400,
        "Agent slug cannot be empty.",
        "Agent slug cannot be empty.",
        () =>
          profileRoute.PATCH(
            jsonRequest("http://localhost/api/profile", "PATCH", {
              fullName: "Updated Agent",
              agentSlug: "taken-slug",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "updateAgentProfile").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/profile slug claimed",
        400,
        "That concierge URL slug is already claimed by another locator.",
        "That concierge URL slug is already claimed by another locator.",
        () =>
          profileRoute.PATCH(
            jsonRequest("http://localhost/api/profile", "PATCH", {
              fullName: "Updated Agent",
              agentSlug: "taken-slug",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "updateAgentProfile").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "PATCH /api/profile slug unique constraint",
        400,
        'duplicate key value violates unique constraint "profiles_agent_slug_key"',
        "That concierge URL slug is already claimed by another locator.",
        () =>
          profileRoute.PATCH(
            jsonRequest("http://localhost/api/profile", "PATCH", {
              fullName: "Updated Agent",
              agentSlug: "taken-slug",
            })
          ),
        (msg) => {
          vi.spyOn(authService, "updateAgentProfile").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/ai/search client missing",
        400,
        "Client not found or access denied.",
        "Client not found or access denied.",
        () =>
          aiSearchRoute.POST(
            jsonRequest("http://localhost/api/ai/search", "POST", {
              mode: "execute_search",
              clientId: ID,
              syncClientPreferences: true,
            })
          ),
        (msg) => {
          vi.spyOn(aiLocator, "executeAndPersistAgentSearch").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/ai/search inventory verification failure",
        400,
        "Could not verify inventory",
        "Could not verify inventory.",
        () =>
          aiSearchRoute.POST(
            jsonRequest("http://localhost/api/ai/search", "POST", {
              mode: "execute_search",
              clientId: ID,
              syncClientPreferences: true,
            })
          ),
        (msg) => {
          vi.spyOn(aiLocator, "executeAndPersistAgentSearch").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/chat locator missing",
        400,
        "Apartment locator profile not found.",
        "Apartment locator profile not found.",
        () =>
          conciergeChatRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/chat", "POST", {
              message: "1 bed in Dallas under 1800",
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "runPublicConciergeTurn").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead consent required",
        400,
        "Explicit renter consent is required before saving personal data.",
        "Explicit renter consent is required before saving personal data.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead name and email required",
        400,
        "Renter full name and email are required.",
        "Renter full name and email are required.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead locator missing",
        400,
        "Apartment locator profile not found.",
        "Apartment locator profile not found.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead shortlist limit",
        400,
        "Choose up to three different communities.",
        "Choose up to three different communities.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead tour date invalid",
        400,
        "Choose a valid tour date of today or later.",
        "Choose a valid tour date of today or later.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/concierge/[agentSlug]/lead inventory changed",
        400,
        "Inventory changed. Refresh your search or clear your selections.",
        "Inventory changed. Refresh your search or clear your selections.",
        () =>
          conciergeLeadRoute.POST(
            jsonRequest("http://localhost/api/concierge/test-agent/lead", "POST", {
              fullName: "Test Renter",
              email: "renter@example.test",
              consentGranted: true,
              consentText: "I consent to be contacted regarding apartments.",
              criteria: {},
            }),
            { params: Promise.resolve({ agentSlug: "test-agent" }) }
          ),
        (msg) => {
          vi.spyOn(concierge, "capturePublicConciergeLead").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons/[shareToken]/feedback invalid token",
        400,
        "Invalid share token.",
        "Invalid share token.",
        () =>
          comparisonFeedbackRoute.POST(
            jsonRequest("http://localhost/api/comparisons/token/feedback", "POST", {
              comparison_property_id: ID,
              renter_reaction: "LOVE",
            }),
            { params: Promise.resolve({ shareToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(comparisons, "submitPublicComparisonFeedback").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons/[shareToken]/feedback invalid reaction",
        400,
        "Invalid reaction value.",
        "Invalid reaction value.",
        () =>
          comparisonFeedbackRoute.POST(
            jsonRequest("http://localhost/api/comparisons/token/feedback", "POST", {
              comparison_property_id: ID,
              renter_reaction: "LOVE",
            }),
            { params: Promise.resolve({ shareToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(comparisons, "submitPublicComparisonFeedback").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons/[shareToken]/feedback report missing",
        400,
        "Comparison report not found or not shared.",
        "Comparison report not found or not shared.",
        () =>
          comparisonFeedbackRoute.POST(
            jsonRequest("http://localhost/api/comparisons/token/feedback", "POST", {
              comparison_property_id: ID,
              renter_reaction: "LOVE",
            }),
            { params: Promise.resolve({ shareToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(comparisons, "submitPublicComparisonFeedback").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/comparisons/[shareToken]/feedback property missing",
        400,
        "Property entry not found in this comparison report.",
        "Property entry not found in this comparison report.",
        () =>
          comparisonFeedbackRoute.POST(
            jsonRequest("http://localhost/api/comparisons/token/feedback", "POST", {
              comparison_property_id: ID,
              renter_reaction: "LOVE",
            }),
            { params: Promise.resolve({ shareToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(comparisons, "submitPublicComparisonFeedback").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours/[passportToken]/passport invalid token",
        400,
        "Invalid tour passport token.",
        "Invalid tour passport token.",
        () =>
          passportRoute.POST(
            jsonRequest("http://localhost/api/tours/token/passport", "POST", {
              post_tour_feedback: "Feedback",
            }),
            { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours/[passportToken]/passport rating range",
        400,
        "Rating must be between 1 and 5.",
        "Rating must be between 1 and 5.",
        () =>
          passportRoute.POST(
            jsonRequest("http://localhost/api/tours/token/passport", "POST", {
              post_tour_feedback: "Feedback",
            }),
            { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours/[passportToken]/passport not found",
        400,
        "Tour passport not found.",
        "Tour passport not found.",
        () =>
          passportRoute.POST(
            jsonRequest("http://localhost/api/tours/token/passport", "POST", {
              post_tour_feedback: "Feedback",
            }),
            { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValueOnce(new Error(msg));
        },
      ],
      [
        "POST /api/tours/[passportToken]/passport cancelled",
        400,
        "Cancelled tours cannot be updated.",
        "Cancelled tours cannot be updated.",
        () =>
          passportRoute.POST(
            jsonRequest("http://localhost/api/tours/token/passport", "POST", {
              post_tour_feedback: "Feedback",
            }),
            { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
          ),
        (msg) => {
          vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValueOnce(new Error(msg));
        },
      ],
    ])(
      "preserves allowlisted domain error for %s",
      async (_name, expectedStatus, thrown, expectedMessage, invoke, arrange) => {
        resetRateLimitStoreForTests();
        vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
        arrange(thrown);
        const res = await invoke();
        expect(res.status).toBe(expectedStatus);
        expect(await res.json()).toEqual({ error: expectedMessage });
      }
    );

    it("returns the invalid due date error from POST /api/tasks", async () => {
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      const thrown = await crm
        .createTaskRecord(ID, ID, { title: "Follow up", due_date: "not-a-date" })
        .then(
          () => null,
          (err: unknown) => err
        );
      expect(thrown).toBeInstanceOf(Error);
      vi.spyOn(crm, "createTaskRecord").mockRejectedValueOnce(thrown);

      const res = await tasksRoute.POST(
        jsonRequest("http://localhost/api/tasks", "POST", { client_id: ID, title: "Follow up" })
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid due date." });
    });

    it("redacts unavailable Supabase client errors from POST /api/tasks", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      vi.spyOn(crm, "createTaskRecord").mockRejectedValueOnce(
        new Error("Supabase client unavailable.")
      );

      const res = await tasksRoute.POST(
        jsonRequest("http://localhost/api/tasks", "POST", { client_id: ID, title: "Follow up" })
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Failed to create task." });
    });

    it("deliberately redacts internal service error strings to generic route fallbacks", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      vi.spyOn(intakeAdmin, "requireIntakeAdmin").mockResolvedValue({
        ok: true,
        authUserId: ID,
        db: "local-admin",
      });

      vi.spyOn(crm, "createClientRecord").mockRejectedValueOnce(
        new Error("Supabase client unavailable.")
      );
      const clientRes = await clientsRoute.POST(
        jsonRequest("http://localhost/api/clients", "POST", { full_name: "Test Client" })
      );
      expect(clientRes.status).toBe(400);
      expect(await clientRes.json()).toEqual({ error: "Failed to create client." });

      vi.spyOn(authService, "authenticateAgent").mockRejectedValueOnce(
        new Error("Agent profile record not found.")
      );
      const loginRes = await loginRoute.POST(
        jsonRequest("http://localhost/api/auth/login", "POST", {
          email: "test@example.test",
          password: "Password123!",
        })
      );
      expect(loginRes.status).toBe(401);
      expect(await loginRes.json()).toEqual({ error: "Unable to sign in. Please try again." });

      vi.spyOn(properties, "createSharedProperty").mockRejectedValueOnce(
        new Error("Property data unavailable.")
      );
      const propRes1 = await propertiesRoute.POST(
        jsonRequest("http://localhost/api/properties", "POST", {
          property_name: "Fixture Flats",
          address: "100 Main St",
          city: "Dallas",
          postal_code: "75201",
        })
      );
      expect(propRes1.status).toBe(400);
      expect(await propRes1.json()).toEqual({ error: "Failed to create property." });

      vi.spyOn(comparisons, "createComparisonReportRecord").mockRejectedValueOnce(
        new Error("Failed to reload created comparison report.")
      );
      const compRes = await comparisonsRoute.POST(
        jsonRequest("http://localhost/api/comparisons", "POST", {
          client_id: ID,
          title: "Shortlist",
          properties: [{ property_id: ID }],
        })
      );
      expect(compRes.status).toBe(400);
      expect(await compRes.json()).toEqual({ error: "Failed to create comparison report." });

      vi.spyOn(properties, "createSharedProperty").mockRejectedValueOnce(
        new Error("Failed to reload created property.")
      );
      const propRes2 = await propertiesRoute.POST(
        jsonRequest("http://localhost/api/properties", "POST", {
          property_name: "Fixture Flats",
          address: "100 Main St",
          city: "Dallas",
          postal_code: "75201",
        })
      );
      expect(propRes2.status).toBe(400);
      expect(await propRes2.json()).toEqual({ error: "Failed to create property." });
    });

    it("allowlists DELETE /api/clients/[id] reasons and hides unexpected ones", async () => {
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);

      vi.spyOn(crm, "deleteClientSafely").mockResolvedValueOnce({
        deleted: false,
        reason: "Supabase unavailable.",
      });
      const hiddenRes = await clientByIdRoute.DELETE(
        new Request(`http://localhost/api/clients/${ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: ID }) }
      );
      expect(hiddenRes.status).toBe(400);
      expect(await hiddenRes.json()).toEqual({ error: "Unable to delete client." });

      vi.spyOn(crm, "deleteClientSafely").mockResolvedValueOnce({
        deleted: false,
        reason: "Client not found.",
      });
      const notFoundRes = await clientByIdRoute.DELETE(
        new Request(`http://localhost/api/clients/${ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: ID }) }
      );
      expect(notFoundRes.status).toBe(400);
      expect(await notFoundRes.json()).toEqual({ error: "Client not found." });

      vi.spyOn(crm, "deleteClientSafely").mockResolvedValueOnce({
        deleted: false,
        reason: "Archive the client before permanently deleting to prevent accidental data loss.",
      });
      const archiveRes = await clientByIdRoute.DELETE(
        new Request(`http://localhost/api/clients/${ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: ID }) }
      );
      expect(archiveRes.status).toBe(400);
      expect(await archiveRes.json()).toEqual({
        error: "Archive the client before permanently deleting to prevent accidental data loss.",
      });
    });
  });
});
