import { createHmac } from "node:crypto";
import { jwtDecrypt } from "jose";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { POST as chatPost } from "@/app/api/concierge/[agentSlug]/chat/route";
import { POST as leadPost } from "@/app/api/concierge/[agentSlug]/lead/route";
import { POST as sessionPost } from "@/app/api/concierge/[agentSlug]/session/route";
import { PUT as preferencesPut } from "@/app/api/clients/[id]/preferences/route";
import PublicAgentConciergePage from "@/app/search/[agentSlug]/page";
import {
  RenterConciergeExperience,
  RenterPreferencesForm,
} from "@/components/concierge/renter-concierge-experience";
import { AiSearchWorkspace } from "@/components/dashboard/ai-search-workspace";
import { ClientDetailView } from "@/components/dashboard/client-detail-view";
import { LocatorAiAssistant } from "@/components/dashboard/locator-ai-assistant";
import { PropertiesCatalog } from "@/components/dashboard/properties-catalog";
import { TasksManager } from "@/components/dashboard/tasks-manager";
import {
  StatusBadge,
  VerificationBadge,
  getNeighborhoodInputClassName,
} from "@/components/ui/primitives";
import * as authService from "@/lib/auth/service";
import { emptyMatchCounts } from "@/lib/provenance";
import { registerAgentAccount } from "@/lib/auth/service";
import { signSessionToken } from "@/lib/auth/session";
import {
  defaultMoveInYearForMonth,
  formatMoveInMonthYear,
  getMoveInYearOptions,
  validateMoveInMonthYear,
} from "@/lib/config/move-in";
import { resetPgDatabaseForTests } from "@/lib/db";
import {
  RENTER_SESSION_TTL_SECONDS,
  createRenterSessionToken,
  verifyRenterSessionToken,
} from "@/lib/security/renter-session";
import type { ClientProfileBundle } from "@/lib/services/crm";
import {
  conciergeLeadCaptureSchema,
  extractedPreferencesSchema,
} from "@/lib/validations/schemas";
import type { ExtractedSearchCriteria, TaskRecord } from "@/types/domain";

const TEST_JWT_SECRET =
  "t10-test-local-auth-jwt-secret-at-least-32-chars-long";

const baseCriteria: ExtractedSearchCriteria = extractedPreferencesSchema.parse({
  preferred_cities: ["Dallas"],
  preferred_neighborhoods: [],
  budget_max: 1900,
  bedroom_count: 1,
  bathroom_count: 1,
  move_in_date: "February 2027",
  move_in_month: 2,
  move_in_year: 2027,
  pets_required: "none",
  parking_required: false,
});

function makeClientBundle(overrides?: {
  neighborhoods?: string[];
  moveInMonth?: number | null;
  moveInYear?: number | null;
}): ClientProfileBundle {
  const now = "2026-12-29T12:00:00.000Z";
  return {
    client: {
      id: "11111111-1111-4111-8111-111111111111",
      agent_id: "22222222-2222-4222-8222-222222222222",
      full_name: "Jordan Rivera",
      email: "jordan@example.invalid",
      phone: null,
      status: "Searching",
      move_in_date: "February 2027",
      budget_min: null,
      budget_max: 1900,
      preferred_locations: overrides?.neighborhoods ?? [],
      bedroom_count: 1,
      bathroom_count: 1,
      notes: null,
      is_archived: false,
      leased_property_id: null,
      lease_start_date: null,
      lease_end_date: null,
      renewal_reminder_sent: false,
      created_at: now,
      updated_at: now,
    },
    preferences: {
      id: "33333333-3333-4333-8333-333333333333",
      client_id: "11111111-1111-4111-8111-111111111111",
      agent_id: "22222222-2222-4222-8222-222222222222",
      ...baseCriteria,
      preferred_neighborhoods: overrides?.neighborhoods ?? [],
      move_in_month:
        overrides?.moveInMonth === undefined ? 2 : overrides.moveInMonth,
      move_in_year:
        overrides?.moveInYear === undefined ? 2027 : overrides.moveInYear,
      created_at: now,
      updated_at: now,
    },
    searches: [],
    interactions: [],
    tasks: [],
    tours: [],
    comparisons: [],
  };
}

