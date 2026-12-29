import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

let db: PGlite;
const admin = randomUUID();
const locator = randomUUID();

const wrappers = [
  "public.intake_admin_check(uuid)",
  "public.admin_provider_intake(uuid,text,jsonb)",
  "public.admin_rc_review(uuid,jsonb)",
  "public.admin_inventory_review(uuid,jsonb)",
];

async function asRole<T>(role: string, sql: string, params: unknown[] = []) {
  await db.exec(`SET ROLE ${role}`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("RESET ROLE");
  }
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
    END IF;
  END $$;`);
  for (const file of fs.readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    await db.transaction((tx) => tx.exec(fs.readFileSync(path.join("supabase/migrations", file), "utf8")));
  }
  for (const [uid, name] of [[admin, "mig-admin"], [locator, "mig-locator"]] as const) {
    await db.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES ($1,$2,'fixture')", [uid, `${name}@mig.invalid`]);
  }
  await db.query("INSERT INTO intake.admins(user_id) VALUES ($1)", [admin]);
});
afterAll(() => db.close());

describe("catalog admin boundary migration", () => {
  it("creates SECURITY DEFINER wrappers with an empty search_path", async () => {
    for (const fn of wrappers) {
      const [row] = (await db.query<{ prosecdef: boolean; proconfig: string[] }>(
        "SELECT prosecdef, proconfig FROM pg_proc WHERE oid = $1::regprocedure", [fn]
      )).rows;
      expect(row.prosecdef).toBe(true);
      expect(row.proconfig).toContain('search_path=""');
    }
  });

  it("grants EXECUTE to service_role only", async () => {
    for (const fn of wrappers) {
      const [row] = (await db.query<{ sr: boolean; au: boolean; an: boolean }>(
        `SELECT has_function_privilege('service_role',$1,'EXECUTE') sr,
                has_function_privilege('authenticated',$1,'EXECUTE') au,
                has_function_privilege('anon',$1,'EXECUTE') an`, [fn]
      )).rows;
      expect(row).toEqual({ sr: true, au: false, an: false });
    }
    await expect(asRole("authenticated", "SELECT public.intake_admin_check($1)", [admin]))
      .rejects.toMatchObject({ code: "42501" });
  });

  it("checks intake.admins by auth user id", async () => {
    expect(await asRole("service_role", "SELECT public.intake_admin_check($1) r", [admin])).toEqual([{ r: true }]);
    expect(await asRole("service_role", "SELECT public.intake_admin_check($1) r", [locator])).toEqual([{ r: false }]);
    expect(await asRole("service_role", "SELECT public.intake_admin_check(NULL) r")).toEqual([{ r: false }]);
  });

  it("runs intake, rentcast and inventory review as the admin actor", async () => {
    expect(await asRole("service_role", "SELECT public.admin_provider_intake($1,'access','{}') r", [admin])).toEqual([{ r: true }]);
    expect(await asRole("service_role", "SELECT public.admin_provider_intake($1,'report','{\"group\":\"city\"}') IS NOT NULL r", [admin])).toEqual([{ r: true }]);
    expect(await asRole("service_role", `SELECT public.admin_rc_review($1,'{"action":"sites","city":"","search":"","pending":"","offset":0}') IS NOT NULL r`, [admin])).toEqual([{ r: true }]);
    expect(await asRole("service_role", `SELECT public.admin_inventory_review($1,'{"op":"list"}') IS NOT NULL r`, [admin])).toEqual([{ r: true }]);
  });

  it("rejects a non-admin actor and a null actor", async () => {
    for (const sql of [
      "SELECT public.admin_provider_intake($1,'report','{\"group\":\"city\"}')",
      "SELECT public.admin_rc_review($1,'{\"action\":\"sites\"}')",
      "SELECT public.admin_inventory_review($1,'{\"op\":\"list\"}')",
    ]) {
      await expect(asRole("service_role", sql, [locator])).rejects.toMatchObject({ code: "42501" });
      await expect(asRole("service_role", sql.replace("$1", "NULL"))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("records the admin actor as reviewer when resolving a conflict", async () => {
    const property = randomUUID();
    const conflict = randomUUID();
    const run = randomUUID();
    const observation = randomUUID();
    await db.query(
      "INSERT INTO public.properties(id,property_name,slug,address,city,postal_code) VALUES ($1,'Review Court',$2,'3 Review St','Dallas','75201')",
      [property, `review-court-${property.slice(0, 8)}`]
    );
    await db.query("INSERT INTO intake.runs(id,provider) VALUES ($1,'direct')", [run]);
    await db.query(
      `INSERT INTO intake.observations(id,run_id,provider,external_id,original,mapped,observed,state)
       VALUES ($1,$2,'direct','review-obs','{}','{}','2026-01-01','held')`,
      [observation, run]
    );
    await db.query(
      `INSERT INTO intake.conflicts(id,property_id,scope,field,observation)
       VALUES ($1,$2,'property','phone',$3)`,
      [conflict, property, observation]
    );
    await asRole("service_role", "SELECT public.admin_provider_intake($1,'keep',$2::jsonb)", [admin, JSON.stringify({ id: conflict })]);
    expect((await db.query("SELECT reviewer FROM intake.conflicts WHERE id=$1", [conflict])).rows).toEqual([{ reviewer: admin }]);
  });

  it("leaves the shared catalog revocations in place for authenticated", async () => {
    for (const table of ["properties", "floor_plans", "property_sources", "property_pricing", "property_locator_notes"]) {
      for (const command of ["INSERT", "UPDATE", "DELETE"]) {
        const [row] = (await db.query<{ allowed: boolean }>(
          "SELECT has_table_privilege('authenticated',$1,$2) allowed", [`public.${table}`, command]
        )).rows;
        expect(row.allowed).toBe(false);
      }
    }
    for (const fn of ["public.provider_intake(text,jsonb)", "public.rc_review(jsonb)", "public.inventory_review(jsonb)"]) {
      const [row] = (await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege('authenticated',$1,'EXECUTE') allowed", [fn]
      )).rows;
      expect(row.allowed).toBe(false);
    }
  });
});
