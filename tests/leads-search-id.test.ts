import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const supabaseMock = vi.hoisted(() => ({
  client: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => Boolean(supabaseMock.client),
  createSupabaseServerClient: async () => supabaseMock.client,
}));

import { registerAgentAccount } from "@/lib/auth/service";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withTenantDb,
} from "@/lib/db";
import { getLeadIntakeDetails } from "@/lib/services/crm";

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");
const MIGRATION_FILE = "20270102000000_leads_search_id.sql";

function makeLeadSelectMock(result: { data: unknown; error: unknown }) {
  const select = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue(result),
      }),
    }),
  });
  return { select };
}

function makeSearchFallbackMock(result: { data: unknown; error: unknown }) {
  const like = vi.fn().mockReturnValue({
    limit: vi.fn().mockReturnValue({
      maybeSingle: vi.fn().mockResolvedValue(result),
    }),
  });
  const eqCalls: Array<[string, unknown]> = [];
  const builder = {
    eq: vi.fn((col: string, val: unknown) => {
      eqCalls.push([col, val]);
      return builder;
    }),
    like,
  };
  const select = vi.fn().mockReturnValue(builder);
  return { select, eqCalls, like };
}

describe("leads.search_id migration, backfill, RPC, and getLeadIntakeDetails", () => {
  const prevDbUri = process.env.PAI_TEST_DB_URI;

  beforeAll(() => {
    process.env.PAI_TEST_DB_URI = "memory://";
  });

  afterEach(() => {
    supabaseMock.client = null;
  });

  afterAll(async () => {
    if (prevDbUri === undefined) {
      delete process.env.PAI_TEST_DB_URI;
    } else {
      process.env.PAI_TEST_DB_URI = prevDbUri;
    }
    await resetPgDatabaseForTests();
  });

  it("backfills only unambiguous 1:1 matches, preserves policies/grants, is idempotent, and sets NULL on delete", async () => {
    const pg = await PGlite.create();
    try {
      const priorMigrations = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql") && f < MIGRATION_FILE)
        .sort();
      for (const file of priorMigrations) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
        await pg.transaction((tx) => tx.exec(sql));
      }

      const authUserId = randomUUID();
      const agentId = randomUUID();
      await pg.query(
        "INSERT INTO auth.users (id, email, encrypted_password) VALUES ($1, $2, 'fixture')",
        [authUserId, "backfill@locators.test"]
      );
      await pg.query(
        "INSERT INTO public.profiles (id, auth_user_id, full_name, email, agent_slug) VALUES ($1, $2, 'Backfill Agent', $3, 'backfill-agent')",
        [agentId, authUserId, "backfill@locators.test"]
      );

      const makeClient = async (name: string) => {
        const id = randomUUID();
        await pg.query(
          "INSERT INTO public.clients (id, agent_id, full_name) VALUES ($1, $2, $3)",
          [id, agentId, name]
        );
        return id;
      };

      const aliceClientId = await makeClient("Alice");
      const bobClientId = await makeClient("Bob");
      const carolClientId = await makeClient("Carol");
      const daveClientId = await makeClient("Dave");
      const manualClientId = await makeClient("Manual");

      // 1. Unambiguous 1:1 match (+ unrelated non-intake search at same timestamp)
      const tAlice = "2026-12-01T12:00:00.000Z";
      const aliceLeadId = randomUUID();
      const aliceSearchId = randomUUID();
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'RENTER_CONCIERGE', $4)",
        [aliceLeadId, agentId, aliceClientId, tAlice]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Alice', 'Alice transcript', $4)",
        [aliceSearchId, agentId, aliceClientId, tAlice]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, '1BR · Dallas Search', 'Agent search', $4)",
        [randomUUID(), agentId, aliceClientId, tAlice]
      );

      // 2. Ambiguous 1-to-many (1 lead, 2 intake searches at same timestamp)
      const tBob = "2026-12-02T12:00:00.000Z";
      const bobLeadId = randomUUID();
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'RENTER_CONCIERGE', $4)",
        [bobLeadId, agentId, bobClientId, tBob]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Bob 1', 'Bob 1', $4)",
        [randomUUID(), agentId, bobClientId, tBob]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Bob 2', 'Bob 2', $4)",
        [randomUUID(), agentId, bobClientId, tBob]
      );

      // 3. Ambiguous many-to-1 (2 leads, 1 intake search at same timestamp)
      const tCarol = "2026-12-03T12:00:00.000Z";
      const carolLead1 = randomUUID();
      const carolLead2 = randomUUID();
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'RENTER_CONCIERGE', $4)",
        [carolLead1, agentId, carolClientId, tCarol]
      );
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'RENTER_CONCIERGE', $4)",
        [carolLead2, agentId, carolClientId, tCarol]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Carol', 'Carol', $4)",
        [randomUUID(), agentId, carolClientId, tCarol]
      );

      // 4. Different timestamp (1 second off) -> must stay NULL
      const daveLeadId = randomUUID();
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'RENTER_CONCIERGE', $4)",
        [daveLeadId, agentId, daveClientId, "2026-12-04T12:00:00.000Z"]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Dave', 'Dave', $4)",
        [randomUUID(), agentId, daveClientId, "2026-12-04T12:00:01.000Z"]
      );

      // 5. Non-concierge MANUAL lead at exact matching timestamp -> must stay NULL
      const tManual = "2026-12-05T12:00:00.000Z";
      const manualLeadId = randomUUID();
      await pg.query(
        "INSERT INTO public.leads (id, agent_id, client_id, source, created_at) VALUES ($1, $2, $3, 'MANUAL', $4)",
        [manualLeadId, agentId, manualClientId, tManual]
      );
      await pg.query(
        "INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at) VALUES ($1, $2, $3, 'Concierge Intake — Manual', 'Manual', $4)",
        [randomUUID(), agentId, manualClientId, tManual]
      );

      const snapshotPolicies = async () =>
        (
          await pg.query(
            "SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check FROM pg_policies ORDER BY 1,2,3"
          )
        ).rows;
      const snapshotConstraints = async () =>
        (
          await pg.query(
            "SELECT conname, contype, confdeltype, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'public.leads'::regclass ORDER BY conname"
          )
        ).rows;
      const snapshotIndexes = async () =>
        (
          await pg.query(
            "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'leads' ORDER BY indexname"
          )
        ).rows;
      const snapshotLeadMap = async () =>
        (
          await pg.query<{ id: string; search_id: string | null }>(
            "SELECT id, search_id FROM public.leads ORDER BY id"
          )
        ).rows;

      const policiesBefore = await snapshotPolicies();
      const migrationSql = fs.readFileSync(
        path.join(MIGRATIONS_DIR, MIGRATION_FILE),
        "utf8"
      );

      // Apply migration first time
      await pg.transaction((tx) => tx.exec(migrationSql));

      expect(await snapshotPolicies()).toEqual(policiesBefore);

      // Verify schema & FK uniqueness (PostgREST embed unambiguity)
      const cols = (
        await pg.query<{
          column_name: string;
          data_type: string;
          is_nullable: string;
        }>(
          `SELECT column_name, data_type, is_nullable
           FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'leads'
             AND column_name IN ('search_id', 'client_id')
           ORDER BY column_name`
        )
      ).rows;
      expect(cols).toEqual([
        { column_name: "client_id", data_type: "uuid", is_nullable: "NO" },
        { column_name: "search_id", data_type: "uuid", is_nullable: "YES" },
      ]);

      const fksBetweenLeadsAndSearches = (
        await pg.query<{
          conname: string;
          confdeltype: string;
          src_table: string;
          dst_table: string;
        }>(
          `SELECT
             c.conname,
             c.confdeltype,
             c.conrelid::regclass::text AS src_table,
             c.confrelid::regclass::text AS dst_table
           FROM pg_constraint c
           WHERE c.contype = 'f'
             AND (
               (c.conrelid = 'public.leads'::regclass AND c.confrelid = 'public.searches'::regclass)
               OR (c.conrelid = 'public.searches'::regclass AND c.confrelid = 'public.leads'::regclass)
             )
           ORDER BY c.conname`
        )
      ).rows;
      expect(fksBetweenLeadsAndSearches).toEqual([
        {
          conname: "leads_search_id_fkey",
          confdeltype: "n",
          src_table: "leads",
          dst_table: "searches",
        },
      ]);

      // Verify table-level SELECT grant (no column-level attacl overrides)
      const privCheck = (
        await pg.query<{
          table_select: boolean;
          column_select: boolean;
        }>(
          `SELECT
             has_table_privilege('authenticated', 'public.leads', 'SELECT') AS table_select,
             has_column_privilege('authenticated', 'public.leads', 'search_id', 'SELECT') AS column_select`
        )
      ).rows[0];
      expect(privCheck).toEqual({ table_select: true, column_select: true });

      const columnAcls = (
        await pg.query<{ attname: string; attacl: string | null }>(
          `SELECT attname, attacl::text
           FROM pg_attribute
           WHERE attrelid = 'public.leads'::regclass
             AND attnum > 0
             AND NOT attisdropped
           ORDER BY attnum`
        )
      ).rows;
      expect(columnAcls.every((c) => c.attacl === null)).toBe(true);

      // Verify backfill results
      const afterFirst = await snapshotLeadMap();
      const byLead = new Map(afterFirst.map((r) => [r.id, r.search_id]));
      expect(byLead.get(aliceLeadId)).toBe(aliceSearchId);
      expect(byLead.get(bobLeadId)).toBeNull();
      expect(byLead.get(carolLead1)).toBeNull();
      expect(byLead.get(carolLead2)).toBeNull();
      expect(byLead.get(daveLeadId)).toBeNull();
      expect(byLead.get(manualLeadId)).toBeNull();

      // Apply migration second time (idempotency)
      const constraintsAfterFirst = await snapshotConstraints();
      const indexesAfterFirst = await snapshotIndexes();

      await pg.transaction((tx) => tx.exec(migrationSql));

      expect(await snapshotLeadMap()).toEqual(afterFirst);
      expect(await snapshotPolicies()).toEqual(policiesBefore);
      expect(await snapshotConstraints()).toEqual(constraintsAfterFirst);
      expect(await snapshotIndexes()).toEqual(indexesAfterFirst);

      // Verify ON DELETE SET NULL
      await pg.query("DELETE FROM public.searches WHERE id = $1", [
        aliceSearchId,
      ]);
      const aliceAfterDelete = (
        await pg.query<{ search_id: string | null }>(
          "SELECT search_id FROM public.leads WHERE id = $1",
          [aliceLeadId]
        )
      ).rows[0];
      expect(aliceAfterDelete).toEqual({ search_id: null });
    } finally {
      await pg.close();
    }
  });

  it("populates leads.search_id via capture_public_concierge_lead and supports join and created_at fallback paths in PGlite", async () => {
    await resetPgDatabaseForTests();
    const agent = await registerAgentAccount(
      {
        fullName: "Jordan Lee",
        email: "jordan.leads-search-id@dfwlocators.test",
        password: "StrongPassword123!",
        businessName: "Lee DFW Locating",
        agentSlug: "jordan-search-id",
      },
      { skipCookie: true }
    );
    const outsider = await registerAgentAccount(
      {
        fullName: "Other Agent",
        email: "other.leads-search-id@dfwlocators.test",
        password: "StrongPassword123!",
        businessName: "Other Locating",
        agentSlug: "other-search-id",
      },
      { skipCookie: true }
    );

    const pg = await getPgDatabase();

    // 1. RPC preserves exact return shape and populates leads.search_id
    const rpcRes = (
      await pg.query<{ result: Record<string, unknown> }>(
        `SELECT public.capture_public_concierge_lead(
           $1, $2, $3, $4, true, $5, $6::jsonb, $7, $8, '[]'::jsonb, NULL, NULL
         ) AS result`,
        [
          agent.profile.agent_slug,
          "Taylor Renter",
          "taylor@renter.test",
          "(214) 555-0144",
          "I consent to contact.",
          JSON.stringify({ preferred_cities: ["Dallas"], budget_max: 1700 }),
          "1BR in Dallas under $1,700",
          "Renter: Looking for a 1BR in Dallas under $1,700.",
        ]
      )
    ).rows[0].result;

    expect(Object.keys(rpcRes).sort()).toEqual([
      "clientId",
      "leadId",
      "searchId",
      "tourId",
    ]);
    expect(typeof rpcRes.clientId).toBe("string");
    expect(typeof rpcRes.leadId).toBe("string");
    expect(typeof rpcRes.searchId).toBe("string");
    expect(rpcRes.tourId).toBeNull();

    const storedLead = await withTenantDb(agent.authUserId, async (tx) =>
      (
        await tx.query<{ search_id: string | null }>(
          "SELECT search_id FROM public.leads WHERE id = $1",
          [rpcRes.leadId]
        )
      ).rows[0]
    );
    expect(storedLead?.search_id).toBe(rpcRes.searchId);

    expect(
      await getLeadIntakeDetails(
        agent.authUserId,
        agent.profile.id,
        rpcRes.leadId as string
      )
    ).toEqual({
      transcript: "Renter: Looking for a 1BR in Dallas under $1,700.",
      consentText: "I consent to contact.",
    });

    // Cross-tenant lookup returns null
    expect(
      await getLeadIntakeDetails(
        outsider.authUserId,
        agent.profile.id,
        rpcRes.leadId as string
      )
    ).toBeNull();

    // 2. Join path prefers search_id even when created_at differs and a decoy exists at lead.created_at
    const joinClientId = randomUUID();
    const joinLeadId = randomUUID();
    const linkedSearchId = randomUUID();
    const tLead = "2026-12-10T10:00:00.000Z";
    const tLinkedSearch = "2026-12-10T14:30:00.000Z";

    await withTenantDb(agent.authUserId, async (tx) => {
      await tx.query(
        "INSERT INTO public.clients (id, agent_id, full_name) VALUES ($1, $2, 'Join Client')",
        [joinClientId, agent.profile.id]
      );
      await tx.query(
        `INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at)
         VALUES ($1, $2, $3, 'Renamed Search', 'Linked transcript', $4)`,
        [linkedSearchId, agent.profile.id, joinClientId, tLinkedSearch]
      );
      await tx.query(
        `INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at)
         VALUES ($1, $2, $3, 'Concierge Intake — Decoy', 'Decoy transcript', $4)`,
        [randomUUID(), agent.profile.id, joinClientId, tLead]
      );
      await tx.query(
        `INSERT INTO public.leads (id, agent_id, client_id, search_id, source, consent_text, created_at)
         VALUES ($1, $2, $3, $4, 'RENTER_CONCIERGE', 'Join consent', $5)`,
        [joinLeadId, agent.profile.id, joinClientId, linkedSearchId, tLead]
      );
    });

    expect(
      await getLeadIntakeDetails(agent.authUserId, agent.profile.id, joinLeadId)
    ).toEqual({
      transcript: "Linked transcript",
      consentText: "Join consent",
    });

    // When search_id is present and linked search has raw_conversation = NULL, do NOT fall back to decoy
    await withTenantDb(agent.authUserId, async (tx) => {
      await tx.query(
        "UPDATE public.searches SET raw_conversation = NULL WHERE id = $1",
        [linkedSearchId]
      );
    });
    expect(
      await getLeadIntakeDetails(agent.authUserId, agent.profile.id, joinLeadId)
    ).toEqual({
      transcript: null,
      consentText: "Join consent",
    });

    // 3. Fallback path uses created_at match when leads.search_id IS NULL
    const fallbackClientId = randomUUID();
    const fallbackLeadId = randomUUID();
    const tFallback = "2026-12-11T09:00:00.000Z";

    await withTenantDb(agent.authUserId, async (tx) => {
      await tx.query(
        "INSERT INTO public.clients (id, agent_id, full_name) VALUES ($1, $2, 'Fallback Client')",
        [fallbackClientId, agent.profile.id]
      );
      await tx.query(
        `INSERT INTO public.searches (id, agent_id, client_id, search_name, raw_conversation, created_at)
         VALUES ($1, $2, $3, 'Concierge Intake — Fallback', 'Fallback transcript', $4)`,
        [randomUUID(), agent.profile.id, fallbackClientId, tFallback]
      );
      await tx.query(
        `INSERT INTO public.leads (id, agent_id, client_id, search_id, source, consent_text, created_at)
         VALUES ($1, $2, $3, NULL, 'RENTER_CONCIERGE', 'Fallback consent', $4)`,
        [fallbackLeadId, agent.profile.id, fallbackClientId, tFallback]
      );
    });

    expect(
      await getLeadIntakeDetails(
        agent.authUserId,
        agent.profile.id,
        fallbackLeadId
      )
    ).toEqual({
      transcript: "Fallback transcript",
      consentText: "Fallback consent",
    });

    // 4. Non-concierge lead returns transcript: null
    const manualLeadId = randomUUID();
    await withTenantDb(agent.authUserId, async (tx) => {
      await tx.query(
        `INSERT INTO public.leads (id, agent_id, client_id, source, consent_text)
         VALUES ($1, $2, $3, 'MANUAL', 'Manual consent')`,
        [manualLeadId, agent.profile.id, fallbackClientId]
      );
    });
    expect(
      await getLeadIntakeDetails(
        agent.authUserId,
        agent.profile.id,
        manualLeadId
      )
    ).toEqual({
      transcript: null,
      consentText: "Manual consent",
    });
  });

  it("uses the PostgREST embed on the Supabase join path and falls back to created_at when search_id is null", async () => {
    const agentId = randomUUID();
    const clientId = randomUUID();
    const leadId = randomUUID();
    const searchId = randomUUID();
    const createdAt = "2026-12-12T10:00:00.000Z";

    // Join path with single object embed (no searches query)
    const leadsMock = makeLeadSelectMock({
      data: {
        id: leadId,
        agent_id: agentId,
        client_id: clientId,
        search_id: searchId,
        created_at: createdAt,
        source: "RENTER_CONCIERGE",
        consent_text: "Supabase consent",
        search: {
          agent_id: agentId,
          raw_conversation: "Supabase linked transcript",
        },
      },
      error: null,
    });
    const fromFn = vi.fn((table: string) => {
      if (table === "leads") return leadsMock;
      throw new Error(`Unexpected query on table ${table}`);
    });
    supabaseMock.client = { from: fromFn };

    expect(await getLeadIntakeDetails("auth-1", agentId, leadId)).toEqual({
      transcript: "Supabase linked transcript",
      consentText: "Supabase consent",
    });
    expect(fromFn).toHaveBeenCalledTimes(1);
    expect(leadsMock.select).toHaveBeenCalledWith(
      expect.stringContaining("search:searches(agent_id,raw_conversation)")
    );

    // Join path with array embed and mismatched agent_id returns null transcript
    const arrayLeadsMock = makeLeadSelectMock({
      data: {
        id: leadId,
        agent_id: agentId,
        client_id: clientId,
        search_id: searchId,
        created_at: createdAt,
        source: "RENTER_CONCIERGE",
        consent_text: "Supabase consent",
        search: [
          {
            agent_id: randomUUID(),
            raw_conversation: "Wrong agent transcript",
          },
        ],
      },
      error: null,
    });
    supabaseMock.client = {
      from: vi.fn((table: string) => {
        if (table === "leads") return arrayLeadsMock;
        throw new Error(`Unexpected query on table ${table}`);
      }),
    };
    expect(await getLeadIntakeDetails("auth-1", agentId, leadId)).toEqual({
      transcript: null,
      consentText: "Supabase consent",
    });

    // Fallback path when search_id is null queries searches by created_at
    const fallbackLeadsMock = makeLeadSelectMock({
      data: {
        id: leadId,
        agent_id: agentId,
        client_id: clientId,
        search_id: null,
        created_at: createdAt,
        source: "RENTER_CONCIERGE",
        consent_text: "Fallback consent",
        search: null,
      },
      error: null,
    });
    const fallbackSearchMock = makeSearchFallbackMock({
      data: { raw_conversation: "Supabase fallback transcript" },
      error: null,
    });
    const fallbackFrom = vi.fn((table: string) => {
      if (table === "leads") return fallbackLeadsMock;
      if (table === "searches") return fallbackSearchMock;
      throw new Error(`Unexpected query on table ${table}`);
    });
    supabaseMock.client = { from: fallbackFrom };

    expect(await getLeadIntakeDetails("auth-1", agentId, leadId)).toEqual({
      transcript: "Supabase fallback transcript",
      consentText: "Fallback consent",
    });
    expect(fallbackFrom).toHaveBeenCalledWith("searches");
    expect(fallbackSearchMock.eqCalls).toEqual([
      ["agent_id", agentId],
      ["client_id", clientId],
      ["created_at", createdAt],
    ]);
    expect(fallbackSearchMock.like).toHaveBeenCalledWith(
      "search_name",
      "Concierge Intake%"
    );
  });
});
