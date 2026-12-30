import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID = "11111111-1111-4111-8111-111111111111";

const state = vi.hoisted(() => ({
  session: null as null | { authUserId: string },
  adminCheck: { data: true as unknown, error: null as unknown },
  keyMissing: false,
  rpcCalls: [] as { fn: string; args: any }[],
  writes: [] as { table: string; operation: string }[],
  userClientWrites: 0,
}));

function makeClient(kind: "admin" | "user") {
  const row = {
    id: ID, property_id: ID, property_name: "Test Property", amenities: [],
    bedrooms: 1, bathrooms: 1, floor_plan_name: "A1",
  };
  return {
    async rpc(fn: string, args: any) {
      state.rpcCalls.push({ fn, args });
      if (fn === "intake_admin_check") return state.adminCheck;
      return { data: { ok: true }, error: null };
    },
    from(table: string) {
      let operation = "select";
      let single = false;
      const q: any = {};
      for (const m of ["eq", "in", "ilike", "neq", "order", "range", "limit"]) q[m] = () => q;
      q.select = () => q;
      for (const op of ["insert", "update", "delete", "upsert"]) {
        q[op] = () => {
          operation = op;
          if (kind === "admin") state.writes.push({ table, operation: op });
          else state.userClientWrites++;
          return q;
        };
      }
      q.single = () => { single = true; return q; };
      q.maybeSingle = () => { single = true; return q; };
      q.then = (resolve: any, reject: any) => {
        let data: unknown;
        if (operation === "select") data = single ? { ...row } : table === "properties" ? [{ ...row }] : [];
        else data = single ? { ...row } : [{ ...row }];
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      };
      return q;
    },
  };
}

const adminClient = makeClient("admin");
const userClient = makeClient("user");

vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => true,
  createSupabaseServerClient: async () => userClient,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/admin")>("@/lib/supabase/admin");
  return {
    ...actual,
    createSupabaseAdminClient: () => {
      if (state.keyMissing) throw new actual.AdminBoundaryConfigError();
      return adminClient;
    },
  };
});
vi.mock("@/lib/db", () => ({
  withTenantDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
  withAnonDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
  withSystemAuthDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
}));
vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () =>
    state.session ? { ...state.session, profile: { id: state.session.authUserId } } : null,
  requireAgentSession: async () => {
    if (!state.session) throw new Error("NEXT_REDIRECT");
    return { ...state.session, profile: { id: state.session.authUserId } };
  },
}));

import * as properties from "@/app/api/properties/route";
import * as property from "@/app/api/properties/[id]/route";
import * as floorPlans from "@/app/api/properties/[id]/floor-plans/route";
import * as locatorNotes from "@/app/api/properties/[id]/locator-notes/route";
import * as verify from "@/app/api/properties/[id]/verify/route";
import * as intakeRoute from "@/app/api/intake/route";
import { canManage } from "@/lib/intake/server";

type Handler = (request: any, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const routes: { name: string; method: string; handler: Handler; body: unknown; success: number; table: string }[] = [
  { name: "POST /api/properties", method: "POST", handler: properties.POST as Handler, success: 201, table: "properties",
    body: { property_name: "Test Property", address: "1 Test St", city: "Dallas", postal_code: "75201" } },
  { name: "PATCH /api/properties/[id]", method: "PATCH", handler: property.PATCH as Handler, success: 200, table: "properties",
    body: { description: "Updated" } },
  { name: "POST /api/properties/[id]/floor-plans", method: "POST", handler: floorPlans.POST as Handler, success: 201, table: "floor_plans",
    body: { floor_plan_name: "A1", bedrooms: 1, bathrooms: 1 } },
  { name: "PUT /api/properties/[id]/locator-notes", method: "PUT", handler: locatorNotes.PUT as Handler, success: 200, table: "property_locator_notes",
    body: { management_company: "Test" } },
  { name: "POST /api/properties/[id]/verify", method: "POST", handler: verify.POST as Handler, success: 201, table: "property_sources",
    body: { minimum_price: 1200, verification_status: "VERIFIED", source_name: "Leasing office", source_type: "LEASING_OFFICE" } },
];

function send(handler: Handler, method: string, body: unknown) {
  return handler(
    new Request("http://localhost/api/test", {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: ID }) }
  );
}