describe("T10 small fixes bundle", () => {
  let agentSlug = "";
  let agentAuthUserId = "";
  let agentProfileId = "";

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", TEST_JWT_SECRET);
    vi.stubEnv("RENTER_SESSION_SECRET", "");
    await resetPgDatabaseForTests();

    const agent = await registerAgentAccount(
      {
        fullName: "T10 Test Locator",
        email: "t10-locator@local.invalid",
        password: "StrongPassword123!",
        agentSlug: "t10-locator",
      },
      { skipCookie: true }
    );
    agentSlug = agent.profile.agent_slug;
    agentAuthUserId = agent.authUserId;
    agentProfileId = agent.profile.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", TEST_JWT_SECRET);
    vi.stubEnv("RENTER_SESSION_SECRET", "");
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
  });

  describe("1. Neighborhood field placeholder vs value styling", () => {
    it("returns dashed+italic classes for empty state and solid+not-italic for populated values", () => {
      const emptyCls = getNeighborhoodInputClassName(false);
      expect(emptyCls).toContain("border-dashed");
      expect(emptyCls).toContain("italic");
      expect(emptyCls).not.toContain("border-solid");

      const valueCls = getNeighborhoodInputClassName(true);
      expect(valueCls).toContain("border-solid");
      expect(valueCls).toContain("not-italic");
      expect(valueCls).not.toContain("border-dashed");
    });

    it("renders dashed/italic when empty and solid when populated across concierge and dashboard forms", () => {
      const renterEmpty = renderToStaticMarkup(
        <RenterPreferencesForm criteria={baseCriteria} onSearch={() => {}} />
      );
      expect(renterEmpty).toContain('data-field-state="placeholder"');
      expect(renterEmpty).toContain("border-dashed");

      const renterFilled = renderToStaticMarkup(
        <RenterPreferencesForm
          criteria={{ ...baseCriteria, preferred_neighborhoods: ["Uptown"] }}
          onSearch={() => {}}
        />
      );
      expect(renterFilled).toContain('data-field-state="value"');
      expect(renterFilled).toContain("border-solid");

      const searchEmpty = renderToStaticMarkup(
        <AiSearchWorkspace clients={[]} recentSearches={[]} />
      );
      expect(searchEmpty).toMatch(/id="ai_neighborhoods"[^>]*border-dashed|border-dashed[^>]*id="ai_neighborhoods"/);
      expect(searchEmpty).toContain('data-field-state="placeholder"');

      const searchFilled = renderToStaticMarkup(
        <AiSearchWorkspace
          clients={[]}
          recentSearches={[]}
          initialCriteria={{ preferred_neighborhoods: ["Deep Ellum"] }}
        />
      );
      expect(searchFilled).toContain('data-field-state="value"');
      expect(searchFilled).toContain("border-solid");

      const clientEmpty = renderToStaticMarkup(
        <ClientDetailView initialBundle={makeClientBundle({ neighborhoods: [] })} />
      );
      expect(clientEmpty).toContain('data-field-state="placeholder"');
      expect(clientEmpty).toContain("border-dashed");

      const clientFilled = renderToStaticMarkup(
        <ClientDetailView
          initialBundle={makeClientBundle({ neighborhoods: ["Bishop Arts"] })}
        />
      );
      expect(clientFilled).toContain('data-field-state="value"');
      expect(clientFilled).toContain("border-solid");

      const catalogEmpty = renderToStaticMarkup(
        <PropertiesCatalog initialProperties={[]} startAdding={true} canEdit={true} />
      );
      expect(catalogEmpty).toContain('id="p_neighborhood"');
      expect(catalogEmpty).toContain('data-field-state="placeholder"');
      expect(catalogEmpty).toContain("border-dashed");
    });
  });

  describe("2. Move-in month requires year with date-logic defaulting", () => {
    it("defaults year from America/Chicago date logic and validates month-requires-year", () => {
      const dec2026 = new Date("2026-12-29T18:00:00Z"); // Dec 2026 in America/Chicago
      expect(defaultMoveInYearForMonth(12, { now: dec2026 })).toBe(2026);
      expect(defaultMoveInYearForMonth(1, { now: dec2026 })).toBe(2027);
      expect(defaultMoveInYearForMonth(2, { now: dec2026 })).toBe(2027);

      const mar2026 = new Date("2026-03-15T18:00:00Z");
      expect(defaultMoveInYearForMonth(3, { now: mar2026 })).toBe(2026);
      expect(defaultMoveInYearForMonth(6, { now: mar2026 })).toBe(2026);
      expect(defaultMoveInYearForMonth(2, { now: mar2026 })).toBe(2027);

      expect(getMoveInYearOptions(dec2026)).toEqual([2026, 2027, 2028]);
      expect(getMoveInYearOptions(dec2026, 2025)).toEqual([2025, 2026, 2027, 2028]);
      expect(formatMoveInMonthYear(2, 2027)).toBe("February 2027");

      expect(validateMoveInMonthYear(null, null)).toEqual({ valid: true });
      expect(validateMoveInMonthYear(null, 2027)).toEqual({ valid: true });
      expect(validateMoveInMonthYear(2, 2027)).toEqual({ valid: true });
      expect(validateMoveInMonthYear(2, null)).toEqual({
        valid: false,
        error: "Move-in month requires a move-in year.",
      });
    });

    it("renders paired month/year selects requiring year when month is set", () => {
      const html = renderToStaticMarkup(
        <RenterPreferencesForm criteria={baseCriteria} onSearch={() => {}} />
      );
      expect(html).toContain('name="move_in_month"');
      expect(html).toContain('name="move_in_year"');
      expect(html).toMatch(/name="move_in_year"[^>]*required=""|required=""[^>]*name="move_in_year"/);
      expect(html).toContain("Move-in year *");

      const workspaceHtml = renderToStaticMarkup(
        <AiSearchWorkspace
          clients={[]}
          recentSearches={[]}
          initialCriteria={{ move_in_month: 2, move_in_year: 2027 }}
        />
      );
      expect(workspaceHtml).toContain('id="ai_movein_month"');
      expect(workspaceHtml).toContain('id="ai_movein_year"');
      expect(workspaceHtml).toContain("Move-In Year *");

      const clientHtml = renderToStaticMarkup(
        <ClientDetailView initialBundle={makeClientBundle()} />
      );
      expect(clientHtml).toContain('id="cd_movein_month"');
      expect(clientHtml).toContain('id="cd_movein_year"');
    });

    it("returns 400 when move_in_month is sent without move_in_year on guided chat and preferences PUT", async () => {
      const chatRes = await chatPost(
        new Request(`http://localhost/api/concierge/${agentSlug}/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.10",
          },
          body: JSON.stringify({
            mode: "guided",
            criteria: {
              ...baseCriteria,
              move_in_date: null,
              move_in_month: 5,
              move_in_year: null,
            },
          }),
        }),
        { params: Promise.resolve({ agentSlug }) }
      );
      expect(chatRes.status).toBe(400);
      const chatJson = (await chatRes.json()) as { error: string };
      expect(chatJson.error).toMatch(/move-in year/i);

      vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue({
        authUserId: agentAuthUserId,
        profile: {
          id: agentProfileId,
          auth_user_id: agentAuthUserId,
          full_name: "T10 Test Locator",
          email: "t10-locator@local.invalid",
          phone: null,
          agent_slug: agentSlug,
          business_name: null,
          profile_image: null,
          bio: null,
          market_focus: "Dallas-Fort Worth",
          role: "USER",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      } as Awaited<ReturnType<typeof authService.getCurrentAgentSession>>);

      const prefRes = await preferencesPut(
        new Request(
          "http://localhost/api/clients/11111111-1111-4111-8111-111111111111/preferences",
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...baseCriteria,
              move_in_date: null,
              move_in_month: 5,
              move_in_year: null,
            }),
          }
        ),
        {
          params: Promise.resolve({
            id: "11111111-1111-4111-8111-111111111111",
          }),
        }
      );
      expect(prefRes.status).toBe(400);
      const prefJson = (await prefRes.json()) as { error: string };
      expect(prefJson.error).toMatch(/move-in year/i);
    });
  });

  describe("3. Encrypted renter resume links", () => {
    const issuedAt = new Date("2026-12-29T18:00:00.000Z");
    const pickId = "44444444-4444-4444-8444-444444444444";

    it("round-trips the search without exposing free text in the URL", async () => {
      const criteria = {
        ...baseCriteria,
        preferred_neighborhoods: ["Uptown"],
        amenities: ["Covered parking", "Jordan Rivera"],
      };
      const session = await createRenterSessionToken({
        agentSlug,
        criteria,
        shortlistIds: [pickId],
        showStretch: true,
        now: issuedAt,
      });
      expect(session).not.toBeNull();
      const { token } = session!;
      const parts = token.split(".");
      expect(parts).toHaveLength(5);
      expect(parts[1]).toBe(""); // Direct encryption has no wrapped key.
      const ciphertext = Buffer.from(parts[3], "base64url").toString("utf8");
      expect(() => JSON.parse(ciphertext)).toThrow();
      for (const text of ["Dallas", "Uptown", "Jordan Rivera"]) {
        expect(token).not.toContain(text);
        expect(ciphertext).not.toContain(text);
      }
      const url = `https://example.com/search/${agentSlug}?session=${token}`;
      expect(url.length).toBeLessThan(2048);
      const resumed = await verifyRenterSessionToken(token, agentSlug, {
        now: issuedAt,
      });
      expect(resumed).toEqual({
        criteria,
        shortlistIds: [pickId],
        showStretch: true,
        expiresAt: "2027-01-05T18:00:00.000Z",
      });
    });

    it("keeps the seven-day expiry and filters sensitive fields before encryption", async () => {
      const dirtyCriteria: ExtractedSearchCriteria = {
        ...baseCriteria,
        preferred_cities: ["Dallas", "jane.doe@secret.example"],
        preferred_neighborhoods: ["Uptown", "(214) 555-0199"],
        commute_destination: "Downtown Dallas office at 500 Private St",
        pet_requirements: "Secret dog name Fido",
        parking_requirements: "Covered garage spot #42B",
        lifestyle_preferences: "Jane Doe private note 214-555-0199",
        additional_requirements: "SSN 123-45-6789 email jane.doe@secret.example",
      };

      const session = await createRenterSessionToken({
        agentSlug,
        criteria: dirtyCriteria,
        shortlistIds: [pickId],
        showStretch: true,
        now: issuedAt,
      });
      expect(session).not.toBeNull();
      const { token } = session!;

      const key = createHmac("sha256", TEST_JWT_SECRET)
        .update("pai-renter-session-jwe-v1")
        .digest();
      const { payload, protectedHeader } = await jwtDecrypt(token, key, {
        currentDate: issuedAt,
      });
      expect(protectedHeader).toEqual({ alg: "dir", enc: "A256GCM" });
      const serialized = JSON.stringify(payload).toLowerCase();
      expect(serialized).not.toContain("jane.doe");
      expect(serialized).not.toContain("secret.example");
      expect(serialized).not.toContain("555-0199");
      expect(serialized).not.toContain("fido");
      expect(serialized).not.toContain("private st");
      expect(serialized).not.toContain("42b");
      expect(serialized).not.toContain("123-45-6789");
      expect(payload).not.toHaveProperty("email");
      expect(payload).not.toHaveProperty("phone");
      expect(payload).not.toHaveProperty("fullName");
      expect(payload).not.toHaveProperty("transcript");
      expect(payload).not.toHaveProperty("pet_requirements");
      expect(payload).not.toHaveProperty("additional_requirements");
      expect(payload).not.toHaveProperty("lifestyle_preferences");
      expect(payload.preferred_cities).toEqual(["Dallas"]);
      expect(payload.preferred_neighborhoods).toEqual(["Uptown"]);
      expect(payload.commute_hub).toBe("Downtown Dallas");
      expect(Number(payload.exp) - Number(payload.iat)).toBe(
        RENTER_SESSION_TTL_SECONDS
      );

      // Valid just before 7 days
      const beforeExpiry = new Date(
        issuedAt.getTime() + (RENTER_SESSION_TTL_SECONDS - 60) * 1000
      );
      const verified = await verifyRenterSessionToken(token, agentSlug, {
        now: beforeExpiry,
      });
      expect(verified).not.toBeNull();
      expect(verified?.shortlistIds).toEqual([pickId]);
      expect(verified?.showStretch).toBe(true);
      expect(verified?.criteria.preferred_cities).toEqual(["Dallas"]);
      expect(verified?.criteria.parking_requirements).toBe("Covered");

      // Expired just after 7 days
      const afterExpiry = new Date(
        issuedAt.getTime() + (RENTER_SESSION_TTL_SECONDS + 1) * 1000
      );
      expect(
        await verifyRenterSessionToken(token, agentSlug, {
          now: afterExpiry,
        })
      ).toBeNull();

      // Wrong agent slug rejected
      expect(
        await verifyRenterSessionToken(token, "other-agent", {
          now: beforeExpiry,
        })
      ).toBeNull();

      // Flip a ciphertext character without changing the compact JWE format.
      const parts = token.split(".");
      const first = parts[3][0] === "A" ? "B" : "A";
      parts[3] = first + parts[3].slice(1);
      const tampered = parts.join(".");
      expect(
        await verifyRenterSessionToken(tampered, agentSlug, {
          now: beforeExpiry,
        })
      ).toBeNull();

      // Auth JWT rejected
      const authJwt = await signSessionToken({
        sub: agentAuthUserId,
        email: "t10-locator@local.invalid",
        role: "authenticated",
      });
      expect(
        await verifyRenterSessionToken(authJwt, agentSlug, {
          now: beforeExpiry,
        })
      ).toBeNull();
    });

    it("prefers the dedicated secret and rejects a different secret", async () => {
      vi.stubEnv("RENTER_SESSION_SECRET", "a".repeat(32));
      const session = await createRenterSessionToken({
        agentSlug,
        criteria: baseCriteria,
      });
      expect(session).not.toBeNull();
      const { token } = session!;
      expect(await verifyRenterSessionToken(token, agentSlug)).not.toBeNull();
      vi.stubEnv("RENTER_SESSION_SECRET", "b".repeat(32));
      expect(await verifyRenterSessionToken(token, agentSlug)).toBeNull();
    });

    it.each(["", "too-short"])(
      "fails closed when both secrets are %j",
      async (secret) => {
        const input = { agentSlug, criteria: baseCriteria };
        const session = await createRenterSessionToken(input);
        expect(session).not.toBeNull();
        vi.stubEnv("RENTER_SESSION_SECRET", secret);
        vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
        expect(await createRenterSessionToken(input)).toBeNull();
        expect(
          await verifyRenterSessionToken(session!.token, agentSlug)
        ).toBeNull();
      }
    );

    it("does not issue links over the verification size limit", async () => {
      const amenities = Array.from({ length: 30 }, (_, i) =>
        String(i).padEnd(80, "x")
      );
      const session = await createRenterSessionToken({
        agentSlug,
        criteria: { ...baseCriteria, amenities },
      });
      expect(session).toBeNull();
    });

    it("mints a resumable link via /api/concierge/[agentSlug]/session and resumes or flags expiry in SSR page", async () => {
      const res = await sessionPost(
        new Request(`http://localhost/api/concierge/${agentSlug}/session`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.11",
          },
          body: JSON.stringify({
            criteria: { ...baseCriteria, preferred_neighborhoods: ["Uptown"] },
            shortlistIds: [],
            showStretch: true,
          }),
        }),
        { params: Promise.resolve({ agentSlug }) }
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        token: string;
        expiresAt: string;
        urlPath: string;
      };
      expect(data.urlPath).toContain(`/search/${agentSlug}?session=`);
      expect(Date.parse(data.expiresAt)).toBeGreaterThan(Date.now());

      const validPage = await PublicAgentConciergePage({
        params: Promise.resolve({ agentSlug }),
        searchParams: Promise.resolve({ session: data.token }),
      });
      const validHtml = renderToStaticMarkup(validPage);
      expect(validHtml).not.toContain("expired-session-notice");
      expect(validHtml).toContain("Copy 7-day resume link");

      const expiredPage = await PublicAgentConciergePage({
        params: Promise.resolve({ agentSlug }),
        searchParams: Promise.resolve({ session: "invalid.expired.token" }),
      });
      const expiredHtml = renderToStaticMarkup(expiredPage);
      expect(expiredHtml).toContain("expired-session-notice");
      expect(expiredHtml).toContain("expired or is invalid");
    });
  });

  describe("4. Contact capture required at tour request, optional elsewhere", () => {
    it("enforces tour date and contact fields on tour requests via schema and /lead API", async () => {
      const missingDate = conciergeLeadCaptureSchema.safeParse({
        fullName: "Taylor Renter",
        email: "taylor@example.invalid",
        consentGranted: true,
        consentText: "I consent to sharing my search preferences with this locator.",
        criteria: baseCriteria,
        requestedTourPropertyId: "55555555-5555-4555-8555-555555555555",
        preferredTourDate: "",
      });
      expect(missingDate.success).toBe(false);

      const res = await leadPost(
        new Request(`http://localhost/api/concierge/${agentSlug}/lead`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.12",
          },
          body: JSON.stringify({
            fullName: "",
            email: "",
            consentGranted: false,
            consentText: "Short",
            criteria: baseCriteria,
            requestedTourPropertyId: "55555555-5555-4555-8555-555555555555",
            preferredTourDate: "",
          }),
        }),
        { params: Promise.resolve({ agentSlug }) }
      );
      expect(res.status).toBe(400);
    });

    it("keeps contact optional during browsing and non-tour resume-link flow", async () => {
      const agent = await authService.getPublicAgentBySlug(agentSlug);
      expect(agent).not.toBeNull();
      const html = renderToStaticMarkup(
        <RenterConciergeExperience
          agent={agent!}
          initialSession={{
            criteria: baseCriteria,
            matches: [],
            matchCounts: emptyMatchCounts(),
            shortlistIds: [],
            showStretch: false,
            step: 1,
            resumeToken: "tok",
            resumeExpiresAt: "2027-01-05T18:00:00.000Z",
          }}
        />
      );
      expect(html).toContain("Copy 7-day resume link");
      expect(html).toContain("contact optional");
      expect(html).not.toContain("Request tour — add contact details");
    });
  });

  describe("5. Accessibility: aria-live questions and text-labeled status badges", () => {
    it("renders persistent aria-live='polite' regions on generated questions", async () => {
      const agent = await authService.getPublicAgentBySlug(agentSlug);
      const conciergeHtml = renderToStaticMarkup(
        <RenterConciergeExperience agent={agent!} />
      );
      expect(conciergeHtml).toContain('aria-live="polite"');

      const workspaceHtml = renderToStaticMarkup(
        <AiSearchWorkspace clients={[]} recentSearches={[]} />
      );
      const matches = workspaceHtml.match(/aria-live="polite"/g) ?? [];
      expect(matches.length).toBeGreaterThanOrEqual(2);

      const assistantHtml = renderToStaticMarkup(
        <LocatorAiAssistant open={true} onClose={() => {}} clients={[]} />
      );
      expect(assistantHtml).toContain('aria-live="polite"');
    });

    it("renders explicit text labels (not color-only) on status badges and tasks with due dates", () => {
      for (const status of [
        "VERIFIED",
        "NEEDS_CONFIRMATION",
        "OUTDATED",
      ] as const) {
        const html = renderToStaticMarkup(
          <VerificationBadge status={status} daysSinceVerified={3} />
        );
        const expectedLabel = status.replaceAll("_", " ");
        expect(html).toContain(`data-status-label="${expectedLabel}"`);
        expect(html).toContain(expectedLabel);
        expect(html).toContain('aria-hidden="true"');
        expect(html).toContain("Verification status:");
      }

      const statusBadgeHtml = renderToStaticMarkup(
        <StatusBadge variant="amber" label="Pending" detail="Due Jan 2" />
      );
      expect(statusBadgeHtml).toContain('data-status-label="Pending"');
      expect(statusBadgeHtml).toContain("Pending");
      expect(statusBadgeHtml).toContain("Due Jan 2");

      const dueTask: TaskRecord = {
        id: "66666666-6666-4666-8666-666666666666",
        agent_id: agentProfileId,
        client_id: null,
        client_name: null,
        title: "Confirm current rent",
        description: null,
        due_date: "2027-01-05T12:00:00.000Z",
        status: "PENDING",
        created_at: "2026-12-29T12:00:00.000Z",
      };
      const tasksHtml = renderToStaticMarkup(
        <TasksManager initialTasks={[dueTask]} clients={[]} />
      );
      expect(tasksHtml).toContain("Pending");
      expect(tasksHtml).toContain("Due ");
    });
  });
});
