import { afterEach, expect, it, vi } from "vitest";
import { probe } from "@/lib/intake/rentcast-probe";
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
it("requires a committed reservation before the only request and emits only aggregate counts", async () => {
  const gate = vi.fn().mockResolvedValue(true);
  const api = vi.fn().mockImplementation(async () => {
    expect(gate).toHaveBeenCalledWith("reserve");
    return Response.json([
      {
        id: "private",
        bedrooms: 0,
        listingAgent: { name: "private" },
        history: {},
      },
      { id: "private", bedrooms: null, other: "private" },
    ]);
  });
  vi.stubGlobal("fetch", api);
  const result = await probe(raw, gate);
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0][0]).toContain(
    "city=Dallas&state=TX&propertyType=Apartment&status=Active&limit=10",
  );
  expect(api.mock.calls[0][1].redirect).toBe("manual");
  expect(result?.summary.fields).toEqual({
    id: 2,
    bedrooms: 1,
    listingAgent: 1,
    "listingAgent.name": 1,
  });
  expect(JSON.stringify(result)).not.toMatch(/private|fixture/);
});
it("never retries an error or stores its body", async () => {
  const api = vi
    .fn()
    .mockResolvedValue(new Response("private", { status: 429 }));
  vi.stubGlobal("fetch", api);
  const answer = await probe(raw, async () => true);
  expect(answer?.summary).toEqual({
    status: 429,
    outcome: "http_error",
    count: null,
    fields: {},
  });
  expect(api).toHaveBeenCalledTimes(1);
});
it("fails closed for invalid configuration and denied reservations", async () => {
  const api = vi.fn();
  vi.stubGlobal("fetch", api);
  expect(
    await probe(
      raw.replace("api.rentcast.io", "example.invalid"),
      async () => true,
    ),
  ).toBeNull();
  expect(await probe(raw, async () => false)).toBeNull();
  expect(api).not.toHaveBeenCalled();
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
