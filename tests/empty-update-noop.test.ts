import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ client: null as any }));
vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => true,
  createSupabaseServerClient: async () => holder.client,
}));
vi.mock("@/lib/db", () => ({
  withTenantDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
  withAnonDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
}));
// Admin boundary setup only: the signed-in session is an intake admin and the
// admin client is the same Supabase mock. Assertions below are unchanged.
vi.mock("@/lib/auth/intake-admin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/intake-admin")>("@/lib/auth/intake-admin");
  return {
    ...actual,
    requireIntakeAdmin: async () => ({
      ok: true,
      authUserId: "11111111-1111-4111-8111-111111111111",
      db: holder.client,
    }),
  };
});
vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () => ({
    authUserId: "11111111-1111-4111-8111-111111111111",
    profile: { id: "11111111-1111-4111-8111-111111111111" },
  }),
}));

import * as properties from "@/lib/services/properties";
import * as commissions from "@/lib/services/commissions";
import * as crm from "@/lib/services/crm";
import * as propertyRoute from "@/app/api/properties/[id]/route";
import * as commissionsRoute from "@/app/api/commissions/route";
import * as clientRoute from "@/app/api/clients/[id]/route";
import * as preferencesRoute from "@/app/api/clients/[id]/preferences/route";
import * as leadsRoute from "@/app/api/leads/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as toursRoute from "@/app/api/tours/route";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import { SupabaseWriteError } from "@/lib/supabase/write-error";
import { createSupabaseWriteMock, ID, MARKER, injectedError, type MockResult } from "./helpers/supabase-write-mock";

interface Call {
  table: string;
  operation: string;
  payload?: unknown;
  selected?: string;
  filters: [string, unknown][];
  single: boolean;
}

const base = createSupabaseWriteMock();
let calls: Call[] = [];
let missing = false;
let failTarget: string | null = null;
let failReadTarget: string | null = null;
let failReadSelected: string | null = null;
let writeConflict = false;

const existing = {
  id: ID,
  agent_id: ID,
  client_id: ID,
  property_id: ID,
  property_name: "Existing property",
  full_name: "Existing client",
  notes: "Existing notes",
  is_archived: false,
  amenities: [],
  status: "NEW",
  invoice_sent_at: null,
  paid_at: null,
  clients: { full_name: "Joined client" },
  properties: { property_name: "Joined property" },
  updated_at: "2026-12-01T00:00:00.000Z",
};

holder.client = {
  from(table: string) {
    const query = base.client.from(table) as Record<string, any>;
    const call: Call = { table, operation: "select", filters: [], single: false };
    const wrapper: Record<string, any> = {};
    for (const key of Object.keys(query)) {
      if (key === "then") continue;
      wrapper[key] = (...args: any[]) => {
        if (["insert", "update", "delete", "upsert"].includes(key)) {
          call.operation = key;
          call.payload = args[0];
        }
        if (key === "select") call.selected = args[0];
        if (key === "eq") call.filters.push([args[0], args[1]]);
        if (key === "single" || key === "maybeSingle") call.single = true;
        query[key](...args);
        return wrapper;
      };
    }
    wrapper.then = (resolve: (r: MockResult) => unknown, reject?: (e: unknown) => unknown) => {
      calls.push({ ...call });
      let result: MockResult;
      if (call.operation !== "select" && writeConflict) {
        result = { data: null, error: injectedError(" commissions_one_per_tour") };
      } else if (call.operation !== "select" && failTarget === call.table) {
        result = { data: null, error: injectedError() };
      } else if (call.operation === "select" && failReadSelected !== null && table === "commissions" && call.selected === failReadSelected) {
        result = { data: null, error: injectedError() };
      } else if (call.operation === "select" && failReadTarget === call.table) {
        result = { data: null, error: injectedError() };
      } else if (call.operation !== "select" && call.operation !== "upsert" && isEmpty(call.payload)) {
        // Model an empty update that does not succeed, as a blocked property write would.
        result = { data: call.single ? null : [], error: null };
      } else if (missing) {
        result = { data: call.single ? null : [], error: null };
      } else if (call.operation === "select" && !call.single && table !== "properties") {
        result = { data: [], error: null };
      } else {
        const row = call.operation === "select" ? { ...existing } : { ...existing, notes: "Written notes" };
        if (call.table === "leads") {
          const lead = { id: ID, status: call.operation === "select" ? "NEW" : "CONTACTED" };
          result = { data: call.single ? lead : [lead], error: null };
        } else {
          result = { data: call.single ? row : [row], error: null };
        }
      }
      return Promise.resolve(result).then(resolve, reject);
    };
    return wrapper;
  },
};

function isEmpty(payload: unknown): boolean {
  return Object.keys(JSON.parse(JSON.stringify(payload ?? {}))).length === 0;
}

const writes = () => calls.filter((c) => c.operation !== "select");

type Handler = (request: any, context: { params: Promise<{ id: string }> }) => Promise<Response>;

