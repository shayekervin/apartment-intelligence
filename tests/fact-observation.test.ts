import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";
import { recordPropertyVerificationAndPricing } from "@/lib/services/properties";
import { seedPropertyVerification, withSystemActor } from "./helpers/system-fixtures";

const admin = randomUUID();
beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const db = await getPgDatabase();
  await db.query("insert into auth.users(id,email,encrypted_password) values($1,'history@example.invalid','x')", [admin]);
  await db.query("insert into intake.admins values($1)", [admin]);
});
afterAll(resetPgDatabaseForTests);

async function property(status = "ACTIVE", verified: string | null = null, demo = false) {
  const db = await getPgDatabase();
  const id = randomUUID();
  await db.query(`insert into public.properties
    (id,slug,property_name,address,city,state,postal_code,property_status,last_verified_at,is_demo_seed)
    values($1::uuid,$1::text,$1::text,$1::text,'Dallas','TX','75201',$2,$3,$4)`, [id, status, verified, demo]);
  return id;
}

async function observe(community: string, payload: object, status = "proposed", field = "pricing", observed = "2026-01-01T00:00:00Z") {
  return withSystemActor(admin, async (tx) => (await tx.query<{ id: string }>(`
    insert into public.fact_observation(community_id,field_group,payload,source,observed_at,confidence,status,rights_snapshot)
    values($1,$2,$3,'Leasing office',$4,85.5,$5,'{"basis":"express_grant"}') returning id`,
    [community, field, JSON.stringify(payload), observed, status])).rows[0].id);
}

async function read(id: string) {
  return withSystemActor(admin, async (tx) => (await tx.query(
    "select * from public.fact_observation where id=$1", [id])).rows[0]);
}

async function confirm(id: string) {
  return withSystemActor(admin, (tx) => tx.query("update public.fact_observation set status='confirmed' where id=$1", [id]));
}

it("provides exactly the nine promotion statuses", async () => {
  const db = await getPgDatabase();
  expect((await db.query<{ values: string[] }>("select enum_range(null::public.promotion_status)::text[] as values")).rows[0].values)
    .toEqual(["staged", "normalized", "proposed", "confirmed", "rights_labeled", "promoted", "held", "stale", "rejected"]);
});

it("links three confirmations without changing either historical observation", async () => {
  const community = await property();
  const first = await observe(community, { rent: 1400, available: true }, "confirmed");
  const original = await read(first);
  const second = await observe(community, { rent: 1450, available: false });
  expect((await read(first)).superseded_by).toBeNull();
  await confirm(second);
  const secondOriginal = await read(second);
  expect(await read(first)).toEqual({ ...original, superseded_by: second });

  const third = await observe(community, { rent: 1500, available: true });
  await confirm(third);
  expect(await read(first)).toEqual({ ...original, superseded_by: second });
  expect(await read(second)).toEqual({ ...secondOriginal, superseded_by: third });
  expect((await read(third)).superseded_by).toBeNull();
  const db = await getPgDatabase();
  expect((await db.query("select count(*)::int n from public.fact_observation where community_id=$1", [community])).rows).toEqual([{ n: 3 }]);
  // Repeating a status assignment is harmless, never a replacement or a cycle.
  await confirm(first);
  expect(await read(first)).toEqual({ ...original, superseded_by: second });
});

it("keeps communities and field groups independent and records unchanged rechecks", async () => {
  const a = await property(), b = await property();
  const price = await observe(a, { rent: 1400 }, "confirmed");
  const availability = await observe(a, { available: true }, "confirmed", "availability");
  const other = await observe(b, { rent: 1300 }, "confirmed");
  const replacement = await observe(a, { rent: 1400 }, "confirmed");
  expect((await read(price)).superseded_by).toBe(replacement);
  expect((await read(availability)).superseded_by).toBeNull();
  expect((await read(other)).superseded_by).toBeNull();
});

it("keeps promoted history in the chain and rejects re-confirmation of old evidence", async () => {
  const community = await property();
  const first = await observe(community, { rent: 1400 }, "confirmed");
  await withSystemActor(admin, (tx) => tx.query("update public.fact_observation set status='promoted' where id=$1", [first]));
  const second = await observe(community, { rent: 1450 }, "confirmed");
  await expect(confirm(first)).rejects.toThrow(/append a new observation/);
  expect((await read(first)).superseded_by).toBe(second);
});

it("rejects value edits, lineage edits, deletion and truncation even for the database owner", async () => {
  const community = await property();
  const id = await observe(community, { rent: 1400 }, "confirmed");
  const original = await read(id);
  const db = await getPgDatabase();
  // These attempts must fail; successful corrections only use INSERT.
  for (const assignment of ["payload='{}'", "source='Other'", "observed_at=now()", "confidence=1", "rights_snapshot='{}'", "field_group='other'", "confirmed_at=null", "community_id=gen_random_uuid()", "id=gen_random_uuid()"])
    await expect(db.query(`update public.fact_observation set ${assignment} where id=$1`, [id])).rejects.toThrow(/immutable/);
  await expect(db.query("update public.fact_observation set superseded_by=gen_random_uuid() where id=$1", [id])).rejects.toThrow(/write-once/);
  await expect(db.query("delete from public.fact_observation where id=$1", [id])).rejects.toThrow(/permanent/);
  await expect(db.exec("truncate public.fact_observation")).rejects.toThrow(/permanent/);
  await expect(db.query("delete from public.properties where id=$1", [community])).rejects.toThrow(/foreign key/);
  expect(await read(id)).toEqual(original);
});

