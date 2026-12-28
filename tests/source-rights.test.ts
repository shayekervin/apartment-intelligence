import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";

const actor = randomUUID();
const uses = ["store", "locator_view", "renter_display", "ai_match"] as const;
const migration = "supabase/migrations/20261226230000_source_rights.sql";

async function allowed(source: string | null, group: string | null, use: string | null) {
  return withAnonDb(async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      "SELECT public.can_read($1, $2, $3) AS allowed", [source, group, use]
    );
    return result.rows[0].allowed;
  });
}
async function addRight(source: string, group: string, flags = [false, false, false, false], expiry: string | null = null) {
  const pg = await getPgDatabase();
  return pg.query(`INSERT INTO public.source_rights
    (source, field_group, can_store, can_locator_view, can_renter_display, can_ai_match, expires_at, evidence_ref)
    VALUES ($1, $2, $3, $4, $5, $6, $7, 'test-only permission evidence')`, [source, group, ...flags, expiry]);
}

beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  await resetPgDatabaseForTests();
  const pg = await getPgDatabase();
  // Exercise the hosted role grants too, in an isolated database with no app data.
  // Roll back this migration only, then reapply it with Supabase-like defaults.
  await pg.exec(`
    DROP VIEW public.facts_for_locator, public.facts_for_renter, public.facts_for_ai_match, public.aliases_for_locator;
    DROP FUNCTION public.can_read(TEXT, TEXT, TEXT);
    DROP TABLE public.source_rights, public.source_rights_audit;
    DROP FUNCTION private.audit_source_rights();
    CREATE ROLE service_role BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  `);
  await pg.exec(readFileSync(migration, "utf8"));
  expect((await pg.query("SELECT * FROM public.source_rights")).rows).toEqual([]);

  for (const source of ["direct", "rentcast", "hud"]) {
    const property = randomUUID();
    const run = randomUUID();
    const observation = randomUUID();
    await pg.query(`INSERT INTO public.properties (id, slug, property_name, address, city, postal_code)
      VALUES ($1::uuid, $1::uuid::text, $2, $3, 'Dallas', '75201')`, [property, `Rights fixture ${source}`, `${source} Test Avenue`]);
    await pg.query("INSERT INTO intake.runs (id, provider) VALUES ($1, $2)", [run, source]);
    await pg.query(`INSERT INTO intake.observations (id, run_id, provider, external_id, original, mapped, property_id, observed, state)
      VALUES ($1, $2, $3, 'rights-fixture', '{}', '{}', $4, now(), 'linked')`, [observation, run, source, property]);
    for (const [scope, field] of [
      ["identity", "property_name"], ["property", "phone"], ["pricing", "minimum_price"],
      ["locator", "send_commission_pct"], ["layout:a1", "pricing_min"], ["unit:101", "unit_rent"],
    ]) {
      await pg.query(`INSERT INTO intake.facts (property_id, scope, field, val, observation, priority, confidence, observed)
        VALUES ($1, $2, $3, '"fixture"', $4, 90, 90, now())`, [property, scope, field, observation]);
    }
  }
  // Even existing facts stay invisible until explicit source/group rights exist.
  expect((await withAnonDb((tx) => tx.query("SELECT * FROM public.facts_for_renter"))).rows).toEqual([]);
  expect((await withTenantDb(actor, (tx) => tx.query("SELECT * FROM public.facts_for_locator"))).rows).toEqual([]);
  await addRight("direct", "identity", [true, true, true, true]);
  await addRight("direct", "property", [true, true, false, false]);
  await addRight("direct", "pricing", [true, false, true, false]);
  await addRight("direct", "locator", [true, true, true, true]);
  await addRight("direct", "layout", [true, true, false, false]);
  await addRight("rentcast", "identity", [true, true, true, true], "2000-01-01T00:00:00Z");
  await addRight("hud", "property");
});
afterAll(resetPgDatabaseForTests);

