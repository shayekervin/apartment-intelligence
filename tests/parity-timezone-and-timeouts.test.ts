import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TREC_CONSUMER_PROTECTION_URL,
  registerAgentAccount,
  updateAgentProfile,
} from "@/lib/auth/service";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withSystemAuthDb,
  withTenantDb,
} from "@/lib/db";
import {
  createClientRecord,
  createTourRecord,
  getClientProfileBundle,
  listLeads,
  listTours,
} from "@/lib/services/crm";
import { getDashboardOverview } from "@/lib/services/dashboard";
import {
  RESEND_TIMEOUT_MS,
  sendRenterConfirmationEmail,
} from "@/lib/services/email";
import {
  hydratePropertiesFromSupabase,
  listSharedPropertiesForAgent,
} from "@/lib/services/properties";
import { formatDateShort } from "@/lib/utils";
import { POST as captureLeadPost } from "@/app/api/concierge/[agentSlug]/lead/route";
import { seedSharedProperty } from "./helpers/system-fixtures";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function postgresIlikeToRegex(pattern: string): RegExp {
  // PostgREST translates `*` to `%` before sending ILIKE to Postgres.
  const normalized = pattern.replace(/\*/g, "%");
  let regex = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === "\\" && i + 1 < normalized.length) {
      regex += escapeRegex(normalized[i + 1]);
      i++;
    } else if (ch === "%") {
      regex += ".*";
    } else if (ch === "_") {
      regex += ".";
    } else {
      regex += escapeRegex(ch);
    }
  }
  regex += "$";
  return new RegExp(regex, "i");
}

function createMockSupabaseForCityFilter(
  fixtureRows: Array<Record<string, unknown>>,
  recordedIlike: Array<{ column: string; pattern: string }>
): SupabaseClient {
  const client = {
    from(table: string) {
      let ilikeFilter: { column: string; pattern: string } | null = null;
      const builder = {
        select() {
          return builder;
        },
        order() {
          return builder;
        },
        eq() {
          return builder;
        },
        in() {
          return builder;
        },
        ilike(column: string, pattern: string) {
          recordedIlike.push({ column, pattern });
          ilikeFilter = { column, pattern };
          return builder;
        },
        range(start: number, end: number) {
          if (table !== "properties") {
            return Promise.resolve({ data: [], error: null });
          }
          const matched = ilikeFilter
            ? fixtureRows.filter((row) => {
                const value = String(row[ilikeFilter!.column] ?? "");
                return postgresIlikeToRegex(ilikeFilter!.pattern).test(value);
              })
            : fixtureRows;
          return Promise.resolve({
            data: matched.slice(start, end + 1),
            error: null,
          });
        },
      };
      return builder;
    },
  };
  return client as unknown as SupabaseClient;
}

