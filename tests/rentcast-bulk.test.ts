import { withSystemActor } from "./helpers/system-fixtures";
import { it, expect, vi, afterEach } from "vitest";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
import { bulkPage, mapListing, walkPages } from "@/lib/intake/rentcast-bulk";
import { randomUUID } from "node:crypto";
const raw = JSON.stringify({
  url: "https://api.rentcast.io/v1/listings/rental/long-term",
  header: "X-Api-Key",
  secret: "fixture-only-123",
});
const fixture = {
  id: "fixture",
  formattedAddress: "100 Test Street Apt 3, Dallas, TX 75201",
  state: "TX",
  city: "Dallas",
  zipCode: "75201",
  price: 1500,
  bedrooms: 0,
  propertyType: "Apartment",
  status: "Active",
};
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetPgDatabaseForTests();
});
it("uses one fixed call after a reservation and counts only on page one", async () => {
  const api = vi
    .fn()
    .mockImplementation(async () =>
      Response.json([fixture], { headers: { "X-Total-Count": "501" } }),
    );
  vi.stubGlobal("fetch", api);
  const gate = vi
    .fn()
    .mockResolvedValueOnce({ stop: "cap" })
    .mockResolvedValueOnce({ id: "one" })
    .mockResolvedValueOnce({ saved: 1 })
    .mockResolvedValueOnce({ id: "two" })
    .mockResolvedValueOnce({ saved: 1 });
  await bulkPage(raw, "Dallas", 0, gate);
  expect(api).not.toHaveBeenCalled();
  const result = await bulkPage(raw, "Dallas", 0, gate);
  expect(JSON.stringify(result)).not.toContain("fixture");
  expect(api.mock.calls[0][0]).toContain(
    "limit=500&offset=0&includeTotalCount=true",
  );
  expect(gate.mock.calls[2][1].total).toBe(501);
  await bulkPage(raw, "Dallas", 500, gate);
  expect(api.mock.calls[1][0]).not.toContain("includeTotalCount");
  expect(api).toHaveBeenCalledTimes(2);
  expect(mapListing(fixture)).toMatchObject({
    street: "100 Test Street",
    unit: "3",
    beds: 0,
  });
});
it("protects the shared budget, stages 500 without publishing, groups by street and prevents page replays", async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const pg = await getPgDatabase();
  await pg.exec(`create role service_role;grant usage on schema intake to service_role;
 grant execute on function public.rc_bulk(text,text,jsonb),intake.rc_bulk(text,text,jsonb) to service_role;
 update intake.providers set enabled=true,process_ok=true,store_ok=true,permanent_ok=true,allowance=45,already_used=43,
 evidence='test',window_start=now()-interval '1 day',window_end=now()+interval '28 days' where code='rentcast';
 insert into intake.rc_batch(token_hash,starts,ends,expires,cities,budget)
 select sha256(convert_to(repeat('b',64),'UTF8')),window_start,window_end,now()+interval '1 hour',array['Dallas','Fort Worth'],44 from intake.providers where code='rentcast';`);
  const call = (op: string, arg: object) =>
    pg.transaction(async (t) => {
      await t.exec("set local role service_role");
      return (
        await t.query<{ r: any }>(
          "select public.rc_bulk(repeat('b',64),$1,$2::jsonb) r",
          [op, JSON.stringify(arg)],
        )
      ).rows[0].r;
    });
  const query = { city: "Dallas", offset: 0 };
  expect(
    (await call("reserve", { city: "Austin", offset: 0 })).stop,
  ).toBeTruthy();
  expect((await call("reserve", { ...query, offset: 500 })).stop).toBeTruthy();
  const { id } = await call("reserve", query);
  expect(id).toBeTruthy();
  expect((await call("reserve", query)).stop).toBeTruthy();
  const rows = Array.from({ length: 500 }, (_, i) =>
    mapListing({ ...fixture, id: "fixture" + i }),
  );
  expect(
    await call("finish", { id, rows, status: 200, total: 501 }),
  ).toMatchObject({ saved: 500, more: true });
  await expect(call("finish", { id, rows: [], status: 200 })).rejects.toThrow();
  expect((await call("reserve", query)).stop).toBeTruthy();
  await pg.exec(
    "update intake.runs set started=now()-interval '1 hour' where api",
  );
  const next = await call("reserve", { ...query, offset: 500 });
  expect(
    (await call("finish", { id: next.id, rows: rows.slice(0, 1), status: 200 }))
      .more,
  ).toBe(false);
  expect((await call("reserve", { city: "Fort Worth", offset: 0 })).stop).toBe(
    "cap",
  );
  const uid = randomUUID();
  await expect(
    withAnonDb((t) => t.query("select public.rc_review('{}')")),
  ).rejects.toThrow();
  const review = (q = {}) =>
    withSystemActor(
      uid,
      async (t) =>
        (
          await t.query<{ v: any }>("select public.rc_review($1::jsonb) v", [
            JSON.stringify(q),
          ])
        ).rows[0].v,
    );
  await expect(review()).rejects.toThrow();
  await pg.query(
    "insert into auth.users(id,email,encrypted_password) values($1,'test@example.invalid','x')",
    [uid],
  );
  await pg.query("insert into intake.admins values($1)", [uid]);
  await expect(withTenantDb(uid, tx => tx.query("select public.rc_review('{}')")))
    .rejects.toThrow(/permission denied/);
  const report = await review();
  expect(report).toMatchObject({ listings: 500, sites: 1, pending: 1 });
  expect(
    (await review({ action: "units", site: report.rows[0].site })).length,
  ).toBe(50);
  expect(
    (await pg.query("select id from properties where not is_demo_seed")).rows,
  ).toHaveLength(0);
  expect(report.rows[0].identity_status).toBe("missing");
  await pg.exec(`insert into intake.community_evidence values
    ('75201:100testst','permit',null,array['p1','p2'],current_date),
    ('75202:100testst','city','Wrong ZIP',array['z'],current_date)`);
  expect((await review({identity:"permit"})).count).toBe(1);
  await pg.exec(`insert into intake.community_evidence values
    ('75201:100testst','city','Synthetic Place',array['c'],current_date)`);
  expect((await review({identity:"candidate",search:"synthetic"})).named).toBe(1);
  await pg.exec(`insert into intake.community_evidence values
    ('75201:100testst','portfolio','Other Name',array['d'],current_date)`);
  expect((await review({identity:"conflict"})).rows[0].leads).toHaveLength(3);
  expect((await review({identity:"candidate"})).count).toBe(0);
  await expect(withTenantDb(uid,t=>t.query("select * from intake.community_evidence"))).rejects.toThrow();
  await pg.exec("insert into intake.hf_names(name,street,city,zip) values ('Example','100 Test Street','Dallas','75201'),('Wrong city','100 Test St','Plano','75201')");
  expect((await review({housingfeed:true})).rows[0].leads).toHaveLength(4);
  const directory = (term="") => withAnonDb(async t =>
    (await t.query<{d:any}>("select public.community_directory($1,1) d",[term])).rows[0].d);
  await pg.exec(`insert into public.source_rights(source,field_group,can_renter_display,evidence_ref)
    values ('housingfeed','identity',true,'Directory test permission');
    update intake.providers set process_ok=true,display_ok=true,
    approved_fields=array['property_name','street','city','zip'],expires_at=now()+interval '1 day'
    where code='housingfeed'`);
  expect((await directory()).total).toBe(0);
  await pg.exec(`insert into intake.hf_names(name,street,city,zip,directory_ok)
    values('Example Park','120 Test Ave','Dallas','75201',true);
    update intake.hf_names set directory_ok=true where street='100 Test Street'`);
  expect(await directory()).toEqual({total:1,rows:[
    {name:"Example Park",street:"120 Test Ave",city:"Dallas",zip:"75201"}]});
  expect((await directory("park")).total).toBe(1);
  expect((await directory("%")).total).toBe(0);
  await expect(withAnonDb(t=>t.query("select * from intake.hf_names"))).rejects.toThrow();
  await pg.exec("update intake.providers set expires_at=now() where code='housingfeed'");
  expect((await directory()).total).toBe(0);
  await expect(withTenantDb(uid,t=>t.query("select * from intake.hf_names"))).rejects.toThrow();
  await pg.exec("update intake.hf_names set display_indefinitely=true where name='Example Park'");
  expect((await directory()).total).toBe(1);
  await pg.exec("update intake.hf_names set directory_ok=false where name='Example Park'");
  expect((await directory()).total).toBe(0);
  await pg.exec(`update intake.hf_names set directory_ok=true where name='Example Park';
    update intake.providers set display_ok=false where code='housingfeed'`);
  expect((await directory()).total).toBe(0);
  const property = randomUUID();
  await pg.query(
    "insert into properties(id,property_name,slug,address,city,postal_code) values($1,'Test','fixture','100 Test St','Dallas','75201')",
    [property],
  );
  await review({ action: "link", site: report.rows[0].site, property });
  expect((await review()).pending).toBe(0);
});

it("stops a sequential city batch on quota and never replays offsets", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      remaining: 2,
      more: true,
      saved: 500,
      received: 500,
    })
    .mockResolvedValueOnce({
      status: 200,
      remaining: 1,
      more: false,
      saved: 21,
      received: 21,
    })
    .mockResolvedValueOnce({
      status: 200,
      remaining: 0,
      more: true,
      saved: 500,
      received: 500,
    });
  const wait = vi.fn().mockResolvedValue(undefined);
  await walkPages(["Dallas", "Fort Worth"], 500, 5, load, wait);
  expect(load.mock.calls).toEqual([
    ["Dallas", 500],
    ["Dallas", 1000],
    ["Fort Worth", 0],
  ]);
  expect(wait).toHaveBeenCalledTimes(2);
});