describe("source permissions", () => {
  it.each(uses)("honors the %s switch independently", async (use) => {
    const source = `switch-${use}`;
    await addRight(source, "identity", uses.map((candidate) => candidate === use));
    for (const candidate of uses) {
      expect(await allowed(source, "identity", candidate)).toBe(candidate === use);
    }
  });

  it("denies missing sources, missing groups, unknown uses, and NULL inputs", async () => {
    for (const use of uses) {
      expect(await allowed("missing", "identity", use)).toBe(false);
      expect(await allowed("direct", "missing", use)).toBe(false);
      expect(await allowed("rentcast", "identity", use)).toBe(false);
    }
    expect(await allowed("direct", "identity", "unknown")).toBe(false);
    expect(await allowed(null, "identity", "locator_view")).toBe(false);
    expect(await allowed("direct", null, "locator_view")).toBe(false);
    expect(await allowed("direct", "identity", null)).toBe(false);
  });

  it("allows future expiry but denies permission at the exact expiry instant", async () => {
    await addRight("expiry", "identity", [true, true, true, true], "2099-01-01T00:00:00Z");
    for (const use of uses) expect(await allowed("expiry", "identity", use)).toBe(true);
    const pg = await getPgDatabase();
    await pg.exec(`UPDATE public.source_rights SET expires_at = statement_timestamp() WHERE source = 'expiry';
      DO $$ BEGIN
        IF public.can_read('expiry', 'identity', 'locator_view') THEN
          RAISE EXCEPTION 'Permission must expire at its expiry timestamp';
        END IF;
      END $$;`);
    for (const use of uses) expect(await allowed("expiry", "identity", use)).toBe(false);
  });

  it("uses the current statement time, even in a transaction started before expiry", async () => {
    const pg = await getPgDatabase();
    await pg.transaction(async (tx) => {
      await tx.query(`INSERT INTO public.source_rights (source, field_group, can_locator_view, expires_at, evidence_ref)
        VALUES ('transaction-expiry', 'identity', true, transaction_timestamp() + interval '30 milliseconds', 'fixture')`);
      await new Promise((resolve) => setTimeout(resolve, 60));
      const result = await tx.query<{ allowed: boolean }>("SELECT public.can_read('transaction-expiry', 'identity', 'locator_view') AS allowed");
      expect(result.rows[0].allowed).toBe(false);
    });
  });

  it("defaults every switch to false and requires unique, non-null, evidenced rights", async () => {
    const pg = await getPgDatabase();
    await pg.exec("INSERT INTO public.source_rights (source, field_group, evidence_ref) VALUES ('defaults', 'identity', 'fixture')");
    for (const use of uses) expect(await allowed("defaults", "identity", use)).toBe(false);
    await expect(addRight("defaults", "identity")).rejects.toThrow(/unique/i);
    await expect(pg.exec("INSERT INTO public.source_rights (source, field_group, evidence_ref) VALUES ('blank', 'identity', ' ')")).rejects.toThrow(/check constraint/i);
    await expect(pg.exec("INSERT INTO public.source_rights (source, field_group, can_store, evidence_ref) VALUES ('null-flag', 'identity', NULL, 'fixture')")).rejects.toThrow(/not-null/i);
  });
});

