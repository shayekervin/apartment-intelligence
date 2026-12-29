import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspect } from "node:util";

const holder = vi.hoisted(() => ({ mock: null as any }));
vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => true,
  createSupabaseServerClient: async () => holder.mock.client,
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
      db: holder.mock.client,
    }),
  };
});
vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () => ({
    authUserId: "11111111-1111-4111-8111-111111111111",
    profile: { id: "11111111-1111-4111-8111-111111111111" },
  }),
}));
vi.mock("@/lib/services/ai-locator", async () => {
  const { extractedPreferencesSchema } = await import("@/lib/validations/schemas");
  return {
    executeAndPersistAgentSearch: async () => ({
      criteria: extractedPreferencesSchema.parse({ budget_min: 1000 }),
    }),
    extractRenterPreferences: vi.fn(),
    generateFollowUpQuestions: vi.fn(),
  };
});

import * as properties from "@/app/api/properties/route";
import * as property from "@/app/api/properties/[id]/route";
import * as verify from "@/app/api/properties/[id]/verify/route";
import * as locatorNotes from "@/app/api/properties/[id]/locator-notes/route";
import * as floorPlans from "@/app/api/properties/[id]/floor-plans/route";
import * as commissions from "@/app/api/commissions/route";
import * as clients from "@/app/api/clients/route";
import * as client from "@/app/api/clients/[id]/route";
import * as preferences from "@/app/api/clients/[id]/preferences/route";
import * as aiSearch from "@/app/api/ai/search/route";
import * as interactions from "@/app/api/interactions/route";
import * as leads from "@/app/api/leads/route";
import * as tasks from "@/app/api/tasks/route";
import * as tours from "@/app/api/tours/route";
import {
  createSupabaseWriteMock,
  ID,
  MARKER,
  injectedError,
  type WriteOperation,
} from "./helpers/supabase-write-mock";

const mock = createSupabaseWriteMock();
holder.mock = mock;

type Handler = (request: any, context: { params: Promise<{ id: string }> }) => Promise<Response>;

interface RouteCase {
  name: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  handler: Handler;
  body?: unknown;
  table: string;
  operation: WriteOperation;
}

const routes: RouteCase[] = [
  { name: "POST properties", method: "POST", handler: properties.POST, table: "property_sources", operation: "insert",
    body: { property_name: "Test Property", address: "1 Test St", city: "Dallas", postal_code: "75201" } },
  { name: "PATCH property", method: "PATCH", handler: property.PATCH, table: "properties", operation: "update",
    body: { description: "Updated" } },
  { name: "POST property verification", method: "POST", handler: verify.POST, table: "property_pricing", operation: "insert",
    body: { minimum_price: 1200 } },
  { name: "PUT locator notes", method: "PUT", handler: locatorNotes.PUT, table: "property_locator_notes", operation: "upsert",
    body: { management_company: "Test" } },
  { name: "POST floor plan", method: "POST", handler: floorPlans.POST, table: "floor_plans", operation: "insert",
    body: { floor_plan_name: "A1", bedrooms: 1, bathrooms: 1 } },
  { name: "POST commission", method: "POST", handler: commissions.POST, table: "clients", operation: "update",
    body: { client_id: ID, monthly_rent: 1500, commission_pct: 50 } },
  { name: "PATCH commission", method: "PATCH", handler: commissions.PATCH, table: "commissions", operation: "update",
    body: { id: ID, notes: "Updated" } },
  { name: "POST client", method: "POST", handler: clients.POST, table: "leads", operation: "insert",
    body: { full_name: "Test Client" } },
  { name: "PATCH client", method: "PATCH", handler: client.PATCH, table: "clients", operation: "update",
    body: { full_name: "Updated Client" } },
  { name: "DELETE client", method: "DELETE", handler: client.DELETE, table: "clients", operation: "delete" },
  { name: "PUT preferences", method: "PUT", handler: preferences.PUT, table: "clients", operation: "update",
    body: { budget_min: 1000 } },
  { name: "POST AI search", method: "POST", handler: aiSearch.POST, table: "renter_preferences", operation: "upsert",
    body: { clientId: ID, syncClientPreferences: true } },
  { name: "POST interaction", method: "POST", handler: interactions.POST, table: "interactions", operation: "insert",
    body: { client_id: ID, interaction_type: "NOTE", content: "Test note" } },
  { name: "PATCH lead", method: "PATCH", handler: leads.PATCH, table: "leads", operation: "update",
    body: { id: ID, status: "CONTACTED" } },
  { name: "POST task", method: "POST", handler: tasks.POST, table: "tasks", operation: "insert",
    body: { client_id: ID, title: "Test task" } },
  { name: "PATCH task", method: "PATCH", handler: tasks.PATCH, table: "tasks", operation: "update",
    body: { id: ID, status: "COMPLETED" } },
  { name: "POST tour", method: "POST", handler: tours.POST, table: "interactions", operation: "insert",
    body: { client_id: ID, property_id: ID, scheduled_at: "2027-12-01T15:00:00Z" } },
  { name: "PATCH tour", method: "PATCH", handler: tours.PATCH, table: "tours", operation: "update",
    body: { id: ID, notes: "Updated" } },
];

async function send(c: RouteCase): Promise<Response> {
  const request = new Request("http://localhost/api/test", {
    method: c.method,
    ...(c.body === undefined ? {} : {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(c.body),
    }),
  });
  return c.handler(request, { params: Promise.resolve({ id: ID }) });
}

let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mock.reset();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function expectGeneric500(c: RouteCase) {
  const response = await send(c);
  const text = await response.clone().text();
  expect(mock.calls).toContainEqual(expect.objectContaining({ table: c.table, operation: c.operation }));
  expect(response.status, text).toBe(500);
  expect(await response.json()).toEqual({ error: "Unable to save changes. Please try again." });
  expect(text).not.toContain(MARKER);
  expect(text).not.toContain("Supabase");
}

describe("API routes mapping Supabase write errors", () => {
  it.each(routes)("$name returns a generic 500", async (c) => {
    const cause = injectedError();
    mock.override(c.table, c.operation, { data: null, error: cause });

    await expectGeneric500(c);

    expect(log).toHaveBeenCalled();
    const args = log.mock.calls.flatMap((call: unknown[]) => call);
    const logged = args.find((arg: unknown) => arg instanceof Error && arg.name === "SupabaseWriteError") as Error | undefined;
    expect(logged).toBeDefined();
    expect(logged!.cause).toBe(cause);
    expect(inspect(log.mock.calls, { depth: 5 })).toContain(MARKER);
  });

  it.each(routes.filter((c) =>
    ["PATCH property", "POST commission", "PUT preferences"].includes(c.name)
  ))("$name returns a generic 500 when the update matches zero rows", async (c) => {
    mock.override(c.table, c.operation, { data: [], error: null });

    await expectGeneric500(c);

    const logged = log.mock.calls
      .flatMap((call: unknown[]) => call)
      .find((arg: unknown) => arg instanceof Error && arg.name === "SupabaseWriteError") as any;
    expect(logged).toBeDefined();
    expect(logged.zeroRows).toBe(true);
  });
});
