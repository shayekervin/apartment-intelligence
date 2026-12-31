import { withSystemActor } from "./helpers/system-fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";

const admin = randomUUID();
const outsider = randomUUID();
let run: string;
const ids: Record<string, string> = {};
type Proposal = { source_record: string; candidate_community_id: string; score: string; status: string };

beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const pg = await getPgDatabase();
  await pg.query("insert into auth.users(id,email,encrypted_password) values ($1,'identity-admin@example.invalid','fixture')", [admin]);
  await pg.query("insert into intake.admins values($1)", [admin]);
  await pg.exec("insert into public.source_rights(source,field_group,can_store,can_ai_match,evidence_ref) values ('direct','identity',true,true,'synthetic identity grant')");
  run = (await pg.query<{ id: string }>("insert into intake.runs(provider) values ('direct') returning id")).rows[0].id;
  for (const [slug, name, address, zip, demo] of [
    ["first", "Same Name", "100 North Sycamore Street", "75201", false],
    ["other-zip", "Same Name", "100 North Sycamore Street", "75202", false],
    ["fuzzy", "Different Name", "100 N Sycamor St", "75201", false],
    ["next-door", "Same Name", "102 N Sycamore St", "75201", false],
    ["unrelated", "Same Name", "100 Oak Ave", "75201", false],
    ["demo", "Demo Name", "100 N Sycamore St", "75201", true],
    ["unknown", "Same Name", "Unknown", "75201", false],
    ["lbj", "LBJ One", "6104 LBJ Freeway", "75240", false],
    ["lbj-next", "LBJ Two", "6106 LBJ Freeway", "75240", false],
    ["central", "Central One", "10658 N Central Expy", "75231", false],
    ["churchill", "Churchill One", "7601 Churchill Way", "75251", false],
    ["churchill-next", "Churchill Two", "7603 Churchill Way", "75251", false],
  ]) {
    ids[String(slug)] = (await pg.query<{ id: string }>(`insert into properties
      (slug,property_name,address,city,postal_code,is_demo_seed) values ($1,$2,$3,'Dallas',$4,$5) returning id`,
      [`proposal-${slug}`, name, address, zip, demo])).rows[0].id;
  }
});
afterAll(resetPgDatabaseForTests);

async function source(mapped: object = {}, propertyId: string | null = null, state = "held", provider = "direct") {
  const pg = await getPgDatabase();
  return (await pg.query<{ id: string }>(`insert into intake.observations
    (run_id,provider,external_id,observed,original,mapped,property_id,state)
    values ($1,$2,$3,now(),'{}',$4::jsonb,$5,$6) returning id`,
    [run, provider, randomUUID(), JSON.stringify({ property_name: "Same Name", address: "100 N Sycamore St Suite 40", postal_code: "75201", ...mapped }), propertyId, state])).rows[0].id;
}
async function propose(id: string, user = admin) {
  return withSystemActor(user, async (tx) => (await tx.query<Proposal>(
    "select * from public.propose_property_matches($1)", [id])).rows);
}

it("ranks exact identity before ZIP/street similarity regardless of names", async () => {
  const id = await source({ property_name: "A completely new brand" });
  const rows = await propose(id);
  expect(rows.map((r) => r.candidate_community_id)).toEqual([ids.first, ids.fuzzy]);
  expect(Number(rows[0].score)).toBe(1);
  expect(Number(rows[1].score)).toBeGreaterThan(0.5);
  expect(Number(rows[1].score)).toBeLessThan(1);
  expect(rows.every((r) => r.status === "pending")).toBe(true);
});

it("never cross-suggests same-named buildings in different ZIPs in either direction", async () => {
  const a = await propose(await source());
  const b = await propose(await source({ postal_code: "75202" }));
  expect(a.map((r) => r.candidate_community_id)).not.toContain(ids["other-zip"]);
  expect(b.map((r) => r.candidate_community_id)).toEqual([ids["other-zip"]]);
  expect(b.map((r) => r.candidate_community_id)).not.toContain(ids.first);
});