interface Case {
  name: string;
  table: string;
  run: (updates: any) => Promise<unknown>;
  empty: unknown;
  change: Record<string, unknown>;
  expectedPatch: Record<string, unknown>;
  selected: string;
  patchObject: boolean;
  handler: Handler;
  routeEmpty: Record<string, unknown>;
  routeChange: Record<string, unknown>;
  responseKey: string;
}

const cases: Case[] = [
  {
    name: "updateSharedProperty", table: "properties",
    run: (u) => properties.updateSharedProperty(ID, ID, u),
    empty: {}, change: { description: "Updated" }, expectedPatch: { description: "Updated" },
    selected: "*", patchObject: true,
    handler: propertyRoute.PATCH, routeEmpty: {}, routeChange: { description: "Updated" }, responseKey: "property",
  },
  {
    name: "updateCommissionRecord", table: "commissions",
    run: (u) => commissions.updateCommissionRecord(ID, ID, u),
    empty: {}, change: { guest_card_confirmed: false }, expectedPatch: { guest_card_confirmed: false },
    selected: "*, clients(full_name), properties(property_name)", patchObject: true,
    handler: commissionsRoute.PATCH, routeEmpty: { id: ID }, routeChange: { id: ID, guest_card_confirmed: false }, responseKey: "commission",
  },
  {
    name: "updateClientRecord", table: "clients",
    run: (u) => crm.updateClientRecord(ID, ID, u),
    empty: {}, change: { notes: null }, expectedPatch: { notes: null },
    selected: "*", patchObject: true,
    handler: clientRoute.PATCH, routeEmpty: {}, routeChange: { notes: null }, responseKey: "client",
  },
  {
    name: "updateTourRecord", table: "tours",
    run: (u) => crm.updateTourRecord(ID, ID, u),
    empty: {}, change: { guest_card_registered: false }, expectedPatch: { guest_card_registered: false },
    selected: "*", patchObject: true,
    handler: toursRoute.PATCH, routeEmpty: { id: ID }, routeChange: { id: ID, guest_card_registered: false }, responseKey: "tour",
  },
  {
    name: "updateLeadStatus", table: "leads",
    run: (u) => crm.updateLeadStatus(ID, ID, u),
    empty: undefined, change: { status: "CONTACTED" }, expectedPatch: { status: "CONTACTED" },
    selected: "id,status", patchObject: false,
    handler: leadsRoute.PATCH, routeEmpty: { id: ID }, routeChange: { id: ID, status: "CONTACTED" }, responseKey: "lead",
  },
  {
    name: "updateTaskStatus", table: "tasks",
    run: (u) => crm.updateTaskStatus(ID, ID, u),
    empty: undefined, change: { status: "COMPLETED" }, expectedPatch: { status: "COMPLETED" },
    selected: "*", patchObject: false,
    handler: tasksRoute.PATCH, routeEmpty: { id: ID }, routeChange: { id: ID, status: "COMPLETED" }, responseKey: "task",
  },
];

function nonempty(c: Case): any {
  return c.patchObject ? c.change : c.change.status;
}

