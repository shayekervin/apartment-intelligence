import { withSystemActor } from "./helpers/system-fixtures";
import { beforeAll, afterAll, it, expect } from "vitest";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withAnonDb,
  withTenantDb,
} from "@/lib/db";
import { randomUUID } from "node:crypto";
const admin = randomUUID();
const base = {
  property_name: "Fixture Ridge",
  address: "4000 North Fictional Street",
  city: "Dallas",
  postal_code: "75201",
  external_id: "SYNTHETIC-1",
  observed_at: "2026-01-01T00:00:00Z",
  phone: "2145550100",
  minimum_price: 1500,
  management_company: "Test-only management",
  guest_card_rules: "Never public",
  floor_plan_name: "A-1",
  bedrooms: 1,
  bathrooms: 1,
  pricing_min: 1500,
  availability_status: "AVAILABLE",
  unit_number: "101",
  unit_rent: 1510,
  unit_status: "AVAILABLE",
};
beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const pg = await getPgDatabase();
  await pg.query(
    "insert into auth.users(id,email,encrypted_password) values ($1,'admin@example.invalid','test')",
    [admin],
  );
  await pg.query("insert into intake.admins values($1)", [admin]);
  await pg.exec(`insert into public.source_rights(source,field_group,can_store,can_locator_view,can_renter_display,can_ai_match,evidence_ref)
    select 'direct',g,true,true,g not in ('locator','unit'),g not in ('locator','unit'),'synthetic test permission'
    from unnest(array['raw_record','identity','property','locator','layout','unit','pricing']) g`);
});
afterAll(resetPgDatabaseForTests);
const call = (action: string, payload: object = {}, user = admin) =>
  (user === admin ? withSystemActor : withTenantDb)(
    user,
    async (t) =>
      (
        await t.query<{ v: any }>(
          "select public.provider_intake($1,$2::jsonb) v",
          [action, JSON.stringify(payload)],
        )
      ).rows[0].v,
  );
const send = (...data: object[]) =>
  call("import", {
    provider: "direct",
    rows: data.map((mapped) => ({ original: mapped, mapped })),
  });
it("keeps intake raw observations and mutations system-only", async () => {
  await expect(call("access", {}, randomUUID())).rejects.toThrow(/permission denied/);
  await expect(call("report", {}, randomUUID())).rejects.toThrow();
  await expect(
    withAnonDb((t) => t.query("select public.provider_intake('report')")),
  ).rejects.toThrow();
  await expect(
    withTenantDb(admin, (t) => t.query("select * from intake.observations")),
  ).rejects.toThrow(/permission denied/);
  await expect(withTenantDb(admin, t => t.query("select public.provider_intake('import','{}')")))
    .rejects.toThrow(/permission denied/);
  await expect(call("config", { provider: "rentcast" })).rejects.toThrow();
  expect((await call("report")).total).toBe(0);
});
it("converges on one community, unit and layout, keeps history and quarantines invalid rows", async () => {
  const r = await send(
    base,
    {
      ...base,
      external_id: "B",
      address: "4000 N. Fictional St.",
      floor_plan_name: "A1",
      unit_rent: 1550,
      minimum_price: 1550,
    },
    { ...base, minimum_price: -50 },
  );
  expect(r.errors).toHaveLength(1);
  expect(r.accepted).toBe(2);
  const report = await call("report");
  expect(report.total).toBe(1);
  const id = report.rows[0].id;
  const pg = await getPgDatabase();
  for (const [table, n] of [
    ["intake.units", 1],
    ["floor_plans", 1],
    ["property_pricing", 2],
    ["intake.observations", 2],
  ]) {
    expect(
      (
        await pg.query(
          "select count(*)::int n from " + table + " where property_id=$1",
          [id],
        )
      ).rows,
    ).toEqual([{ n }]);
  }
  const info = await call("detail", { id });
  expect(
    info.history.some(
      (h: any) =>
        h.field === "unit_rent" && h.old_val === 1510 && h.new_val === 1550,
    ),
  ).toBe(true);
  const anon = await withAnonDb((t) =>
    t.query(
      "select * from properties join property_sources on property_id=properties.id where properties.id=$1",
      [id],
    ),
  );
  expect(JSON.stringify(anon.rows)).not.toContain("Never public");
  expect(anon.rows.length).toBeGreaterThan(0);
});
it("protects manual edits and verified facts and queues ambiguous rebrands", async () => {
  const id = (await call("report")).rows[0].id;
  const pg = await getPgDatabase();
  await pg.query("update properties set phone='leasedirect' where id=$1", [id]);
  await pg.query(
    "insert into property_sources(property_id,source_name,source_type,verification_status) values($1,'Call','LEASING_OFFICE','VERIFIED')",
    [id],
  );
  await send({ ...base, phone: "new number", minimum_price: 500 });
  const report = await call("report");
  expect(report.rows[0].phone).toBe("leasedirect");
  expect(
    report.conflicts.find((x: any) => x.field === "minimum_price").current_val,
  ).toBe(1550);
  await call("keep", { id: report.conflicts[0].id });
  expect(
    (
      await send({
        ...base,
        external_id: "new-brand",
        property_name: "New Name",
      })
    ).held,
  ).toBe(1);
  const next = await call("report");
  expect(next.duplicates).toBe(1);
  await call("review", { id: next.review[0].id, choice: id });
  expect((await call("report")).duplicates).toBe(0);
});
it("stages held records without publishing and refuses short retention", async () => {
  const pg = await getPgDatabase();
  await pg.exec(
    "update intake.providers set enabled=true,process_ok=true,store_ok=true,evidence='test' where code='hud'",
  );
  await expect(call("config", { provider: "hud" })).rejects.toThrow();
  await pg.exec(
    "update intake.providers set permanent_ok=true where code='hud'",
  );
  await pg.exec(`insert into public.source_rights(source,field_group,can_store,evidence_ref)
    select 'hud',g,true,'synthetic storage-only permission'
    from unnest(array['raw_record','identity','property','locator','layout','unit','pricing']) g`);
  const r = await call("import", {
    provider: "hud",
    rows: [
      {
        mapped: {
          ...base,
          property_name: "Private",
          address: "9000 Circle Dr",
        },
        original: base,
      },
    ],
  });
  expect(r.held).toBe(1);
  expect((await call("report")).total).toBe(1);
});
it("reserves quota before calls, counts failures and blocks replays", async () => {
  const pg = await getPgDatabase();
  await pg.exec(
    "create role service_role; grant usage on schema intake to service_role; grant execute on function intake.dispatch(text,jsonb),public.provider_intake(text,jsonb) to service_role; update intake.providers set scheduled=true,allowance=1,window_start=now()-interval '1 day',window_end=now()+interval '1 day' where code='hud'",
  );
  const job = (action: string, payload: object = {}) =>
    pg.transaction(async (t) => {
      await t.exec("set local role service_role");
      return (
        await t.query<{ v: any }>(
          "select public.provider_intake($1,$2::jsonb) v",
          [action, JSON.stringify({ provider: "hud", ...payload })],
        )
      ).rows[0].v;
    });
  const { id } = await job("reserve");
  expect(
    (await job("finish", { id, rows: [{ error: "HTTP 503" }] })).status,
  ).toBe("failed");
  await expect(job("finish", { id, rows: [] })).rejects.toThrow();
  await pg.exec(
    "update intake.runs set started=now()-interval '1 hour' where api",
  );
  expect(await job("reserve")).toBeNull();
  await expect(
    pg.exec("update intake.providers set allowance=51 where code='rentcast'"),
  ).rejects.toThrow();
});