it("retains competing exact identities for human review without imposing uniqueness", async () => {
  const pg = await getPgDatabase();
  const id = (await pg.query<{ id: string }>(`insert into properties
    (slug,property_name,address,city,postal_code) values
    ('proposal-rebrand','New Brand','100 N Sycamore St','Dallas','75201') returning id`)).rows[0].id;
  const rows = await propose(await source());
  expect(new Set(rows.filter((r) => Number(r.score) === 1).map((r) => r.candidate_community_id)))
    .toEqual(new Set([ids.first, id]));
});

it("reruns and simultaneous requests create no duplicates and preserve human decisions", async () => {
  const id = await source();
  const first = await propose(id);
  await withSystemActor(admin, (tx) => tx.query(`update merge_proposal set status='rejected'
    where source_record=$1 and candidate_community_id=$2`, [id, ids.first]));
  await withSystemActor(admin, (tx) => tx.query(`update merge_proposal set status='approved'
    where source_record=$1 and candidate_community_id=$2`, [id, ids.fuzzy]));
  const [second, third] = await Promise.all([propose(id), propose(id)]);
  expect(second).toEqual(third);
  expect(second).toHaveLength(first.length);
  expect(second.find((r) => r.candidate_community_id === ids.first)?.status).toBe("rejected");
  expect(second.find((r) => r.candidate_community_id === ids.fuzzy)?.status).toBe("approved");
  const pg = await getPgDatabase();
  expect((await pg.query<{ n: number }>("select count(*)::int n from merge_proposal where source_record=$1", [id])).rows[0].n).toBe(first.length);
  await expect(pg.query(`insert into merge_proposal(source_record,candidate_community_id,score)
    values ($1,$2,1)`, [id, ids.first])).rejects.toThrow(/duplicate key/);
});

it("never changes properties, observations, aliases or existing identity links", async () => {
  const id = await source();
  const pg = await getPgDatabase();
  const snapshot = async () => Promise.all(["public.properties", "intake.observations", "intake.identities", "public.name_alias"].map(
    async (table) => (await pg.query(`select to_jsonb(t) row from ${table} t order by to_jsonb(t)::text`)).rows));
  const before = await snapshot();
  await propose(id);
  await propose(id);
  // Human approval records a decision only; no trigger performs a merge.
  await withSystemActor(admin, (tx) => tx.query("update merge_proposal set status='approved' where source_record=$1", [id]));
  expect(await snapshot()).toEqual(before);
});

it("supports RentCast's street/zip field names and ZIP+4 without trusting supplied keys", async () => {
  const id = await source({ address: null, postal_code: null, street: "100 NORTH SYCAMORE STREET APT 2", zip: "75202-1234", address_key: "100|n sycamore st|75201" });
  expect((await propose(id)).map((r) => r.candidate_community_id)).toEqual([ids["other-zip"]]);
});

it("returns no suggestions for missing, contradictory or unsupported addresses", async () => {
  for (const mapped of [
    { address: "Pending" }, { postal_code: null },
    { address: "100 N Sycamore St, Dallas TX 75202" },
    { address: "100 N Sycamore St", postal_code: "99999" },
  ]) expect(await propose(await source(mapped))).toEqual([]);
  await expect(propose(randomUUID())).rejects.toThrow(/Unknown source record/);
});

it("skips already linked, withdrawn and unlicensed observations", async () => {
  expect(await propose(await source({}, ids.first))).toEqual([]);
  expect(await propose(await source({}, null, "withdrawn"))).toEqual([]);
  expect(await propose(await source({}, null, "held", "hud"))).toEqual([]);
});

