import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authService from "@/lib/auth/service";
import * as intakeAdmin from "@/lib/auth/intake-admin";
import * as intakeServer from "@/lib/intake/server";
import * as crm from "@/lib/services/crm";
import * as commissions from "@/lib/services/commissions";
import * as comparisons from "@/lib/services/comparisons";
import * as concierge from "@/lib/services/concierge";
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
import * as interactionsRoute from "@/app/api/interactions/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as toursRoute from "@/app/api/tours/route";
import * as commissionsRoute from "@/app/api/commissions/route";
import * as profileRoute from "@/app/api/profile/route";
import * as comparisonsRoute from "@/app/api/comparisons/route";
import * as passportRoute from "@/app/api/tours/[passportToken]/passport/route";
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

    it("never evicts a blocked bucket when flooded with distinct keys, and evicts expired buckets after window", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-29T18:00:00.000Z"));

      const attackerKey = "attacker:203.0.113.9";
      for (let i = 0; i < 3; i++) {
        expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(true);
      }
      expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(false);

      let allowedFloodCount = 0;
      let rejectedFloodCount = 0;
      for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS + 500; i++) {
        const res = checkRateLimit(`flood-${i}`, 5, 60_000);
        if (res.allowed) {
          allowedFloodCount++;
        } else {
          rejectedFloodCount++;
          expect(res.retryAfterSeconds).toBeGreaterThanOrEqual(1);
        }
      }

      expect(allowedFloodCount).toBe(MAX_RATE_LIMIT_BUCKETS - 1);
      expect(rejectedFloodCount).toBe(501);
      expect(getRateLimitBucketCount()).toBe(MAX_RATE_LIMIT_BUCKETS);
      expect(checkRateLimit(attackerKey, 3, 60_000).allowed).toBe(false);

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

    it("preserves safe mapped messages for known domain errors", async () => {
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);

      vi.spyOn(authService, "authenticateAgent").mockRejectedValue(
        new Error("Invalid login credentials")
      );
      const loginRes = await loginRoute.POST(
        jsonRequest("http://localhost/api/auth/login", "POST", {
          email: "test@example.test",
          password: "WrongPassword123!",
        })
      );
      expect(loginRes.status).toBe(401);
      expect(await loginRes.json()).toEqual({ error: "Invalid email or password." });

      vi.spyOn(crm, "addInteractionRecord").mockRejectedValue(new Error("Client not found."));
      const interactionRes = await interactionsRoute.POST(
        jsonRequest("http://localhost/api/interactions", "POST", {
          client_id: ID,
          interaction_type: "NOTE",
          content: "Test note",
        })
      );
      expect(interactionRes.status).toBe(400);
      expect(await interactionRes.json()).toEqual({ error: "Client not found." });

      vi.spyOn(authService, "updateAgentProfile").mockRejectedValue(
        new Error("That concierge URL slug is already claimed by another locator.")
      );
      const profileRes = await profileRoute.PATCH(
        jsonRequest("http://localhost/api/profile", "PATCH", {
          fullName: "Updated Agent",
          agentSlug: "taken-slug",
        })
      );
      expect(profileRes.status).toBe(400);
      expect(await profileRes.json()).toEqual({
        error: "That concierge URL slug is already claimed by another locator.",
      });

      vi.spyOn(crm, "submitPublicTourPassportUpdate").mockRejectedValue(
        new Error("Cancelled tours cannot be updated.")
      );
      const passportRes = await passportRoute.POST(
        jsonRequest("http://localhost/api/tours/token/passport", "POST", {
          post_tour_feedback: "Feedback",
        }),
        { params: Promise.resolve({ passportToken: "a".repeat(32) }) }
      );
      expect(passportRes.status).toBe(400);
      expect(await passportRes.json()).toEqual({
        error: "Cancelled tours cannot be updated.",
      });
    });

    it("hides unexpected DELETE /api/clients/[id] reasons behind a generic message", async () => {
      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue(sessionFixture);
      vi.spyOn(crm, "deleteClientSafely").mockResolvedValue({
        deleted: false,
        reason: "Supabase unavailable.",
      });

      const res = await clientByIdRoute.DELETE(
        new Request(`http://localhost/api/clients/${ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: ID }) }
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Unable to delete client." });

      vi.spyOn(crm, "deleteClientSafely").mockResolvedValue({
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
