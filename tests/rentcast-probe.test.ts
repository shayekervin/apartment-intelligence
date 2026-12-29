import { afterEach, expect, it, vi } from "vitest";
import { configuration } from "@/lib/intake/rentcast-probe";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
const raw = JSON.stringify({
  url: "https://api.rentcast.io/v1/listings/rental/long-term?limit=10",
  header: "X-Api-Key",
  secret: "fixture-only-000",
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetPgDatabaseForTests();
});
it("preserves valid configuration for the live bulk importer", () => {
  expect(configuration(raw)).toEqual({ secret: "fixture-only-000", limit: 10 });
  expect(configuration(raw.replace("?limit=10", ""))).toEqual({ secret: "fixture-only-000", limit: 5 });
});
it.each([
  undefined,
  "not json",
  raw.replace("api.rentcast.io", "example.invalid"),
  raw.replace("https://", "http://"),
  raw.replace("long-term", "other"),
  raw.replace("https://", "https://user:password@"),
  raw.replace("X-Api-Key", "Authorization"),
  raw.replace("fixture-only-000", "short"),
])("rejects invalid shared configuration: %s", value => {
  expect(configuration(value)).toBeUndefined();
});
it("checks window and cap, blocks replays and never touches property or intake observations", async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const db = await getPgDatabase();
  await db.exec(`create role service_role;
 grant usage on schema intake to service_role;
 grant execute on function intake.rentcast_once(text,text,jsonb), public.rentcast_once(text,text,jsonb) to service_role;
 update intake.providers set allowance=45 where code='rentcast';
 insert into intake.rentcast_probe(digest,valid_until,verified_start,verified_end,external_used)
 values(sha256(convert_to(repeat('a',64),'UTF8')),now()+interval '10 minutes',now()-interval '1 day',now()+interval '29 days',0);`);
  const invoke = (op: string, role = "service_role") =>
    db.transaction(async (tx) => {
      await tx.exec("set local role " + role);
      return (
        await tx.query<{ ok: boolean }>(
          "select public.rentcast_once(repeat('a',64),$1,'{}') ok",
          [op],
        )
      ).rows[0].ok;
    });
  await expect(invoke("reserve", "anon")).rejects.toThrow();
  expect(await invoke("reserve")).toBe(false);
  await db.exec(
    "update intake.providers p set window_start=t.verified_start,window_end=t.verified_end from intake.rentcast_probe t where p.code='rentcast'; insert into intake.runs(provider,api,started,status) select 'rentcast',true,now()-interval '2 hours','failed' from generate_series(1,45)",
  );
  expect(await invoke("reserve")).toBe(false);
  await db.exec("delete from intake.runs");
  expect(await invoke("check")).toBe(true);
  expect(await invoke("reserve")).toBe(true);
  expect(await invoke("reserve")).toBe(false);
  expect(await invoke("finish")).toBe(true);
  expect(await invoke("reserve")).toBe(false);
  expect(
    (
      await db.query(
        "select (select count(*)::int from intake.runs) attempts,(select count(*)::int from intake.observations) imports,(select count(*)::int from properties where not is_demo_seed) real",
      )
    ).rows[0],
  ).toEqual({ attempts: 1, imports: 0, real: 0 });
});