describe("fact views", () => {
  it("shows locators only authorized source/group facts", async () => {
    const result = await withTenantDb(actor, (tx) => tx.query("SELECT source, field_group, field FROM public.facts_for_locator ORDER BY field_group"));
    expect(result.rows).toEqual([
      { source: "direct", field_group: "identity", field: "property_name" },
      { source: "direct", field_group: "layout", field: "pricing_min" },
      { source: "direct", field_group: "locator", field: "send_commission_pct" },
      { source: "direct", field_group: "property", field: "phone" },
    ]);
  });

  it("shows renters only renter-approved facts and never private locator data", async () => {
    const result = await withAnonDb((tx) => tx.query("SELECT source, field_group, field FROM public.facts_for_renter ORDER BY field_group"));
    expect(result.rows).toEqual([
      { source: "direct", field_group: "identity", field: "property_name" },
      { source: "direct", field_group: "pricing", field: "minimum_price" },
    ]);
  });

  it("immediately hides permissions revoked or expired after being granted", async () => {
    const pg = await getPgDatabase();
    await pg.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [actor]);
      expect((await tx.query("SELECT * FROM public.facts_for_locator WHERE source = 'direct' AND field_group = 'identity'")).rows).toHaveLength(1);
      await tx.exec("UPDATE public.source_rights SET expires_at = statement_timestamp() WHERE source = 'direct' AND field_group = 'identity'");
      for (const view of ["facts_for_locator", "facts_for_renter"]) {
        expect((await tx.query(`SELECT * FROM public.${view} WHERE source = 'direct' AND field_group = 'identity'`)).rows).toEqual([]);
      }
      await tx.exec("UPDATE public.source_rights SET expires_at = NULL, can_locator_view = false, can_renter_display = false WHERE source = 'direct' AND field_group = 'identity'");
      for (const view of ["facts_for_locator", "facts_for_renter"]) {
        expect((await tx.query(`SELECT * FROM public.${view} WHERE source = 'direct' AND field_group = 'identity'`)).rows).toEqual([]);
      }
      await tx.exec("UPDATE public.source_rights SET can_locator_view = true, can_renter_display = true WHERE source = 'direct' AND field_group = 'identity'");
    });
  });

  it("keeps held and mismatched source records private even with a valid field grant", async () => {
    const pg = await getPgDatabase();
    const property = randomUUID();
    const other = randomUUID();
    const run = randomUUID();
    const held = randomUUID();
    const linked = randomUUID();
    for (const id of [property, other]) {
      await pg.query("INSERT INTO public.properties(id,slug,property_name,address,city,postal_code) VALUES ($1::uuid,$1::text,$1::text,$1::text,'Dallas','75201')", [id]);
    }
    await pg.query("INSERT INTO intake.runs(id,provider) VALUES($1,'direct')", [run]);
    await pg.query(`INSERT INTO intake.observations(id,run_id,provider,external_id,original,mapped,property_id,observed,state)
      VALUES($1,$3,'direct','held','{}','{}',$4,now(),'held'),($2,$3,'direct','linked','{}','{}',$4,now(),'linked')`, [held, linked, run, property]);
    await pg.query(`INSERT INTO intake.facts(property_id,scope,field,val,observation,priority,confidence,observed)
      VALUES($1,'identity','held_test','"hidden"',$3,90,90,now()),($2,'identity','mismatched_test','"hidden"',$4,90,90,now())`, [property, other, held, linked]);
    expect((await withTenantDb(actor, tx => tx.query("SELECT * FROM facts_for_locator WHERE field IN ('held_test','mismatched_test')"))).rows).toEqual([]);
    expect((await withAnonDb(tx => tx.query("SELECT * FROM facts_for_renter WHERE field IN ('held_test','mismatched_test')"))).rows).toEqual([]);
    // Make sure the raw rows did not disappear; only the access path is restricted.
    expect((await pg.query("SELECT * FROM intake.facts WHERE field IN ('held_test','mismatched_test')")).rows).toHaveLength(2);
  });

  it("requires an active provider grant and a valid locator identity", async () => {
    const pg = await getPgDatabase();
    await pg.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [actor]);
      expect((await tx.query("SELECT * FROM facts_for_locator WHERE source='direct'")).rows.length).toBeGreaterThan(0);
      await tx.exec("UPDATE intake.providers SET display_ok=false WHERE code='direct'");
      expect((await tx.query("SELECT * FROM facts_for_locator WHERE source='direct'")).rows).toEqual([]);
      expect((await tx.query("SELECT * FROM facts_for_renter WHERE source='direct'")).rows).toEqual([]);
      await tx.exec("UPDATE intake.providers SET display_ok=true WHERE code='direct'");
      await tx.exec("select set_config('request.jwt.claim.sub', '', true)");
      expect((await tx.query("SELECT * FROM facts_for_locator")).rows).toEqual([]);
    });
  });

  it("keeps AI-use rights separate from locator and renter visibility", async () => {
    const pg = await getPgDatabase();
    const query = () => pg.transaction(async tx => {
      await tx.exec("SET LOCAL ROLE service_role");
      return tx.query("SELECT source,field_group FROM facts_for_ai_match ORDER BY field_group");
    });
    expect((await query()).rows).toEqual([{ source: "direct", field_group: "identity" }]);
    await pg.exec("UPDATE source_rights SET can_ai_match=true WHERE source='direct' AND field_group='pricing'");
    expect((await query()).rows).toEqual([{ source: "direct", field_group: "identity" }, { source: "direct", field_group: "pricing" }]);
    expect((await withTenantDb(actor, tx => tx.query("SELECT * FROM facts_for_locator WHERE field_group='pricing'"))).rows).toEqual([]);
    await pg.exec("UPDATE source_rights SET can_ai_match=false WHERE source='direct' AND field_group='pricing'");
  });

  it("keeps raw facts, permission writes, and locator views away from renters", async () => {
    await expect(withAnonDb((tx) => tx.query("SELECT * FROM public.facts_for_locator"))).rejects.toThrow(/permission denied/i);
    for (const execute of [withAnonDb, <T>(fn: Parameters<typeof withAnonDb<T>>[0]) => withTenantDb(actor, fn)]) {
      for (const sql of [
        "SELECT * FROM intake.facts",
        "SELECT * FROM intake.observations",
        "SELECT * FROM intake.units",
        "SELECT * FROM intake.identities",
        "SELECT * FROM intake.providers",
        "SELECT * FROM intake.directory_leasing_authorizations",
        "SELECT * FROM public.fact_observation",
        "SELECT * FROM public.facts_for_ai_match",
        "SELECT * FROM public.source_rights",
        "SELECT * FROM public.source_rights_audit",
        "INSERT INTO public.source_rights (source, field_group, evidence_ref) VALUES ('unauthorized', 'identity', 'fixture')",
        "UPDATE public.source_rights SET can_renter_display = true",
        "DELETE FROM public.source_rights",
        "DELETE FROM public.source_rights_audit",
      ]) await expect(execute((tx) => tx.query(sql))).rejects.toThrow(/permission denied/i);
    }
  });
});

