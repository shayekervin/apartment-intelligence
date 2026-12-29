import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const session = vi.hoisted(() => ({ authUserId: null as string | null }));

vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () =>
    session.authUserId ? { authUserId: session.authUserId, profile: { id: session.authUserId } } : null,
  requireAgentSession: async () => {
    if (!session.authUserId) throw new Error("NEXT_REDIRECT");
    return { authUserId: session.authUserId, profile: { id: session.authUserId } };
  },
}));

import { getPgDatabase, resetPgDatabaseForTests, withTenantDb } from "@/lib/db";
import * as properties from "@/app/api/properties/route";
import * as property from "@/app/api/properties/[id]/route";
import * as floorPlans from "@/app/api/properties/[id]/floor-plans/route";
import * as locatorNotes from "@/app/api/properties/[id]/locator-notes/route";
import * as verify from "@/app/api/properties/[id]/verify/route";
import * as intakeRoute from "@/app/api/intake/route";
import { canManage } from "@/lib/intake/server";
import { requireIntakeAdmin } from "@/lib/auth/intake-admin";

type Handler = (request: any, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const admin = randomUUID();
const locator = randomUUID();
let propertyId = "";

async function user(name: string) {
  const uid = randomUUID();
  const pg = await getPgDatabase();
  await pg.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES ($1,$2,'fixture')", [uid, `${name}@local.invalid`]);
  await pg.query(
    "INSERT INTO public.profiles(id,auth_user_id,full_name,email,agent_slug) VALUES ($1,$2,$3,$4,$5)",
    [randomUUID(), uid, name, `${name}@local.invalid`, name]
  );
  return uid;
}

function send(handler: Handler, method: string, body: unknown, id = propertyId) {
  return handler(
    new Request("http://localhost/api/test", {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

function sendIntake(body: unknown) {
  return intakeRoute.POST(
    new Request("http://localhost/api/intake", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
      body: JSON.stringify(body),
    })
  );
}

const report = { action: "report", group: "city", area: "", issue: "", provider: "", offset: 0, search: "" };

async function count(table: string) {
  const pg = await getPgDatabase();
  return (await pg.query<{ n: number }>(`SELECT count(*)::int n FROM public.${table}`)).rows[0].n;
}

beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pg = await getPgDatabase();
  // create users with known ids
  for (const [uid, name] of [[admin, "catalog-admin"], [locator, "catalog-locator"]] as const) {
    await pg.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES ($1,$2,'fixture')", [uid, `${name}@local.invalid`]);
    await pg.query(
      "INSERT INTO public.profiles(id,auth_user_id,full_name,email,agent_slug) VALUES ($1,$2,$3,$4,$5)",
      [randomUUID(), uid, name, `${name}@local.invalid`, name]
    );
  }
  await pg.query("INSERT INTO intake.admins(user_id) VALUES ($1)", [admin]);
  await pg.exec(`insert into public.source_rights(source,field_group,can_store,can_locator_view,can_renter_display,can_ai_match,evidence_ref)
    select 'direct',g,true,true,g not in ('locator','unit'),g not in ('locator','unit'),'synthetic test permission'
    from unnest(array['raw_record','identity','property','locator','layout','unit','pricing']) g`);
});
afterAll(resetPgDatabaseForTests);
beforeEach(() => {
  session.authUserId = admin;
});

describe("catalog admin boundary (local PGlite, real route handlers)", () => {
  it("admin can create a shared property through POST /api/properties", async () => {
    const res = await send(properties.POST as Handler, "POST", {
      property_name: "Admin Created Court", address: "10 Admin St", city: "Dallas", postal_code: "75201",
    });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    propertyId = body.property.id;
    expect(propertyId).toBeTruthy();
  });

  it("admin can update, add a floor plan, save locator notes and record verification", async () => {
    let res = await send(property.PATCH as Handler, "PATCH", { description: "Updated by admin" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).property.description).toBe("Updated by admin");

    res = await send(floorPlans.POST as Handler, "POST", { floor_plan_name: "A1", bedrooms: 1, bathrooms: 1 });
    expect(res.status, await res.clone().text()).toBe(201);

    res = await send(locatorNotes.PUT as Handler, "PUT", { management_company: "Admin Mgmt" });
    expect(res.status, await res.clone().text()).toBe(200);

    res = await send(verify.POST as Handler, "POST", {
      minimum_price: 1200, verification_status: "VERIFIED", source_name: "Leasing office", source_type: "LEASING_OFFICE",
    });
    expect(res.status, await res.clone().text()).toBe(201);

    const pg = await getPgDatabase();
    expect((await pg.query("SELECT description FROM public.properties WHERE id=$1", [propertyId])).rows[0]).toEqual({ description: "Updated by admin" });
    expect((await pg.query<{ n: number }>("SELECT count(*)::int n FROM public.floor_plans WHERE property_id=$1", [propertyId])).rows[0].n).toBe(1);
    expect((await pg.query("SELECT management_company FROM public.property_locator_notes WHERE property_id=$1", [propertyId])).rows[0]).toEqual({ management_company: "Admin Mgmt" });
  });

  it("admin can use POST /api/intake report, rentcast and inventory review", async () => {
    for (const body of [report, { action: "rentcast", query: { action: "sites", city: "", search: "", pending: "", offset: 0 } }, { action: "inventory", query: { op: "list" } }]) {
      const res = await sendIntake(body);
      expect(res.status, await res.clone().text()).toBe(200);
    }
  });

  it("admin passes the guard used by /dashboard/coverage and canManage is true locally", async () => {
    expect(await canManage(admin)).toBe(true);
    const guard = await requireIntakeAdmin();
    expect(guard).toEqual({ ok: true, authUserId: admin, db: "local-admin" });
  });

  it("signed-in non-admin gets 403 on all five routes and /api/intake, and nothing is written", async () => {
    session.authUserId = locator;
    const before = await Promise.all(["properties", "floor_plans", "property_sources", "property_pricing", "property_locator_notes"].map(count));
    const results = [
      await send(properties.POST as Handler, "POST", { property_name: "Blocked", address: "1 No St", city: "Dallas", postal_code: "75201" }),
      await send(property.PATCH as Handler, "PATCH", { description: "Blocked" }),
      await send(floorPlans.POST as Handler, "POST", { floor_plan_name: "B2", bedrooms: 2, bathrooms: 2 }),
      await send(locatorNotes.PUT as Handler, "PUT", { management_company: "Blocked" }),
      await send(verify.POST as Handler, "POST", { minimum_price: 900, verification_status: "VERIFIED", source_name: "X", source_type: "LEASING_OFFICE" }),
      await sendIntake(report),
    ];
    expect(results.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
    const after = await Promise.all(["properties", "floor_plans", "property_sources", "property_pricing", "property_locator_notes"].map(count));
    expect(after).toEqual(before);
    expect(await canManage(locator)).toBe(false);
    expect(await requireIntakeAdmin()).toEqual({ ok: false, status: 403 });
  });

  it("no session gets 401 on all five routes and /api/intake", async () => {
    session.authUserId = null;
    const results = [
      await send(properties.POST as Handler, "POST", { property_name: "Anon", address: "1 No St", city: "Dallas", postal_code: "75201" }),
      await send(property.PATCH as Handler, "PATCH", { description: "Anon" }),
      await send(floorPlans.POST as Handler, "POST", { floor_plan_name: "C3", bedrooms: 2, bathrooms: 2 }),
      await send(locatorNotes.PUT as Handler, "PUT", { management_company: "Anon" }),
      await send(verify.POST as Handler, "POST", { minimum_price: 900, verification_status: "VERIFIED", source_name: "X", source_type: "LEASING_OFFICE" }),
      await sendIntake(report),
    ];
    expect(results.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
  });

  it("direct service calls without the admin boundary still run as authenticated and are denied", async () => {
    const { createSharedProperty } = await import("@/lib/services/properties");
    await expect(createSharedProperty(admin, {
      property_name: "Direct", address: "2 Direct St", city: "Dallas", postal_code: "75201",
    })).rejects.toThrow(/permission denied|row-level security/i);
    await expect(withTenantDb(admin, (tx) => tx.query("select public.provider_intake('access','{}')")))
      .rejects.toMatchObject({ code: "42501" });
  });
});