it("limits generation and review to trusted system operations even for logged-in intake admins", async () => {
  const id = await source();
  await expect(propose(id, outsider)).rejects.toThrow();
  await expect(withTenantDb(admin, tx => tx.query("select * from public.propose_property_matches($1)", [id]))).rejects.toThrow();
  await expect(withAnonDb((tx) => tx.query("select * from public.propose_property_matches($1)", [id]))).rejects.toThrow();
  await propose(id);
  for (const table of ["merge_proposal", "name_alias"]) {
    await expect(withTenantDb(outsider, (tx) => tx.query(`select * from ${table}`))).rejects.toThrow();
    await expect(withTenantDb(admin, (tx) => tx.query(`select * from ${table}`))).rejects.toThrow();
    await expect(withAnonDb((tx) => tx.query(`select * from ${table}`))).rejects.toThrow();
  }
  await expect(withTenantDb(outsider, (tx) => tx.query("update merge_proposal set status='approved' returning *"))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query("update merge_proposal set score=0.1"))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query("update merge_proposal set status='merged'"))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query(`insert into merge_proposal
    (source_record,candidate_community_id,score) values ($1,$2,1)`, [id, ids.first]))).rejects.toThrow();
});

it("only publishes confirmed aliases with current rights, without exposing provenance", async () => {
  const sql = "insert into name_alias(community_id,alias,source) values ($1,'New Branding','leasing-office:2026-12-27')";
  await expect(withTenantDb(outsider, (tx) => tx.query(sql, [ids.first]))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query(sql, [ids.first]))).rejects.toThrow();
  await withSystemActor(admin, (tx) => tx.query(sql, [ids.first]));
  const aliases = () => withTenantDb(outsider, tx => tx.query("select * from aliases_for_locator where community_id=$1", [ids.first]));
  expect((await aliases()).rows).toEqual([]);
  const pg = await getPgDatabase();
  await pg.exec("insert into source_rights(source,field_group,can_store,can_locator_view,evidence_ref) values ('leasing-office:2026-12-27','identity',true,true,'synthetic alias grant')");
  expect((await aliases()).rows).toEqual([]); // still unconfirmed
  await withSystemActor(admin, (tx) => tx.query("update name_alias set confirmed=true where community_id=$1", [ids.first]));
  expect((await aliases()).rows).toEqual([{ community_id: ids.first, alias: "New Branding" }]);
  await pg.exec("update source_rights set expires_at=now() where source='leasing-office:2026-12-27'");
  expect((await aliases()).rows).toEqual([]);
  await expect(withAnonDb(tx => tx.query("select * from aliases_for_locator"))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query("update name_alias set source='rewritten'"))).rejects.toThrow();
  await expect(withTenantDb(admin, (tx) => tx.query("delete from name_alias"))).rejects.toThrow();
  expect((await pg.query("select property_name from properties where id=$1", [ids.first])).rows[0]).toEqual({ property_name: "Same Name" });
});

it("requires independent current AI matching permission, even when the provider allows matching", async () => {
  const pg = await getPgDatabase();
  const id = await source();
  await pg.exec("update source_rights set can_ai_match=false,can_locator_view=true where source='direct' and field_group='identity'");
  expect(await propose(id)).toEqual([]);
  await pg.exec("update source_rights set can_ai_match=true,expires_at=now() where source='direct' and field_group='identity'");
  expect(await propose(id)).toEqual([]);
  await pg.exec("update source_rights set expires_at=null where source='direct' and field_group='identity'");
  expect((await propose(id)).length).toBeGreaterThan(0);
});

it("matches aligned Dallas suffixes and never aliases different street numbers", async () => {
  const lbjRows = await propose(await source({
    property_name: "LBJ Two",
    address: "6104 LBJ Fwy",
    postal_code: "75240",
  }));
  expect(lbjRows.map((r) => [r.candidate_community_id, Number(r.score)])).toEqual([[ids.lbj, 1]]);
  expect(lbjRows.map((r) => r.candidate_community_id)).not.toContain(ids["lbj-next"]);

  const centralRows = await propose(await source({
    property_name: "Central Renamed",
    address: "10658 North Central Expwy",
    postal_code: "75231",
  }));
  expect(centralRows.map((r) => [r.candidate_community_id, Number(r.score)])).toEqual([[ids.central, 1]]);

  const churchillRows = await propose(await source({
    property_name: "Churchill One",
    address: "7603 Churchill Way",
    postal_code: "75251",
  }));
  expect(churchillRows.map((r) => r.candidate_community_id)).toEqual([ids["churchill-next"]]);
  expect(churchillRows.map((r) => r.candidate_community_id)).not.toContain(ids.churchill);
});
