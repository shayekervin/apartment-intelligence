import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const shared = [
  "public.properties", "public.floor_plans", "public.property_sources",
  "public.property_pricing", "public.property_locator_notes", "intake.units",
  "intake.observations", "intake.identities", "intake.providers",
  "intake.directory_leasing_authorizations",
] as const;
const rawShared = new Set<string>(shared.filter(t => t.startsWith("intake.")));
const privateTables = [
  "clients", "renter_preferences", "searches", "matches", "comparisons",
  "comparison_properties", "interactions", "tasks", "tours", "leads", "commissions",
] as const;
type PrivateTable = typeof privateTables[number];
type Row = Record<string, unknown>;
type User = { uid: string; agent: string };
let db: PGlite;
let a: User, b: User;
let property: string;
const fixtures = new Map<string, Row>();
const migration = "20261227000000_shared_private_rls.sql";
const rollback = path.join("supabase/rollbacks", migration);

async function asUser<T>(user: User, sql: string, params: unknown[] = []) {
  return db.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE authenticated");
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user.uid]);
    return tx.query<T>(sql, params);
  });
}
function insertSql(table: string, row: Row) {
  const keys = Object.keys(row);
  return `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`;
}
async function insert(table: string, row: Row) {
  await db.query(insertSql(table, row), Object.values(row));
  return row;
}
async function client(user: User) {
  return (await insert("public.clients", { id: randomUUID(), agent_id: user.agent, full_name: "Private renter" })).id;
}
async function privateData(table: PrivateTable, user: User): Promise<Row> {
  const row: Row = { id: randomUUID(), agent_id: user.agent };
  if (table === "clients") return { ...row, full_name: "Private client" };
  if (table === "matches") {
    const search = await insert("public.searches", await privateData("searches", user));
    return { id: row.id, search_id: search.id, property_id: property, match_score: 90,
      match_explanation: "Private suggestion", verification_status: "VERIFIED" };
  }
  if (table === "comparison_properties") {
    const comparison = await insert("public.comparisons", await privateData("comparisons", user));
    return { id: row.id, comparison_id: comparison.id, property_id: property, agent_notes: "Private notes" };
  }
  row.client_id = await client(user);
  switch (table) {
    case "renter_preferences": return row;
    case "searches": return { ...row, search_name: "Private search" };
    case "comparisons": return { ...row, title: "Private comparison", share_token: randomUUID() };
    case "interactions": return { ...row, interaction_type: "NOTE", content: "Private interaction" };
    case "tasks": return { ...row, title: "Private task" };
    case "tours": return { ...row, property_id: property, scheduled_at: "2099-01-01T12:00:00Z" };
    case "leads": return row;
    case "commissions": return { ...row, invoice_number: randomUUID(), monthly_rent: 1200,
      gross_commission_amount: 1200, agent_net_amount: 960 };
  }
}