describe("M5 items 6-9: timezone parity, dual-mode parity, Resend timeout, and PGlite init recovery", () => {
  const prevTestDbUri = process.env.PAI_TEST_DB_URI;
  const prevSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSupabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevResendKey = process.env.RESEND_API_KEY;

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await resetPgDatabaseForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (prevResendKey === undefined) {
      delete process.env.RESEND_API_KEY;
    } else {
      process.env.RESEND_API_KEY = prevResendKey;
    }
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    if (prevTestDbUri === undefined) {
      delete process.env.PAI_TEST_DB_URI;
    } else {
      process.env.PAI_TEST_DB_URI = prevTestDbUri;
    }
    if (prevSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevSupabaseUrl;
    }
    if (prevSupabaseAnon === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevSupabaseAnon;
    }
  });

  it("formats date-only strings identically in UTC and US timezones, and timestamps in America/Chicago", () => {
    const runInTz = (tz: string): string[] => {
      const output = execFileSync(
        "pnpm",
        [
          "exec",
          "tsx",
          "-e",
          'import { formatDateShort } from "./src/lib/utils"; console.log(JSON.stringify([formatDateShort("2026-12-28"), formatDateShort("2026-12-29T02:30:00Z")]));',
        ],
        {
          env: { ...process.env, TZ: tz },
          encoding: "utf8",
        }
      );
      return JSON.parse(output.trim()) as string[];
    };

    expect(runInTz("UTC")).toEqual(["Dec 28, 2026", "Dec 28, 2026"]);
    expect(runInTz("America/Los_Angeles")).toEqual(["Dec 28, 2026", "Dec 28, 2026"]);

    expect(formatDateShort(null)).toBe("—");
    expect(formatDateShort("   ")).toBe("—");
    expect(formatDateShort("not-a-date")).toBe("not-a-date");
  });

  it("keeps an agent's tours and matches visible locally when a property is hidden by provider rights RLS", async () => {
    const suffix = randomUUID().slice(0, 8);
    const agent = await registerAgentAccount(
      {
        fullName: "Parity Locator",
        email: `parity-rls-${suffix}@example.com`,
        password: "StrongPassword123!",
        agentSlug: `parity-rls-${suffix}`,
      },
      { skipCookie: true }
    );

    const client = await createClientRecord(agent.authUserId, agent.profile.id, {
      full_name: "Taylor Renter",
      email: `taylor-${suffix}@example.com`,
      status: "Tour Scheduled",
    });

    const property = await seedSharedProperty(agent.authUserId, {
      property_name: `Hidden Community ${suffix}`,
      address: `${Math.floor(100 + Math.random() * 800)} Main St`,
      city: "Dallas",
      neighborhood: "Uptown",
      postal_code: "75201",
      property_status: "ACTIVE",
      amenities: ["Pool"],
      source_name: "System fixture",
      source_type: "MANUAL_ENTRY",
      verification_status: "NEEDS_CONFIRMATION",
    });

    const tour = await createTourRecord(agent.authUserId, agent.profile.id, {
      client_id: client.id,
      property_id: property.id,
      scheduled_at: "2027-01-15T16:00:00Z",
      status: "CONFIRMED",
    });

    await withTenantDb(agent.authUserId, async (tx) => {
      const searchRes = await tx.query<{ id: string }>(
        `INSERT INTO public.searches (agent_id, client_id, search_name, status)
         VALUES ($1, $2, $3, 'ACTIVE')
         RETURNING id`,
        [agent.profile.id, client.id, `Search ${suffix}`]
      );
      await tx.query(
        `INSERT INTO public.matches (
          search_id, property_id, match_score, match_explanation, verification_status
        ) VALUES ($1, $2, 85, 'Strong location fit', 'NEEDS_CONFIRMATION')`,
        [searchRes.rows[0].id, property.id]
      );
    });

    // Attach a fact from blocked provider 'rentcast' (enabled = false, display_ok = false)
    // so properties_provider_rights hides the property row from authenticated queries.
    await withSystemAuthDb(async (tx) => {
      const runRes = await tx.query<{ id: string }>(
        `INSERT INTO intake.runs (provider, status) VALUES ('rentcast', 'success') RETURNING id`
      );
      const obsRes = await tx.query<{ id: string }>(
        `INSERT INTO intake.observations (
          run_id, provider, external_id, observed, original, mapped, property_id, state
        ) VALUES ($1, 'rentcast', $2, NOW(), '{}'::jsonb, '{}'::jsonb, $3, 'linked')
        RETURNING id`,
        [runRes.rows[0].id, `hidden-prop-${suffix}`, property.id]
      );
      await tx.query(
        `INSERT INTO intake.facts (
          property_id, scope, field, val, observation, priority, confidence, observed
        ) VALUES ($1, 'identity', 'property_name', '"Hidden"'::jsonb, $2, 30, 50, NOW())`,
        [property.id, obsRes.rows[0].id]
      );
    });

    const visiblePropertyRows = await withTenantDb(agent.authUserId, (tx) =>
      tx.query("SELECT id FROM public.properties WHERE id = $1", [property.id])
    );
    expect(visiblePropertyRows.rows).toHaveLength(0);

    const tours = await listTours(agent.authUserId);
    const hiddenTour = tours.find((item) => item.id === tour.id);
    expect(hiddenTour).toBeDefined();
    expect(hiddenTour?.property_id).toBe(property.id);
    expect(hiddenTour?.property_name).toBeNull();
    expect(hiddenTour?.client_name).toBe(client.full_name);

    const bundle = await getClientProfileBundle(agent.authUserId, client.id);
    expect(bundle).not.toBeNull();
    const bundleTour = bundle!.tours.find((item) => item.id === tour.id);
    expect(bundleTour).toBeDefined();
    expect(bundleTour?.property_name).toBeNull();

    const bundleMatch = bundle!.searches
      .flatMap((search) => search.matches)
      .find((match) => match.property_id === property.id);
    expect(bundleMatch).toBeDefined();
    expect(bundleMatch?.property_name).toBe("Apartment Community");
    expect(bundleMatch?.city).toBe("DFW");

    const overview = await getDashboardOverview(agent.authUserId);
    expect(overview.upcomingTours.some((item) => item.id === tour.id)).toBe(true);
  });

  it("matches city case-insensitively and treats wildcards literally in both local and Supabase modes", async () => {
    const suffix = randomUUID().slice(0, 8);
    const agent = await registerAgentAccount(
      {
        fullName: "City Filter Locator",
        email: `city-parity-${suffix}@example.com`,
        password: "StrongPassword123!",
        agentSlug: `city-parity-${suffix}`,
      },
      { skipCookie: true }
    );

    const dallasProp = await seedSharedProperty(agent.authUserId, {
      property_name: `Dallas Exact ${suffix}`,
      address: `${Math.floor(100 + Math.random() * 800)} Elm St`,
      city: "Dallas",
      postal_code: "75201",
      property_status: "ACTIVE",
      amenities: [],
    });

    const localDallas = await listSharedPropertiesForAgent(agent.authUserId, {
      city: "dallas",
    });
    expect(localDallas.some((p) => p.id === dallasProp.id)).toBe(true);

    for (const wildcard of ["%", "Dal_as", "Dal*as"]) {
      const localMatches = await listSharedPropertiesForAgent(agent.authUserId, {
        city: wildcard,
      });
      expect(localMatches).toHaveLength(0);
    }

    const fixtureRows: Array<Record<string, unknown>> = [
      {
        id: dallasProp.id,
        slug: `dallas-${suffix}`,
        property_name: `Dallas Exact ${suffix}`,
        address: "100 Elm St",
        city: "Dallas",
        state: "TX",
        postal_code: "75201",
        amenities: [],
        property_status: "ACTIVE",
        is_demo_seed: false,
      },
      {
        id: randomUUID(),
        slug: `plano-${suffix}`,
        property_name: `Plano Exact ${suffix}`,
        address: "200 Legacy Dr",
        city: "Plano",
        state: "TX",
        postal_code: "75024",
        amenities: [],
        property_status: "ACTIVE",
        is_demo_seed: false,
      },
    ];

    const recorded: Array<{ column: string; pattern: string }> = [];
    const mockSupabase = createMockSupabaseForCityFilter(fixtureRows, recorded);

    const exact = await hydratePropertiesFromSupabase(mockSupabase, {
      city: "dallas",
    });
    expect(exact.map((p) => p.city)).toEqual(["Dallas"]);
    expect(recorded.at(-1)).toEqual({ column: "city", pattern: "dallas" });

    const percent = await hydratePropertiesFromSupabase(mockSupabase, {
      city: "%",
    });
    expect(percent).toEqual([]);
    expect(recorded.at(-1)).toEqual({ column: "city", pattern: "\\%" });

    const underscore = await hydratePropertiesFromSupabase(mockSupabase, {
      city: "Dal_as",
    });
    expect(underscore).toEqual([]);
    expect(recorded.at(-1)).toEqual({ column: "city", pattern: "Dal\\_as" });

    const star = await hydratePropertiesFromSupabase(mockSupabase, {
      city: "Dal*as",
    });
    expect(star).toEqual([]);
  });

  it("resets cleared consumerProtectionUrl to the default TREC URL in local mode", async () => {
    const suffix = randomUUID().slice(0, 8);
    const agent = await registerAgentAccount(
      {
        fullName: "TREC Locator",
        email: `trec-${suffix}@example.com`,
        password: "StrongPassword123!",
        agentSlug: `trec-${suffix}`,
      },
      { skipCookie: true }
    );

    const customUrl = "https://example.com/custom-trec.pdf";
    const withCustom = await updateAgentProfile(agent.authUserId, {
      fullName: "TREC Locator",
      agentSlug: agent.profile.agent_slug,
      consumerProtectionUrl: customUrl,
    });
    expect(withCustom.consumer_protection_url).toBe(customUrl);

    const clearedEmpty = await updateAgentProfile(agent.authUserId, {
      fullName: "TREC Locator",
      agentSlug: agent.profile.agent_slug,
      consumerProtectionUrl: "",
    });
    expect(clearedEmpty.consumer_protection_url).toBe(
      DEFAULT_TREC_CONSUMER_PROTECTION_URL
    );

    await updateAgentProfile(agent.authUserId, {
      fullName: "TREC Locator",
      agentSlug: agent.profile.agent_slug,
      consumerProtectionUrl: customUrl,
    });
    const clearedNull = await updateAgentProfile(agent.authUserId, {
      fullName: "TREC Locator",
      agentSlug: agent.profile.agent_slug,
      consumerProtectionUrl: null,
    });
    expect(clearedNull.consumer_protection_url).toBe(
      DEFAULT_TREC_CONSUMER_PROTECTION_URL
    );
  });

  it("times out hanging Resend requests and still returns 201 for concierge lead capture", async () => {
    const suffix = randomUUID().slice(0, 8);
    const agent = await registerAgentAccount(
      {
        fullName: "Email Timeout Locator",
        email: `resend-${suffix}@example.com`,
        password: "StrongPassword123!",
        agentSlug: `resend-${suffix}`,
      },
      { skipCookie: true }
    );

    process.env.RESEND_API_KEY = "re_test_timeout_key";
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => originalTimeout(25));

    vi.stubGlobal("fetch", (_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            reject(signal.reason);
          },
          { once: true }
        );
      });
    });

    const directResult = await sendRenterConfirmationEmail({
      agent: {
        id: agent.profile.id,
        full_name: agent.profile.full_name,
        email: agent.profile.email,
        business_name: agent.profile.business_name,
        profile_image: agent.profile.profile_image,
        phone: agent.profile.phone,
        agent_slug: agent.profile.agent_slug,
        bio: agent.profile.bio,
        market_focus: agent.profile.market_focus,
        trec_license_number: agent.profile.trec_license_number,
        sponsoring_broker_name: agent.profile.sponsoring_broker_name,
        iabs_url: agent.profile.iabs_url,
        consumer_protection_url: agent.profile.consumer_protection_url,
      },
      renterName: "Jordan Renter",
      renterEmail: `jordan-${suffix}@example.com`,
      criteria: {
        preferred_cities: ["Dallas"],
        preferred_neighborhoods: [],
        commute_destination: null,
        maximum_commute_minutes: null,
        budget_min: null,
        budget_max: 2400,
        bedroom_count: 1,
        bathroom_count: 1,
        amenities: [],
        pet_requirements: null,
        parking_requirements: null,
        lifestyle_preferences: null,
        move_in_date: null,
        additional_requirements: null,
      },
    });
    expect(directResult.sent).toBe(false);
    expect(directResult.provider).toBe("error");
    expect(directResult.error).toContain("timed out");
    expect(timeoutSpy).toHaveBeenCalledWith(RESEND_TIMEOUT_MS);

    const req = new Request(
      `http://localhost/api/concierge/${agent.profile.agent_slug}/lead`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": `203.0.113.${Math.floor(1 + Math.random() * 200)}`,
        },
        body: JSON.stringify({
          fullName: "Jordan Renter",
          email: `jordan-route-${suffix}@example.com`,
          consentGranted: true,
          consentText: "I agree to be contacted about apartment options in DFW.",
          criteria: {
            preferred_cities: ["Dallas"],
            preferred_neighborhoods: [],
            commute_destination: null,
            maximum_commute_minutes: null,
            budget_min: null,
            budget_max: 2400,
            bedroom_count: 1,
            bathroom_count: 1,
            amenities: [],
            pet_requirements: null,
            parking_requirements: null,
            lifestyle_preferences: null,
            move_in_date: null,
            additional_requirements: null,
          },
          shortlistIds: [],
        }),
      }
    );

    const res = await captureLeadPost(req, {
      params: Promise.resolve({ agentSlug: agent.profile.agent_slug }),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      ok: true,
      confirmationEmail: { sent: false },
    });
    expect(timeoutSpy).toHaveBeenCalledWith(5000);

    const leads = await listLeads(agent.authUserId);
    expect(
      leads.some((lead) => lead.client_email === `jordan-route-${suffix}@example.com`)
    ).toBe(true);
  });

  it("clears a rejected PGlite init promise so retry succeeds, and drains the DB queue on reset", async () => {
    await resetPgDatabaseForTests();

    const originalCreate = PGlite.create.bind(PGlite);
    const createSpy = vi
      .spyOn(PGlite, "create")
      .mockRejectedValueOnce(new Error("transient init failure"))
      .mockImplementation((...args) => originalCreate(...args));

    await expect(getPgDatabase()).rejects.toThrow("transient init failure");
    expect(globalThis.__paiPglitePromise).toBeUndefined();

    const recoveredPg = await getPgDatabase();
    expect(createSpy).toHaveBeenCalledTimes(2);
    const ping = await recoveredPg.query<{ ok: number }>("SELECT 1 AS ok");
    expect(ping.rows).toEqual([{ ok: 1 }]);

    let releaseTx!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });
    let markStarted!: () => void;
    const txStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let txCompleted = false;

    const txPromise = withSystemAuthDb(async (tx) => {
      markStarted();
      await gate;
      await tx.query("SELECT 1");
      txCompleted = true;
    });

    await txStarted;

    let resetFinished = false;
    const resetPromise = resetPgDatabaseForTests().then(() => {
      resetFinished = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(resetFinished).toBe(false);
    expect(txCompleted).toBe(false);

    releaseTx();
    await Promise.all([txPromise, resetPromise]);

    expect(txCompleted).toBe(true);
    expect(resetFinished).toBe(true);
  });
});
