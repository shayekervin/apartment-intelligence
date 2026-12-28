import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const actor = randomUUID();
const property = randomUUID();
const raw = ["intake.units", "intake.observations", "intake.identities", "intake.providers", "intake.directory_leasing_authorizations"];
const reviewer = ["public.name_alias", "public.merge_proposal", "public.fact_observation", "public.source_rights", "public.source_rights_audit"];
async function as(role: "authenticated" | "anon" | "service_role", sql: string, params: unknown[] = []) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [role === "anon" ? "" : actor]);
    return tx.query(sql, params);
  });
}
beforeAll(async () => {
  db = await PGlite.create();
  const dir = "supabase/migrations";
  for (const name of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    if (name === "20261226230000_source_rights.sql") {
      // Simulate broad hosted default privileges and preexisting raw grants.
      // The migration itself must close them, not merely rely on PGlite defaults.
      await db.exec(`CREATE ROLE service_role BYPASSRLS;
        GRANT USAGE ON SCHEMA public TO service_role;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
        GRANT ALL ON ${raw.join(",")} TO anon, authenticated;`);
    }
    await db.transaction(tx => tx.exec(fs.readFileSync(path.join(dir, name), "utf8")));
  }
  await db.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES($1,'boundary@fixture.invalid','x')", [actor]);
  await db.query("INSERT INTO intake.admins(user_id) VALUES($1)", [actor]);
  await db.query("INSERT INTO public.properties(id,slug,property_name,address,city,postal_code) VALUES($1,'boundary-fixture','Boundary Fixture','10 Fixture St','Dallas','75201')", [property]);
});
afterAll(async () => { await db?.close(); });

it("denies raw and reviewer data to both app roles even with hosted default privileges and reviewer membership", async () => {
  for (const role of ["anon", "authenticated"] as const) {
    for (const table of [...raw, ...reviewer]) {
      await expect(as(role, `SELECT * FROM ${table}`)).rejects.toMatchObject({ code: "42501" });
      for (const command of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"]) {
        expect((await db.query("SELECT has_table_privilege($1,$2,$3) allowed", [role, table, command])).rows).toEqual([{ allowed: false }]);
      }
    }
    await expect(as(role, "SELECT * FROM public.propose_property_matches(gen_random_uuid())")).rejects.toMatchObject({ code: "42501" });
    await expect(as(role, "SELECT * FROM public.facts_for_ai_match")).rejects.toMatchObject({ code: "42501" });
  }
  // Published general reference records remain readable to logged-in locators.
  expect((await as("authenticated", "SELECT property_name FROM public.properties WHERE id=$1", [property])).rows).toEqual([{ property_name: "Boundary Fixture" }]);
});

it("preserves restricted system access while keeping the raw ledger immutable", async () => {
  await as("service_role", "INSERT INTO public.name_alias(community_id,alias,source) VALUES($1,'Synthetic Alias','direct')", [property]);
  await as("service_role", "UPDATE public.name_alias SET confirmed=true WHERE community_id=$1", [property]);
  await expect(as("service_role", "DELETE FROM public.name_alias WHERE community_id=$1", [property])).rejects.toMatchObject({ code: "42501" });
  const obs = randomUUID();
  await as("service_role", "INSERT INTO public.fact_observation(id,community_id,field_group,payload,source,confidence,status) VALUES($1,$2,'pricing','{}','direct',80,'proposed')", [obs, property]);
  await as("service_role", "UPDATE public.fact_observation SET status='confirmed' WHERE id=$1", [obs]);
  await expect(as("service_role", "UPDATE public.fact_observation SET payload='{}' WHERE id=$1", [obs])).rejects.toMatchObject({ code: "42501" });
  expect((await as("service_role", "SELECT id,status FROM public.fact_observation WHERE id=$1", [obs])).rows).toEqual([{ id: obs, status: "confirmed" }]);
  await expect(as("authenticated", "UPDATE public.fact_observation SET status='held' WHERE id=$1", [obs])).rejects.toMatchObject({ code: "42501" });
  expect((await as("authenticated", "SELECT * FROM public.aliases_for_locator WHERE community_id=$1", [property])).rows).toEqual([]);
  await as("service_role", "INSERT INTO public.source_rights(source,field_group,can_locator_view,evidence_ref) VALUES('direct','identity',true,'fixture evidence')");
  expect((await as("authenticated", "SELECT * FROM public.aliases_for_locator WHERE community_id=$1", [property])).rows).toEqual([{ community_id: property, alias: "Synthetic Alias" }]);
});
