import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import { POST as tasksPost } from "@/app/api/tasks/route";
import { LeadsManager } from "@/components/dashboard/leads-manager";
import * as authService from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import * as supabaseService from "@/lib/supabase/server";
import { capturePublicConciergeLead } from "@/lib/services/concierge";
import {
  addInteractionRecord,
  createClientRecord,
  getClientProfileBundle,
  listLeads,
} from "@/lib/services/crm";
import {
  LEAD_NEXT_ACTION_RULES,
  buildLeadSummary,
  evaluateLeadNextAction,
} from "@/lib/services/lead-summary";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import { seedSharedProperty, withSystemActor } from "./helpers/system-fixtures";

describe("T8 lead summary and next action", () => {
  let agent = { authUserId: "", profileId: "", agentSlug: "t8-locator" };
  const FIXED_NOW = new Date("2026-12-30T12:00:00.000Z");

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    await resetPgDatabaseForTests();

    const registered = await authService.registerAgentAccount(
      {
        fullName: "T8 Test Locator",
        email: "t8-locator@local.invalid",
        password: "StrongPassword123!",
        agentSlug: "t8-locator",
      },
      { skipCookie: true }
    );
    agent = {
      authUserId: registered.authUserId,
      profileId: registered.profile.id,
      agentSlug: registered.profile.agent_slug,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
  });

  it("builds lead summaries strictly from structured fields with zero model calls and omits empty fields", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const minimal = buildLeadSummary(
      {
        leadStatus: "NEW",
        consentStatus: "PENDING",
        createdAt: "2026-12-29T12:00:00.000Z",
        client: {},
        preferences: {},
      },
      { now: FIXED_NOW }
    );
    // Only Consent + Last activity (LEAD_CREATED) exist; no invented criteria, picks, reactions, or gaps.
    expect(minimal.fields.map((f) => f.key)).toEqual([
      "consent",
      "last_activity",
    ]);
    expect(minimal.fields.every((f) => f.source_field.length > 0)).toBe(true);
    expect(minimal.summary.map((s) => s.label)).toEqual([
      "Consent",
      "Last activity",
    ]);

    const full = buildLeadSummary(
      {
        clientName: "Taylor Morgan",
        leadStatus: "NEW",
        consentStatus: "GRANTED",
        createdAt: "2026-12-26T12:00:00.000Z",
        client: {
          budget_max: 1800,
          preferred_locations: ["Uptown"],
        },
        preferences: {
          budget_max: 1800,
          budget_soft: 1980,
          move_in_month: 2,
          move_in_year: 2027,
          move_in_flexible: true,
          pets_required: "dog",
          parking_required: true,
          bedroom_count: 1,
        },
        shortlistNames: ["McKinney Trail Lofts"],
        reactions: [
          {
            property_name: "Victory Station",
            reaction: "LOVE",
            reacted_at: "2026-12-28T12:00:00.000Z",
          },
        ],
        lastInteractionType: "SMS",
        lastInteractionAt: "2026-12-29T15:00:00.000Z",
        matches: [
          {
            property_name: "Lake Carolyn Overlook",
            verification_status: "NEEDS_CONFIRMATION",
            fee_schedule: null,
          },
          {
            property_name: "Stale Check Flats",
            verification_status: "VERIFIED",
            sources: [
              {
                verification_status: "VERIFIED",
                last_checked_at: "2026-12-01T12:00:00.000Z",
              },
            ],
            fee_schedule: { application_fee: 75 },
          },
        ],
      },
      { now: FIXED_NOW }
    );

    const byLabel = new Map(full.fields.map((f) => [f.label, f]));
    expect(byLabel.get("Budget & timing")?.value).toContain("soft up to $1,980/mo");
    expect(byLabel.get("Budget & timing")?.value).toContain("2/2027 (flexible)");
    expect(byLabel.get("Must-haves")?.value).toContain("Pets: dog");
    expect(byLabel.get("Must-haves")?.value).toContain("Parking: Required");
    expect(byLabel.get("Consent")?.value).toBe("Granted");
    expect(byLabel.get("Renter picks")?.value).toBe("McKinney Trail Lofts");
    expect(byLabel.get("Renter reactions")?.value).toBe("LOVE: Victory Station");
    expect(byLabel.get("Last activity")?.value).toContain("SMS");
    expect(byLabel.get("Verification gaps")?.value).toContain("Lake Carolyn Overlook");
    expect(byLabel.get("Verification gaps")?.value).toContain("fee schedule missing");
    expect(byLabel.get("Verification gaps")?.value).toContain("Stale Check Flats");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("evaluates every rule path and precedence order in LEAD_NEXT_ACTION_RULES", () => {
    expect(LEAD_NEXT_ACTION_RULES.map((r) => [r.ruleId, r.actionLabel])).toEqual([
      ["unverified_rate", "confirm rate"],
      ["renter_picked", "book tour"],
      ["no_response_48h", "follow up"],
      ["initial_follow_up", "follow up"],
    ]);

    const freshVerifiedMatch = {
      property_name: "Verified Lofts",
      verification_status: "VERIFIED",
      sources: [
        {
          verification_status: "VERIFIED",
          last_checked_at: "2026-12-28T12:00:00.000Z",
        },
      ],
      fee_schedule: { application_fee: 75 },
    };

    // Rule 1a: NEEDS_CONFIRMATION -> confirm rate (beats renter_picked & no_response_48h)
    const unverified = evaluateLeadNextAction(
      {
        clientName: "Ava",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-20T12:00:00.000Z",
        shortlistNames: ["Lake Carolyn Overlook"],
        matches: [
          {
            property_name: "Lake Carolyn Overlook",
            verification_status: "NEEDS_CONFIRMATION",
          },
        ],
      },
      { now: FIXED_NOW }
    );
    expect(unverified?.ruleId).toBe("unverified_rate");
    expect(unverified?.actionLabel).toBe("confirm rate");
    expect(unverified?.taskTitle).toContain("Confirm rate: Lake Carolyn Overlook");

    // Rule 1b: Stale VERIFIED source (>14d) -> confirm rate
    const stale = evaluateLeadNextAction(
      {
        clientName: "Ava",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-29T12:00:00.000Z",
        matches: [
          {
            property_name: "Old Check Court",
            verification_status: "VERIFIED",
            sources: [
              {
                verification_status: "VERIFIED",
                last_checked_at: "2026-12-10T12:00:00.000Z",
              },
            ],
          },
        ],
      },
      { now: FIXED_NOW }
    );
    expect(stale?.ruleId).toBe("unverified_rate");
    expect(stale?.actionLabel).toBe("confirm rate");

    // Rule 2a: shortlist pick -> book tour (beats no_response_48h)
    const pickedShortlist = evaluateLeadNextAction(
      {
        clientName: "Ben",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-20T12:00:00.000Z",
        shortlistNames: ["Verified Lofts"],
        matches: [freshVerifiedMatch],
      },
      { now: FIXED_NOW }
    );
    expect(pickedShortlist?.ruleId).toBe("renter_picked");
    expect(pickedShortlist?.actionLabel).toBe("book tour");
    expect(pickedShortlist?.source_field).toBe("leads.shortlist_names");

    // Rule 2b: comparison LOVE / LIKE reaction -> book tour
    const pickedLove = evaluateLeadNextAction(
      {
        clientName: "Cara",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-29T12:00:00.000Z",
        reactions: [
          {
            property_name: "Verified Lofts",
            reaction: "LOVE",
            reacted_at: "2026-12-29T18:00:00.000Z",
          },
        ],
        matches: [freshVerifiedMatch],
      },
      { now: FIXED_NOW }
    );
    expect(pickedLove?.ruleId).toBe("renter_picked");
    expect(pickedLove?.source_field).toBe("comparison_properties.renter_reaction");

    const pickedLike = evaluateLeadNextAction(
      {
        clientName: "Dana",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-29T12:00:00.000Z",
        reactions: [
          {
            property_name: "Verified Lofts",
            reaction: "LIKE",
            reacted_at: "2026-12-29T18:00:00.000Z",
          },
        ],
      },
      { now: FIXED_NOW }
    );
    expect(pickedLike?.ruleId).toBe("renter_picked");

    // Rule 2c: REQUESTED tour -> book tour; CONFIRMED tour suppresses book tour
    const tourRequested = evaluateLeadNextAction(
      {
        clientName: "Eli",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-29T12:00:00.000Z",
        tourStatus: "REQUESTED",
        tourPropertyName: "Verified Lofts",
      },
      { now: FIXED_NOW }
    );
    expect(tourRequested?.ruleId).toBe("renter_picked");
    expect(tourRequested?.source_field).toBe("tours.status");

    const tourConfirmed = evaluateLeadNextAction(
      {
        clientName: "Eli",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-29T12:00:00.000Z",
        shortlistNames: ["Verified Lofts"],
        tourStatus: "CONFIRMED",
        tourPropertyName: "Verified Lofts",
      },
      { now: FIXED_NOW }
    );
    expect(tourConfirmed).toBeNull();

    // Rule 3: no_response_48h exact boundary (47h59m vs 48h00m)
    const under48h = evaluateLeadNextAction(
      {
        clientName: "Finn",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-20T12:00:00.000Z",
        lastInteractionType: "EMAIL",
        lastInteractionAt: "2026-12-28T12:01:00.000Z", // 47h59m ago
      },
      { now: FIXED_NOW }
    );
    expect(under48h).toBeNull();

    const at48h = evaluateLeadNextAction(
      {
        clientName: "Finn",
        leadStatus: "CONTACTED",
        consentStatus: "GRANTED",
        createdAt: "2026-12-20T12:00:00.000Z",
        lastInteractionType: "EMAIL",
        lastInteractionAt: "2026-12-28T12:00:00.000Z", // exactly 48h ago
      },
      { now: FIXED_NOW }
    );
    expect(at48h?.ruleId).toBe("no_response_48h");
    expect(at48h?.actionLabel).toBe("follow up");

    // Rule 4: initial_follow_up on NEW lead with no higher-priority trigger
    const initialNew = evaluateLeadNextAction(
      {
        clientName: "Gia",
        leadStatus: "NEW",
        consentStatus: "GRANTED",
        createdAt: "2026-12-30T11:00:00.000Z",
      },
      { now: FIXED_NOW }
    );
    expect(initialNew?.ruleId).toBe("initial_follow_up");
    expect(initialNew?.actionLabel).toBe("follow up");

    // Closed statuses return null
    expect(
      evaluateLeadNextAction(
        {
          clientName: "Hana",
          leadStatus: "CONVERTED",
          consentStatus: "GRANTED",
          createdAt: "2026-12-01T12:00:00.000Z",
        },
        { now: FIXED_NOW }
      )
    ).toBeNull();
    expect(
      evaluateLeadNextAction(
        {
          clientName: "Ian",
          leadStatus: "ARCHIVED",
          consentStatus: "GRANTED",
          createdAt: "2026-12-01T12:00:00.000Z",
        },
        { now: FIXED_NOW }
      )
    ).toBeNull();
  });

  it("auto-creates rule-table tasks for new manual leads and concierge leads", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    // 1. Manual lead via createClientRecord lands with initial rule-table task
    const manualClient = await createClientRecord(
      agent.authUserId,
      agent.profileId,
      { full_name: "Manual New Lead" }
    );
    const manualBundle = await getClientProfileBundle(
      agent.authUserId,
      manualClient.id
    );
    expect(manualBundle?.tasks).toHaveLength(1);
    expect(manualBundle?.tasks[0].title).toBe("Follow up with Manual New Lead");
    expect(manualBundle?.tasks[0].status).toBe("PENDING");

    // 2. Concierge lead with no picks -> Follow up task
    const conciergePlain = await capturePublicConciergeLead({
      agentSlug: agent.agentSlug,
      fullName: "Concierge No Picks",
      email: "t8-plain@renter.invalid",
      consentGranted: true,
      consentText: "I consent to sharing my preferences with T8 Test Locator.",
      criteria: extractedPreferencesSchema.parse({
        preferred_cities: ["Dallas"],
        budget_max: 1700,
      }),
      shortlistIds: [],
    });
    const plainBundle = await getClientProfileBundle(
      agent.authUserId,
      conciergePlain.clientId
    );
    expect(plainBundle?.tasks).toHaveLength(1);
    expect(plainBundle?.tasks[0].title).toBe(
      "Follow up with Concierge No Picks"
    );

    // 3. Concierge RPC with an unverified match -> Confirm rate task
    const unverifiedProp = await seedSharedProperty(agent.authUserId, {
      property_name: "T8 Unverified Flats",
      address: "100 T8 St",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      verification_status: "NEEDS_CONFIRMATION",
    });
    const db = await getPgDatabase();
    const unverifiedRes = await db.query<{ result: { clientId: string } }>(
      `SELECT public.capture_public_concierge_lead(
         $1, 'Concierge Unverified', 't8-unver@renter.invalid', NULL, true,
         'I consent to contact for T8 test.', '{}'::jsonb, 'brief', NULL,
         $2::jsonb, NULL, NULL
       ) AS result`,
      [
        agent.agentSlug,
        JSON.stringify([
          {
            property_id: unverifiedProp.id,
            match_score: 70,
            verification_status: "NEEDS_CONFIRMATION",
          },
        ]),
      ]
    );
    const unverBundle = await getClientProfileBundle(
      agent.authUserId,
      unverifiedRes.rows[0].result.clientId
    );
    expect(unverBundle?.tasks).toHaveLength(1);
    expect(unverBundle?.tasks[0].title).toBe(
      "Confirm rate: T8 Unverified Flats (Concierge Unverified)"
    );

    // 4. Concierge RPC with a verified picked property -> Book tour task
    const pickedProp = await seedSharedProperty(agent.authUserId, {
      property_name: "T8 Verified Pick",
      address: "200 T8 Ave",
      city: "Dallas",
      state: "TX",
      postal_code: "75204",
      verification_status: "VERIFIED",
    });
    await withSystemActor(agent.authUserId, async (tx) => {
      await tx.query(
        `INSERT INTO public.floor_plans (property_id, floor_plan_name, bedrooms, bathrooms, pricing_min, pricing_max, availability_status)
         VALUES ($1, 'T1', 1, 1, 1400, 1500, 'AVAILABLE')`,
        [pickedProp.id]
      );
      await tx.exec(`
        alter view intake.current_checks rename to t8_real_checks;
        create view intake.current_checks as
          select * from intake.t8_real_checks
          union all
          select p.id, f.id, 't8-demo', now()
          from public.properties p
          join public.floor_plans f on f.property_id = p.id
          where p.id = '${pickedProp.id}';
      `);
    });
    const pickedRes = await db.query<{ result: { clientId: string } }>(
      `SELECT public.capture_public_concierge_lead(
         $1, 'Concierge Picker', 't8-pick@renter.invalid', NULL, true,
         'I consent to contact for T8 test.', $2::jsonb, 'brief', NULL,
         $3::jsonb, NULL, NULL
       ) AS result`,
      [
        agent.agentSlug,
        JSON.stringify({ shortlist_ids: [pickedProp.id] }),
        JSON.stringify([
          {
            property_id: pickedProp.id,
            match_score: 90,
            verification_status: "VERIFIED",
          },
        ]),
      ]
    );
    await db.exec(
      "drop view intake.current_checks; alter view intake.t8_real_checks rename to current_checks;"
    );
    const pickedBundle = await getClientProfileBundle(
      agent.authUserId,
      pickedRes.rows[0].result.clientId
    );
    expect(pickedBundle?.tasks).toHaveLength(1);
    expect(pickedBundle?.tasks[0].title).toBe(
      "Book tour: T8 Verified Pick for Concierge Picker"
    );

    // Zero model / HTTP calls throughout.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("listLeads is read-only in local PostgreSQL, including for NEW leads with no tasks", async () => {
    const manualClient = await createClientRecord(
      agent.authUserId,
      agent.profileId,
      { full_name: "Local Read Only Lead" }
    );
    const existingClient = await createClientRecord(
      agent.authUserId,
      agent.profileId,
      { full_name: "Local Existing Task Lead" }
    );
    // Simulate an existing NEW lead with zero tasks.
    await withSystemActor(agent.authUserId, async (tx) => {
      await tx.query("DELETE FROM public.tasks WHERE client_id = $1", [
        manualClient.id,
      ]);
    });

    const db = await getPgDatabase();
    const snapshot = async () => {
      const tables = await db.query<{ tablename: string }>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
      );
      const data: Record<string, unknown[]> = {};
      for (const { tablename } of tables.rows) {
        const quoted = '"' + tablename.replace(/"/g, '""') + '"';
        const rows = await db.query<{ row: string }>(
          `SELECT to_jsonb(t)::text AS row FROM public.${quoted} t ORDER BY 1`
        );
        data[tablename] = rows.rows;
      }
      return data;
    };
    const before = await snapshot();

    const statements: string[] = [];
    const originalTransaction = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementation(
      (callback) =>
        originalTransaction(async (tx) => {
          const query = tx.query.bind(tx);
          const exec = tx.exec.bind(tx);
          tx.query = ((sql: string, ...args: unknown[]) => {
            statements.push(sql);
            return (query as (...values: unknown[]) => unknown)(sql, ...args);
          }) as typeof tx.query;
          tx.exec = ((sql: string, ...args: unknown[]) => {
            statements.push(sql);
            return (exec as (...values: unknown[]) => unknown)(sql, ...args);
          }) as typeof tx.exec;
          return callback(tx);
        })
    );
    const dbQuerySpy = vi.spyOn(db, "query");
    const dbExecSpy = vi.spyOn(db, "exec");

    const results: Awaited<ReturnType<typeof listLeads>>[] = [];
    try {
      results.push(await listLeads(agent.authUserId));
      results.push(
        ...(await Promise.all([
          listLeads(agent.authUserId),
          listLeads(agent.authUserId),
        ]))
      );
      statements.push(
        ...dbQuerySpy.mock.calls.map((call) => call[0]),
        ...dbExecSpy.mock.calls.map((call) => call[0])
      );
    } finally {
      vi.restoreAllMocks();
    }

    expect(
      statements.filter((sql) => /FROM public\.leads l/.test(sql))
    ).toHaveLength(3);
    for (const sql of statements) {
      const normalized = sql.trim();
      const sessionSetup =
        /^SET LOCAL ROLE authenticated;?$/i.test(normalized) ||
        /^SELECT set_config\('request\.jwt\.claim\.sub'/i.test(normalized);
      if (!sessionSetup) {
        expect(normalized).toMatch(/^SELECT\b/i);
      }
      expect(normalized).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE)\b/i
      );
    }

    for (const leads of results) {
      const manualLead = leads.find((l) => l.client_id === manualClient.id)!;
      expect(manualLead).toBeDefined();
      expect(manualLead.status).toBe("NEW");
      expect(manualLead.openTaskCount).toBe(0);
      expect(manualLead.suggestedNextAction).toMatchObject({
        ruleId: "initial_follow_up",
        taskTitle: "Follow up with Local Read Only Lead",
      });
      expect(manualLead).not.toHaveProperty("intake_transcript");
      expect(manualLead).not.toHaveProperty("consent_text");

      const existingLead = leads.find(
        (l) => l.client_id === existingClient.id
      )!;
      expect(existingLead.openTaskCount).toBe(1);
    }
    expect(await snapshot()).toEqual(before);
    const afterRelist = await getClientProfileBundle(
      agent.authUserId,
      manualClient.id
    );
    expect(afterRelist?.tasks).toHaveLength(0);
  });

  it("listLeads is read-only in Supabase, including for NEW leads with no tasks", async () => {
    const baseLead = {
      agent_id: agent.profileId,
      source: "MANUAL",
      status: "NEW",
      consent_status: "GRANTED",
      created_at: new Date().toISOString(),
      shortlist_names: [],
    };
    const client = {
      full_name: "Supabase Read Only Lead",
      email: null,
      phone: null,
      renter_preferences: [],
      tours: [],
      interactions: [],
      tasks: [] as { id: string; status: string }[],
      comparisons: [],
      searches: [],
    };
    const rows = [
      {
        ...baseLead,
        id: "lead-without-tasks",
        client_id: "client-without-tasks",
        clients: client,
      },
      {
        ...baseLead,
        id: "lead-with-tasks",
        client_id: "client-with-tasks",
        clients: {
          ...client,
          full_name: "Supabase Existing Task Lead",
          tasks: [
            { id: "task-open", status: "PENDING" },
            { id: "task-done", status: "COMPLETED" },
          ],
        },
      },
    ];
    const before = structuredClone(rows);
    const operations: string[] = [];
    const writes: string[] = [];
    const select = vi.fn(() => ({
      order: async () => ({ data: rows, error: null }),
    }));
    const write = (operation: string) =>
      vi.fn(async () => {
        writes.push(operation);
        return { data: null, error: null };
      });
    const from = vi.fn((table: string) => {
      operations.push(table);
      return {
        select,
        insert: write(table + ".insert"),
        update: write(table + ".update"),
        upsert: write(table + ".upsert"),
        delete: write(table + ".delete"),
      };
    });
    const rpc = write("rpc");

    vi.spyOn(supabaseService, "isSupabaseServerConfigured").mockReturnValue(
      true
    );
    vi.spyOn(supabaseService, "createSupabaseServerClient").mockResolvedValue({
      from,
      rpc,
    } as unknown as NonNullable<
      Awaited<ReturnType<typeof supabaseService.createSupabaseServerClient>>
    >);

    const results = [
      await listLeads(agent.authUserId),
      ...(await Promise.all([
        listLeads(agent.authUserId),
        listLeads(agent.authUserId),
      ])),
    ];

    expect(writes).toEqual([]);
    expect(operations).toEqual(["leads", "leads", "leads"]);
    expect(select).toHaveBeenCalledTimes(3);
    for (const leads of results) {
      expect(leads).toHaveLength(2);
      expect(leads[0].status).toBe("NEW");
      expect(leads[0].openTaskCount).toBe(0);
      expect(leads[0].suggestedNextAction).toMatchObject({
        ruleId: "initial_follow_up",
        taskTitle: "Follow up with Supabase Read Only Lead",
      });
      expect(leads[1].openTaskCount).toBe(1);
    }
    expect(rows).toEqual(before);
  });

  it("renders suggested next action button in LeadsManager and creates a task via POST /api/tasks", async () => {
    const leads = await listLeads(agent.authUserId);
    const targetLead = leads.find((l) =>
      l.client_name?.includes("Concierge Unverified")
    )!;
    expect(targetLead).toBeDefined();
    expect(targetLead.suggestedNextAction?.ruleId).toBe("unverified_rate");
    expect(targetLead.suggestedNextAction?.actionLabel).toBe("confirm rate");

    // Also add an interaction to verify lastActivity updates in listLeads
    await addInteractionRecord(agent.authUserId, agent.profileId, {
      client_id: targetLead.client_id,
      interaction_type: "CALL",
      content: "Called leasing desk",
    });

    const serializedLead = JSON.parse(
      JSON.stringify(targetLead)
    ) as typeof targetLead;
    const html = renderToStaticMarkup(
      <LeadsManager initialLeads={[serializedLead]} />
    );
    expect(html).toContain('data-testid="lead-next-action"');
    expect(html).toContain('data-rule-id="unverified_rate"');
    expect(html).toContain("Create task: confirm rate");
    expect(html).toContain("Consent");
    expect(html).toContain("Last activity");
    expect(html).toContain("Verification gaps");

    // One-click POST /api/tasks payload persists a task
    vi.spyOn(authService, "getCurrentAgentSession").mockResolvedValue({
      authUserId: agent.authUserId,
      profile: { id: agent.profileId } as never,
    });
    const action = targetLead.suggestedNextAction!;
    const taskRes = await tasksPost(
      new Request("http://localhost/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: targetLead.client_id,
          title: action.taskTitle,
          description: action.taskDescription,
          due_date: action.dueDateIso,
        }),
      })
    );
    expect(taskRes.status).toBe(201);
    const created = (await taskRes.json()) as {
      task: { title: string; client_id: string };
    };
    expect(created.task.title).toBe(action.taskTitle);
    expect(created.task.client_id).toBe(targetLead.client_id);
  });
});