it("requires storage and all shared-use grants, and withdrawals hide materialized provider data", async () => {
  const pg = await getPgDatabase();
  const fresh = {...base, external_id: 'rights-guard', property_name:'Rights Guard Fixture', address:'5000 Fixture Street'};
  await pg.exec("update public.source_rights set can_store=false where source='direct' and field_group='raw_record'");
  expect((await send(fresh)).accepted).toBe(0);
  expect((await pg.query("select count(*)::int n from intake.observations where external_id='rights-guard'")).rows).toEqual([{n:0}]);
  await pg.exec("update public.source_rights set can_store=true where source='direct' and field_group='raw_record'; update public.source_rights set can_ai_match=false where source='direct' and field_group='layout'");
  expect((await send(fresh)).held).toBe(1);
  expect((await pg.query("select count(*)::int n from public.properties where property_name='Rights Guard Fixture'")).rows).toEqual([{n:0}]);
  await pg.exec("update public.source_rights set can_ai_match=true where source='direct' and field_group='layout'");
  expect((await send(fresh)).accepted).toBe(1);
  const id=(await pg.query<{id:string}>("select id from public.properties where property_name='Rights Guard Fixture'")).rows[0].id;
  const rows=(role:'anon'|'locator',table:string)=> (role==='anon'?withAnonDb(t=>t.query(`select * from public.${table} where ${table==='properties'?'id':'property_id'}=$1`,[id])):withTenantDb(admin,t=>t.query(`select * from public.${table} where ${table==='properties'?'id':'property_id'}=$1`,[id])));
  for(const table of ['properties','floor_plans','property_pricing','property_sources']) expect((await rows('anon',table)).rows.length).toBeGreaterThan(0);
  expect((await rows('locator','property_locator_notes')).rows.length).toBeGreaterThan(0);
  await pg.exec("update public.source_rights set can_renter_display=false where source='direct' and field_group='layout'");
  for(const table of ['properties','floor_plans','property_pricing','property_sources']) {
    expect((await rows('anon',table)).rows).toHaveLength(0);
    expect((await rows('locator',table)).rows.length).toBeGreaterThan(0);
  }
  await pg.exec("update public.source_rights set can_locator_view=false where source='direct' and field_group='locator'");
  expect((await rows('locator','property_locator_notes')).rows).toHaveLength(0);
  await pg.exec("update public.source_rights set expires_at=now()-interval '1 day' where source='direct' and field_group='identity'");
  expect((await rows('locator','properties')).rows).toHaveLength(0);
});
