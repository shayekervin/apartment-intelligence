import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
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
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import {
  MAX_RATE_LIMIT_BUCKETS,
  checkRateLimit,
  getClientIp,
  getRateLimitBucketCount,
} from "@/lib/security/rate-limit";

describe("Security review Medium fixes", () => {
  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    await resetPgDatabaseForTests();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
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
    const property = await createSharedProperty(owner.authUserId, {
      property_name: "Boundary Test Flats",
      address: "2 Boundary St",
      city: "Dallas",
      postal_code: "75201",
    });

    const comparison = await createComparisonReportRecord(owner.authUserId, owner.profile.id, {
      client_id: ownerClient.id,
      title: "Owner shortlist",
      status: "SHARED",
      properties: [{ property_id: property.id }],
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
        property_id: property.id,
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
        properties: [{ property_id: property.id }],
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

  it("M5: client IP prefers trusted headers and the store stays capped", () => {
    const req = (headers: Record<string, string>) =>
      new Request("https://example.test/", { headers });

    expect(
      getClientIp(
        req({
          "x-vercel-forwarded-for": "203.0.113.10",
          "x-real-ip": "198.51.100.2",
          "x-forwarded-for": "192.0.2.99",
        })
      )
    ).toBe("203.0.113.10");
    expect(
      getClientIp(req({ "x-real-ip": "198.51.100.2", "x-forwarded-for": "192.0.2.99" }))
    ).toBe("198.51.100.2");
    expect(getClientIp(req({ "x-forwarded-for": "not an ip, 1.1.1.1" }))).toBe("unknown");
    expect(getClientIp(req({ "x-forwarded-for": "a".repeat(500) }))).toBe("unknown");
    expect(getClientIp(req({ "x-forwarded-for": "2001:DB8::1, 10.0.0.1" }))).toBe("2001:db8::1");

    for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS + 250; i++) {
      checkRateLimit(`cap-test-${i}`, 5, 60_000);
    }
    expect(getRateLimitBucketCount()).toBeLessThanOrEqual(MAX_RATE_LIMIT_BUCKETS);
  });
});