beforeAll(async () => {
  db = await PGlite.create();
  for (const file of fs.readdirSync("supabase/migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.transaction(tx => tx.exec(fs.readFileSync(path.join("supabase/migrations", file), "utf8")));
  }
  async function user(name: string): Promise<User> {
    const uid = randomUUID(), agent = randomUUID();
    await db.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES ($1,$2,'fixture')", [uid, `${name}@rls.invalid`]);
    await insert("public.profiles", { id: agent, auth_user_id: uid, full_name: name, email: `${name}@rls.invalid`, agent_slug: name });
    return { uid, agent };
  }
  a = await user("locator-a"); b = await user("locator-b");
  // Include an intake admin: elevated app membership must not grant shared writes.
  await db.query("INSERT INTO intake.admins VALUES ($1)", [b.uid]);
  property = randomUUID();
  const run = randomUUID();
  await insert("intake.runs", { id: run, provider: "direct" });
  await db.exec(`INSERT INTO intake.official_community_staging
    (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
    VALUES ('75201:1fixturest','Reference Court','1 Fixture St','Dallas','TX','75201','+12145550100',
      'https://example.invalid','Fixture','https://example.invalid','official_community_website',CURRENT_DATE,'published leasing contact; not phone-confirmed')`);
  const data: Row[] = [
    { id: property, property_name: "Reference Court", slug: "reference-court", address: "1 Fixture St", city: "Dallas", postal_code: "75201", property_status: "INACTIVE" },
    { id: randomUUID(), property_id: property, floor_plan_name: "A1", bedrooms: 1, bathrooms: 1 },
    { id: randomUUID(), property_id: property, source_name: "System", source_type: "LEASING_OFFICE" },
    { id: randomUUID(), property_id: property, minimum_price: 1200 },
    { id: randomUUID(), property_id: property, management_company: "Reference operator" },
    { id: randomUUID(), property_id: property, unit_key: "101", unit_label: "101" },
    { id: randomUUID(), run_id: run, provider: "direct", external_id: "observation", observed: "2026-01-01", original: {}, mapped: {}, state: "held", candidates: [property] },
    { provider: "direct", external_id: "alias", property_id: property },
    { code: "rls_fixture", label: "System permissions" },
    { site_key: "75201:1fixturest", authorization_reference: "Fixture authorization", verified_at: "2026-01-01", valid_until: "2099-01-01" },
  ];
  for (let i = 0; i < shared.length; i++) {
    await insert(shared[i], data[i]); fixtures.set(shared[i], data[i]);
  }
  for (const table of privateTables) {
    for (const [label, user] of [["a", a], ["b", b]] as const) {
      fixtures.set(`${table}:${label}`, await insert(`public.${table}`, await privateData(table, user)));
    }
  }
});
afterAll(async () => { await db?.close(); });

for (const table of shared) {
  describe(table, () => {
    it("lets B read published reference rows but rejects raw held evidence", async () => {
      const expected = (await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
      expect(expected.length).toBeGreaterThan(0);
      if (rawShared.has(table)) {
        await expect(asUser(b, `SELECT to_jsonb(t) AS row FROM ${table} t`)).rejects.toMatchObject({ code: "42501" });
        await expect(asUser(a, `SELECT to_jsonb(t) AS row FROM ${table} t`)).rejects.toMatchObject({ code: "42501" });
      } else {
        expect((await asUser(b, `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows).toEqual(expected);
      }
    });
    it("blocks authenticated insert, update, delete and truncate without changing data", async () => {
      const row = fixtures.get(table)!;
      const before = (await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
      await expect(asUser(b, insertSql(table, row), Object.values(row))).rejects.toMatchObject({ code: "42501" });
      const key = Object.keys(row)[0];
      // Privilege denial or zero affected rows are both valid SQL denial semantics.
      for (const sql of [`UPDATE ${table} SET ${key}=${key} RETURNING *`, `DELETE FROM ${table} RETURNING *`]) {
        try { expect((await asUser(b, sql)).rows).toEqual([]); }
        catch (error) { expect(error).toMatchObject({ code: "42501" }); }
      }
      await expect(asUser(b, `TRUNCATE ${table}`)).rejects.toMatchObject({ code: "42501" });
      expect((await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows).toEqual(before);
    });
  });
}

for (const table of privateTables) {
  describe(`private ${table}`, () => {
    it("hides A's rows from B on select, insert, update and delete", async () => {
      const row = fixtures.get(`${table}:a`)!;
      const before = (await db.query(`SELECT * FROM public.${table} WHERE id=$1`, [row.id])).rows;
      expect((await asUser(b, `SELECT * FROM public.${table} WHERE id=$1`, [row.id])).rows).toEqual([]);
      expect((await asUser(b, `UPDATE public.${table} SET id=id WHERE id=$1 RETURNING *`, [row.id])).rows).toEqual([]);
      expect((await asUser(b, `DELETE FROM public.${table} WHERE id=$1 RETURNING *`, [row.id])).rows).toEqual([]);
      const forged = { ...row, id: randomUUID() };
      await expect(asUser(b, insertSql(`public.${table}`, forged), Object.values(forged)))
        .rejects.toThrow(/row-level security|Client unavailable/i);
      await expect(asUser(b,
        insertSql(`public.${table}`, row).replace(" RETURNING *", " ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id RETURNING *"),
        Object.values(row),
      )).rejects.toThrow(/row-level security|Client unavailable/i);
      expect((await db.query(`SELECT * FROM public.${table} WHERE id=$1`, [row.id])).rows).toEqual(before);
    });
    it("allows B full CRUD on their own rows and prevents ownership transfer", async () => {
      const row = await privateData(table, b);
      expect((await asUser(b, insertSql(`public.${table}`, row), Object.values(row))).rows).toHaveLength(1);
      expect((await asUser(b, `SELECT * FROM public.${table} WHERE id=$1`, [row.id])).rows).toHaveLength(1);
      expect((await asUser(b, `UPDATE public.${table} SET id=id WHERE id=$1 RETURNING *`, [row.id])).rows).toHaveLength(1);
      const parent = table === "matches" ? "search_id" : table === "comparison_properties" ? "comparison_id" : "agent_id";
      const target = fixtures.get(`${table}:a`)![parent];
      await expect(asUser(b, `UPDATE public.${table} SET ${parent}=$1 WHERE id=$2`, [target, row.id]))
        .rejects.toThrow(/row-level security|Client unavailable/i);
      expect((await asUser(b, `DELETE FROM public.${table} WHERE id=$1 RETURNING *`, [row.id])).rows).toHaveLength(1);
    });
    if (!["clients", "matches", "comparison_properties"].includes(table)) {
      it("rejects B's owner id combined with A's client on insert and update", async () => {
        const row = await privateData(table, b);
        await asUser(b, insertSql(`public.${table}`, row), Object.values(row));
        const otherClient = await client(a);
        await expect(asUser(b, `UPDATE public.${table} SET client_id=$1 WHERE id=$2`, [otherClient, row.id]))
          .rejects.toThrow(/row-level security|Client unavailable/i);
        const forged = { ...row, id: randomUUID(), client_id: otherClient };
        await expect(asUser(b, insertSql(`public.${table}`, forged), Object.values(forged)))
          .rejects.toThrow(/row-level security|Client unavailable/i);
      });
    }
  });
}

it("enables and forces RLS for every table in both groups", async () => {
  for (const table of [...shared, ...privateTables.map(t => `public.${t}`)]) {
    expect((await db.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass", [table])).rows)
      .toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  }
});

it("does not treat a missing JWT subject as an authenticated user", async () => {
  for (const table of [...shared, ...privateTables.map(t => `public.${t}`)]) {
    if (rawShared.has(table)) {
      await expect(asUser({ uid: "", agent: "" }, `SELECT * FROM ${table}`)).rejects.toMatchObject({ code: "42501" });
    } else {
      expect((await asUser({ uid: "", agent: "" }, `SELECT * FROM ${table}`)).rows).toEqual([]);
    }
  }
});

it("denies private TRUNCATE and structural privileges that bypass row policies", async () => {
  for (const table of privateTables) {
    await expect(asUser(b, `TRUNCATE public.${table}`)).rejects.toMatchObject({ code: "42501" });
    for (const privilege of ["TRUNCATE", "REFERENCES", "TRIGGER"]) {
      expect((await db.query<{ allowed: boolean }>(
        "SELECT has_table_privilege('authenticated',$1,$2) AS allowed", [`public.${table}`, privilege],
      )).rows[0].allowed).toBe(false);
    }
  }
});

it("has no shared write policy and grants no shared write privileges to authenticated", async () => {
  for (const table of shared) {
    expect((await db.query("SELECT polname FROM pg_policy WHERE polrelid=$1::regclass AND polcmd <> 'r'", [table])).rows).toEqual([]);
    for (const command of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect((await db.query<{ allowed: boolean }>("SELECT has_table_privilege('authenticated',$1,$2) AS allowed", [table, command])).rows[0].allowed).toBe(false);
    }
  }
});

it("denies elevated shared mutation and private token RPCs to authenticated callers, including intake admins", async () => {
  for (const sql of [
    "SELECT public.provider_intake('import','{}')", "SELECT intake.dispatch('import','{}')",
    "SELECT public.rc_review('{}')", "SELECT intake.rc_review('{}')",
    "SELECT public.inventory_review('{}')", "SELECT intake.inventory('{}')",
    "SELECT public.get_public_comparison_by_token('known-share-token')",
    "SELECT public.submit_public_comparison_feedback('known-share-token',gen_random_uuid(),'LOVE',NULL)",
    "SELECT public.get_public_tour_passport_by_token('known-passport-token')",
    "SELECT public.submit_public_tour_passport_update('known-passport-token',true,5,NULL)",
    "SELECT public.capture_public_concierge_lead('locator-a','Renter','renter@example.invalid',NULL,true,'Consent','{}',NULL,NULL,'[]')",
  ]) {
    await expect(asUser(b, sql)).rejects.toMatchObject({ code: "42501" });
  }
});

it("restores the exact prior policies, RLS flags and grants on rollback, then reapplies cleanly", async () => {
  // A fresh pre-change database supplies the expected catalog, independently of rollback SQL.
  const before = await PGlite.create();
  const catalog = async (pg: PGlite) => ({
    policies: (await pg.query("SELECT * FROM pg_policies ORDER BY schemaname,tablename,policyname")).rows,
    tables: (await pg.query("SELECT n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','intake','private') AND c.relkind='r' ORDER BY 1,2")).rows,
    functions: (await pg.query("SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),p.proacl::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','intake','private') ORDER BY 1,2,3")).rows,
  });
  const later = "20261228020000_provider_publication_rights.sql";
  const laterMigration = fs.readFileSync(path.join("supabase/migrations", later), "utf8");
  const laterRollback = fs.readFileSync(path.join("supabase/rollbacks", later), "utf8");
  const directory = fs.readdirSync("supabase/migrations").find(f => f.endsWith("_directory_identity_catalog.sql"));
  if (!directory) throw new Error("Directory identity migration missing");
  const directoryMigration = fs.readFileSync(path.join("supabase/migrations", directory), "utf8");
  const directoryRollback = fs.readFileSync(path.join("supabase/rollbacks", directory), "utf8");
  const tiered = "20270105000000_tiered_inventory_matching.sql";
  const tieredMigration = fs.readFileSync(path.join("supabase/migrations", tiered), "utf8");
  const tieredRollback = fs.readFileSync(path.join("supabase/rollbacks", tiered), "utf8");
  try {
    for (const file of fs.readdirSync("supabase/migrations").filter(f => f.endsWith(".sql") && f !== migration && f !== later && f !== directory && f !== tiered).sort()) {
      await before.exec(fs.readFileSync(path.join("supabase/migrations", file), "utf8"));
    }
    const secure = await catalog(db);
    await db.transaction(tx => tx.exec(tieredRollback));
    await db.transaction(tx => tx.exec(directoryRollback));
    await db.transaction(tx => tx.exec(laterRollback));
    await db.transaction(tx => tx.exec(fs.readFileSync(rollback, "utf8")));
    expect(await catalog(db)).toEqual(await catalog(before));
    await db.exec("CREATE POLICY unexpected_write ON public.properties FOR ALL TO authenticated USING (true) WITH CHECK (true)");
    const drifted = await catalog(db);
    await expect(db.transaction(tx => tx.exec(fs.readFileSync(path.join("supabase/migrations", migration), "utf8"))))
      .rejects.toThrow(/Unexpected policy/);
    expect(await catalog(db)).toEqual(drifted);
    await db.exec("DROP POLICY unexpected_write ON public.properties");
    // Hosted databases may inherit broader default grants than the local setup.
    // Applying the migration must remove this RLS-bypassing deletion capability.
    await db.exec("GRANT TRUNCATE, REFERENCES, TRIGGER ON public.clients TO authenticated");
    await db.transaction(tx => tx.exec(fs.readFileSync(path.join("supabase/migrations", migration), "utf8")));
    await db.transaction(tx => tx.exec(laterMigration));
    await db.transaction(tx => tx.exec(directoryMigration));
    await db.transaction(tx => tx.exec(tieredMigration));
    expect(await catalog(db)).toEqual(secure);
  } finally { await before.close(); }
});