it("restricts evidence to reviewers and bounds confidence", async () => {
  const community = await property();
  const id = await observe(community, { rent: 1400 });
  await expect(withAnonDb((tx) => tx.query("select * from public.fact_observation"))).rejects.toThrow();
  await expect(withTenantDb(randomUUID(), (tx) => tx.query("select * from public.fact_observation"))).rejects.toThrow(/permission denied/);
  await expect(withTenantDb(admin, (tx) => tx.query("select * from public.fact_observation"))).rejects.toThrow(/permission denied/);
  await expect(withTenantDb(admin, (tx) => tx.query("update public.fact_observation set status='confirmed' where id=$1", [id]))).rejects.toThrow(/permission denied/);
  await expect(withTenantDb(randomUUID(), (tx) => tx.query(`insert into public.fact_observation
    (community_id,field_group,payload,source,confidence) values($1,'pricing','{}','test',50)`, [community]))).rejects.toThrow(/permission denied/);
  await expect(withTenantDb(admin, (tx) => tx.query("update public.fact_observation set payload='{}' where id=$1", [id]))).rejects.toThrow(/permission denied/);
  const db = await getPgDatabase();
  for (const confidence of [-1, 101])
    await expect(db.query(`insert into public.fact_observation(community_id,field_group,payload,source,confidence)
      values($1,'pricing','{}','test',$2)`, [community, confidence])).rejects.toThrow(/check constraint/);
});

it("lists only stale live properties, never checked first, then oldest first", async () => {
  const never = await property();
  const older = await property("ACTIVE", "2020-01-01T00:00:00Z");
  const newer = await property("LEASE_UP", "2020-02-01T00:00:00Z");
  const fresh = await property("ACTIVE", new Date().toISOString());
  const inactive = await property("INACTIVE");
  const demo = await property("ACTIVE", null, true);
  const ids = [never, older, newer, fresh, inactive, demo];
  const list = () => withTenantDb(admin, async (tx) => (await tx.query<{ community_id: string }>(
    "select community_id from public.stale_communities where community_id=any($1::uuid[])", [ids])).rows.map((r) => r.community_id));
  expect(await list()).toEqual([never, older, newer]);
  await observe(never, { rent: 1500 }, "proposed", "pricing", new Date().toISOString());
  expect(await list()).toEqual([never, older, newer]);
  await observe(never, { rent: 1500 }, "confirmed", "pricing", new Date().toISOString());
  expect(await list()).toEqual([older, newer]);
  await observe(never, { rent: 1400 }, "confirmed", "pricing", "2020-01-01T00:00:00Z");
  expect(await list()).toEqual([older, newer]);
});

it("denies locator pricing writes and appends three observations through system verification", async () => {
  const community = await property();
  const input = (rent: number) => ({
    minimum_price: rent, maximum_price: rent, verification_status: "VERIFIED",
    source_name: "Leasing office", source_type: "LEASING_OFFICE",
  } as const);
  await expect(recordPropertyVerificationAndPricing(admin, community, input(1400)))
    .rejects.toThrow(/permission denied|row-level security/i);
  const check = (rent: number) => seedPropertyVerification(admin, community, input(rent));
  await check(1400);
  await check(1450);
  await check(1450);
  const db = await getPgDatabase();
  const rows = (await db.query<{ id: string; payload: { minimum_price: number }; superseded_by: string | null }>(
    "select id,payload,superseded_by from public.fact_observation where community_id=$1 order by confirmed_at,id", [community])).rows;
  expect(rows).toHaveLength(3);
  expect(rows.map((r) => r.payload.minimum_price)).toEqual([1400, 1450, 1450]);
  expect(rows.map((r) => r.superseded_by)).toEqual([rows[1].id, rows[2].id, null]);
  expect((await db.query("select last_verified_at is not null as checked from public.properties where id=$1", [community])).rows).toEqual([{ checked: true }]);
});

it("rolls back a replacement and its last-checked timestamp atomically", async () => {
  const community = await property();
  const first = await observe(community, { rent: 1400 }, "confirmed");
  const original = await read(first);
  const db = await getPgDatabase();
  const before = (await db.query("select last_verified_at from public.properties where id=$1", [community])).rows;
  await expect(withSystemActor(admin, async (tx) => {
    await tx.query(`insert into public.fact_observation(community_id,field_group,payload,source,confidence,status)
      values($1,'pricing','{"rent":1500}','Leasing office',85,'confirmed')`, [community]);
    throw new Error("abort check");
  })).rejects.toThrow("abort check");
  expect(await read(first)).toEqual(original);
  expect((await db.query("select count(*)::int n from public.fact_observation where community_id=$1", [community])).rows).toEqual([{ n: 1 }]);
  expect((await db.query("select last_verified_at from public.properties where id=$1", [community])).rows).toEqual(before);
});

it("rejects reused IDs before ON CONFLICT can detach the current observation", async () => {
  const community = await property();
  const first = await observe(community, { rent: 1400 }, "confirmed");
  const second = await observe(community, { rent: 1450 }, "confirmed");
  const originals = [await read(first), await read(second)];
  await expect(withSystemActor(admin, (tx) => tx.query(`
    insert into public.fact_observation(id,community_id,field_group,payload,source,confidence,status)
    values($1,$2,'pricing','{"rent":1400}','Leasing office',85,'confirmed')
    on conflict(id) do nothing`, [first, community]))).rejects.toThrow(/append with a new ID/);
  expect([await read(first), await read(second)]).toEqual(originals);
});