function sendIntake(body: unknown = { action: "report", group: "city", area: "", issue: "", provider: "", offset: 0, search: "" }) {
  return intakeRoute.POST(
    new Request("http://localhost/api/intake", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  state.session = { authUserId: ADMIN };
  state.adminCheck = { data: true, error: null };
  state.keyMissing = false;
  state.rpcCalls = [];
  state.writes = [];
  state.userClientWrites = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("catalog admin boundary (cloud)", () => {
  it.each(routes)("$name succeeds for an intake admin and writes through the admin client", async (c) => {
    const res = await send(c.handler, c.method, c.body);
    expect(res.status, await res.clone().text()).toBe(c.success);
    expect(state.writes).toContainEqual(expect.objectContaining({ table: c.table }));
    expect(state.userClientWrites).toBe(0);
    expect(state.rpcCalls).toContainEqual({ fn: "intake_admin_check", args: { p_user: ADMIN } });
  });

  it.each(routes)("$name returns 403 for a signed-in non-admin and writes nothing", async (c) => {
    state.adminCheck = { data: false, error: null };
    const res = await send(c.handler, c.method, c.body);
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
    expect(state.userClientWrites).toBe(0);
  });

  it.each(routes)("$name returns 403 when the admin check errors", async (c) => {
    state.adminCheck = { data: null, error: { message: "boom" } };
    const res = await send(c.handler, c.method, c.body);
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it.each(routes)("$name returns 401 with no session", async (c) => {
    state.session = null;
    const res = await send(c.handler, c.method, c.body);
    expect(res.status).toBe(401);
    expect(state.writes).toEqual([]);
  });

  it.each(routes)("$name returns 503 when the service role key is missing", async (c) => {
    state.keyMissing = true;
    const res = await send(c.handler, c.method, c.body);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Service unavailable." });
    expect(state.writes).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });

  it("POST /api/intake succeeds for an admin and passes the session user as p_actor", async () => {
    const res = await sendIntake();
    expect(res.status, await res.clone().text()).toBe(200);
    expect(state.rpcCalls).toContainEqual({ fn: "intake_admin_check", args: { p_user: ADMIN } });
    const call = state.rpcCalls.find((c) => c.fn === "admin_provider_intake");
    expect(call?.args.p_actor).toBe(ADMIN);
    expect(call?.args.action).toBe("report");
  });

  it("POST /api/intake routes rentcast and inventory review through the admin wrappers with p_actor", async () => {
    await sendIntake({ action: "rentcast", query: { action: "sites", city: "", search: "", pending: "", offset: 0 } });
    await sendIntake({ action: "inventory", query: { op: "list" } });
    expect(state.rpcCalls.find((c) => c.fn === "admin_rc_review")?.args.p_actor).toBe(ADMIN);
    expect(state.rpcCalls.find((c) => c.fn === "admin_inventory_review")?.args.p_actor).toBe(ADMIN);
  });

  it("POST /api/intake ignores a client-supplied actor", async () => {
    await sendIntake({ action: "detail", id: ID, p_actor: ID, actor: ID });
    for (const c of state.rpcCalls.filter((c) => c.fn.startsWith("admin_") || c.fn === "intake_admin_check")) {
      expect(c.args.p_actor ?? c.args.p_user).toBe(ADMIN);
    }
  });

  it("POST /api/intake returns 403 for a signed-in non-admin", async () => {
    state.adminCheck = { data: false, error: null };
    const res = await sendIntake();
    expect(res.status).toBe(403);
    expect(state.rpcCalls.some((c) => c.fn.startsWith("admin_"))).toBe(false);
  });

  it("POST /api/intake returns 401 with no session", async () => {
    state.session = null;
    const res = await sendIntake();
    expect(res.status).toBe(401);
  });

  it("POST /api/intake returns 503 when the service role key is missing", async () => {
    state.keyMissing = true;
    const res = await sendIntake();
    expect(res.status).toBe(503);
  });

  it("canManage uses the admin check for the session user", async () => {
    expect(await canManage(ADMIN)).toBe(true);
    expect(state.rpcCalls).toContainEqual({ fn: "intake_admin_check", args: { p_user: ADMIN } });
    state.adminCheck = { data: false, error: null };
    expect(await canManage(ADMIN)).toBe(false);
    state.keyMissing = true;
    expect(await canManage(ADMIN)).toBe(false);
  });
  it.each(routes)("$name still returns 403 when a non-admin claims to be an admin", async (c) => {
    state.adminCheck = { data: false, error: null };
    const res = await c.handler(
      new Request("http://localhost/api/test?admin=true&canEdit=true", {
        method: c.method,
        headers: { "content-type": "application/json", "x-admin": "true" },
        body: JSON.stringify({
          ...(c.body as Record<string, unknown>),
          admin: true, canEdit: true, isAdmin: true,
        }),
      }),
      { params: Promise.resolve({ id: ID }) }
    );
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
    expect(state.userClientWrites).toBe(0);
  });

  it.each([
    { action: "inventory", query: { op: "revoke", site: "test-site" }, admin: true },
    { action: "review", id: ID, choice: "reject", canEdit: true },
    { action: "keep", id: ID, isAdmin: true },
  ])("POST /api/intake still returns 403 for a non-admin claiming admin access: $action", async (body) => {
    state.adminCheck = { data: false, error: null };
    const res = await sendIntake(body);
    expect(res.status).toBe(403);
    expect(state.rpcCalls.some((c) => c.fn.startsWith("admin_"))).toBe(false);
  });

  it("POST /api/intake still returns 403 for a non-admin multipart import", async () => {
    state.adminCheck = { data: false, error: null };
    const form = new FormData();
    form.set("provider", "test");
    form.set("permission", "true");
    form.set("admin", "true");
    form.set("file", new File(["name\nTest"], "test.csv", { type: "text/csv" }));
    const res = await intakeRoute.POST(
      new Request("http://localhost/api/intake", {
        method: "POST",
        headers: { origin: "http://localhost", host: "localhost" },
        body: form,
      })
    );
    expect(res.status).toBe(403);
    expect(state.rpcCalls.some((c) => c.fn.startsWith("admin_"))).toBe(false);
  });
});