describe("permission change history", () => {
  it("records insert/update/delete snapshots, user identity, acting role, and time", async () => {
    const pg = await getPgDatabase();
    const started = Date.now();
    await pg.transaction(async (tx) => {
      await tx.exec("SET LOCAL ROLE service_role");
      await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [actor]);
      await tx.exec(`INSERT INTO public.source_rights (source, field_group, can_locator_view, evidence_ref)
        VALUES ('audited', 'identity', true, 'original evidence');
        UPDATE public.source_rights SET can_locator_view = false, evidence_ref = 'withdrawn' WHERE source = 'audited';
        DELETE FROM public.source_rights WHERE source = 'audited';`);
    });
    const history = await pg.query<{
      operation: string; changed_by: string; changed_by_role: string; session_user_name: string;
      changed_at: Date | string; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null;
    }>("SELECT * FROM public.source_rights_audit WHERE source = 'audited' ORDER BY id");
    expect(history.rows.map((row) => row.operation)).toEqual(["INSERT", "UPDATE", "DELETE"]);
    for (const row of history.rows) {
      expect(row.changed_by).toBe(actor);
      expect(row.changed_by_role).toBe("service_role");
      expect(row.session_user_name).toBeTruthy();
      expect(new Date(row.changed_at).getTime()).toBeGreaterThanOrEqual(started);
    }
    expect(history.rows[0].old_row).toBeNull();
    expect(history.rows[0].new_row).toMatchObject({ can_locator_view: true, evidence_ref: "original evidence" });
    expect(history.rows[1].old_row).toEqual(history.rows[0].new_row);
    expect(history.rows[1].new_row).toMatchObject({ can_locator_view: false, evidence_ref: "withdrawn" });
    expect(history.rows[2].old_row).toEqual(history.rows[1].new_row);
    expect(history.rows[2].new_row).toBeNull();
  });

  it("attributes direct database edits and rolls history back with failed transactions", async () => {
    const pg = await getPgDatabase();
    await addRight("operator", "identity");
    const result = await pg.query<{ changed_by: string | null; changed_by_role: string; session_user_name: string }>(
      "SELECT * FROM public.source_rights_audit WHERE source = 'operator'"
    );
    expect(result.rows[0].changed_by).toBeNull();
    expect(result.rows[0].changed_by_role).toBe(result.rows[0].session_user_name);
    await expect(pg.transaction(async (tx) => {
      await tx.exec("UPDATE public.source_rights SET can_store = true WHERE source = 'operator'");
      throw new Error("rollback fixture");
    })).rejects.toThrow("rollback fixture");
    expect((await pg.query("SELECT * FROM public.source_rights_audit WHERE source = 'operator'")).rows).toHaveLength(1);
  });

  it("prevents service-role callers from rewriting or truncating history", async () => {
    const pg = await getPgDatabase();
    for (const sql of [
      "UPDATE public.source_rights_audit SET changed_by = NULL",
      "DELETE FROM public.source_rights_audit",
      "TRUNCATE public.source_rights_audit",
      "TRUNCATE public.source_rights",
    ]) {
      await expect(pg.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE service_role");
        await tx.exec(sql);
      })).rejects.toThrow(/permission denied/i);
    }
  });
});