function send(c: Pick<Case, "handler">, body: unknown, method = "PATCH"): Promise<Response> {
  return c.handler(new Request("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: ID }) });
}

beforeEach(() => {
  base.reset();
  calls = [];
  missing = false;
  failTarget = null;
  failReadTarget = null;
  failReadSelected = null;
  writeConflict = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("empty Supabase update patches", () => {
  describe.each(cases)("$name", (c) => {
    it("skips the write and returns the existing record for an empty patch", async () => {
      const result = await c.run(c.empty);
      expect(writes()).toEqual([]);
      expect(result).toMatchObject(c.table === "leads"
        ? { id: ID, status: "NEW" }
        : { id: ID, notes: "Existing notes", updated_at: existing.updated_at });
      const reads = calls.filter((call) => call.table === c.table && call.operation === "select" && call.selected === c.selected);
      expect(reads.length).toBeGreaterThan(0);
      expect(reads[0].filters).toEqual([["id", ID]]);
      if (c.table === "commissions") {
        expect(result).toMatchObject({ client_name: "Joined client", property_name: "Existing property" });
      }
    });

    if (c.patchObject) {
      it("treats a patch whose fields are all undefined as empty", async () => {
        const result = await c.run({ ...Object.fromEntries(Object.keys(c.change).map((k) => [k, undefined])) });
        expect(writes()).toEqual([]);
        expect(result).toMatchObject({ id: ID, notes: "Existing notes" });
      });
    }


    it("throws when the empty-patch read fails, without treating it as missing", async () => {
      failReadTarget = c.table;
      const error = await c.run(c.empty).then(() => undefined, (e) => e);
      expect(error).toBeInstanceOf(Error);
      expect(String(error?.message ?? "")).not.toContain(MARKER);
      expect(writes()).toEqual([]);
    });

    if (c.patchObject) {
      it("route returns non-2xx, not 404, when the empty-patch read fails, without leaking the database text", async () => {
        failReadTarget = c.table;
        const response = await send(c, c.routeEmpty);
        const text = await response.text();
        expect(writes()).toEqual([]);
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.status).not.toBe(404);
        expect(response.status).toBeLessThan(600);
        expect(text).not.toContain(MARKER);
      });
    }

    it("returns null without writing when an empty patch targets a missing record", async () => {
      missing = true;
      await expect(c.run(c.empty)).resolves.toBeNull();
      expect(writes()).toEqual([]);
    });

    it("still writes a non-empty patch", async () => {
      const result = await c.run(nonempty(c));
      expect(writes()).toEqual([
        expect.objectContaining({
          table: c.table,
          operation: "update",
          payload: c.expectedPatch,
          filters: [["id", ID]],
        }),
      ]);
      expect(result).toMatchObject({ id: ID });
    });

    it("still throws when a non-empty write fails", async () => {
      failTarget = c.table;
      await expect(c.run(nonempty(c))).rejects.toBeInstanceOf(SupabaseWriteError);
      expect(writes()).toHaveLength(1);
    });

    if (c.patchObject) {
      it("route returns 200 and the existing record for an empty patch", async () => {
        const response = await send(c, c.routeEmpty);
        expect(writes()).toEqual([]);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body[c.responseKey]).toMatchObject({ id: ID, notes: "Existing notes" });
      });

      it("route returns 404 for an empty patch on a missing record", async () => {
        missing = true;
        const response = await send(c, c.routeEmpty);
        expect(writes()).toEqual([]);
        expect(response.status).toBe(404);
      });
    } else {
      it("route still rejects a missing status", async () => {
        const response = await send(c, c.routeEmpty);
        expect(response.status).toBe(400);
        expect(calls).toEqual([]);
      });
    }

    it("route returns a generic 500 when a non-empty write fails", async () => {
      failTarget = c.table;
      const response = await send(c, c.routeChange);
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ error: "Unable to save changes. Please try again." });
      expect(text).not.toContain(MARKER);
    });
  });

  describe("commission read failures", () => {
    const commission = () => cases.find((c) => c.table === "commissions")!;
    const failures = [
      { name: "initial read, empty patch", selected: "invoice_sent_at, paid_at", updates: {} },
      { name: "initial read, non-empty patch", selected: "invoice_sent_at, paid_at", updates: { notes: "Updated" } },
      { name: "existing-record read, empty patch", selected: "*, clients(full_name), properties(property_name)", updates: {} },
    ];

    it.each(failures)("throws with the original cause: $name", async (f) => {
      failReadSelected = f.selected;
      const error = await commissions.updateCommissionRecord(ID, ID, f.updates).then(() => undefined, (e) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error.cause).toEqual(injectedError());
      expect(error.message).not.toContain(MARKER);
      expect(writes()).toEqual([]);
    });

    it.each(failures)("route returns the generic 500: $name", async (f) => {
      failReadSelected = f.selected;
      const response = await send(commission(), { id: ID, ...f.updates });
      const text = await response.text();
      expect(response.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ error: "Unable to save changes. Please try again." });
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain("Supabase");
      expect(console.error).toHaveBeenCalled();
      const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logged).toContain(MARKER);
      expect(writes()).toEqual([]);
    });

    it("route still returns 404 for a missing commission", async () => {
      missing = true;
      const response = await send(commission(), { id: ID, notes: "Updated" });
      expect(response.status).toBe(404);
      expect(writes()).toEqual([]);
    });

    it("route still returns 409 for a commission conflict", async () => {
      writeConflict = true;
      const response = await send(commission(), { id: ID, notes: "Updated" });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "This tour already has a commission. Refresh the ledger." });
    });
  });

});

describe("preference updates", () => {
  it("saves replacement preferences and skips an empty client sync", async () => {
    const result = await crm.upsertRenterPreferences(ID, ID, ID, extractedPreferencesSchema.parse({}));
    expect(result).toMatchObject({ id: ID });
    expect(writes()).toEqual([
      expect.objectContaining({
        table: "renter_preferences",
        operation: "upsert",
        payload: expect.objectContaining({ client_id: ID, agent_id: ID, budget_min: null, preferred_cities: [] }),
      }),
    ]);
    expect(calls.some((c) => c.table === "clients" && c.operation !== "select")).toBe(false);
  });

  it("route saves empty preferences without syncing clients", async () => {
    const response = await send({ handler: preferencesRoute.PUT }, {}, "PUT");
    expect(response.status).toBe(200);
    expect(writes().map((c) => [c.table, c.operation])).toEqual([["renter_preferences", "upsert"]]);
  });

  it("still syncs clients when preferences contain synced fields", async () => {
    await crm.upsertRenterPreferences(ID, ID, ID, extractedPreferencesSchema.parse({ budget_min: 1000 }));
    expect(writes().map((c) => [c.table, c.operation])).toEqual([
      ["renter_preferences", "upsert"],
      ["clients", "update"],
    ]);
    expect(writes()[1].payload).toEqual({ budget_min: 1000 });
  });

  it.each(["renter_preferences", "clients"])("throws when the non-empty preference write to %s fails", async (table) => {
    failTarget = table;
    await expect(
      crm.upsertRenterPreferences(ID, ID, ID, extractedPreferencesSchema.parse({ budget_min: 1000 }))
    ).rejects.toBeInstanceOf(SupabaseWriteError);
  });
});
