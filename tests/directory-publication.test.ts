import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, it, expect } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb, type SqlExecutor } from "@/lib/db";

beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const pg = await getPgDatabase();
  await pg.exec(`
    insert into public.source_rights(source,field_group,can_renter_display,evidence_ref)
      values ('housingfeed','identity',true,'Directory test permission');
    update intake.providers set process_ok=true,display_ok=true,expires_at=now()+interval '1 day',
       approved_fields=array['property_name','street','city','zip'] where code='housingfeed';
    insert into intake.hf_names(name,street,city,zip,directory_ok,display_indefinitely) values
      ('Provider Grove','100 Provider Road','Dallas','75201',true,true),
      ('Provider Temporary','102 Provider Road','Dallas','75201',true,false),
      ('Provider Hidden','104 Provider Road','Dallas','75201',false,false);
    insert into intake.official_community_staging
      (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
    select '75201:'||intake.street(a),n,a,'Dallas','TX','75201','+12145550100',
      'https://test.invalid/','Test Source','https://test.invalid/evidence/','official_community_website',current_date,
      'published leasing contact; not phone-confirmed'
    from (values ('100 Provider Road','Provider Duplicate'),('10 Fact Street','Fact Grove'),('12 Fact Street','Blocked Fact')) x(a,n);
    insert into intake.independent_directory_release(site_key,batch)
      select site_key,'draft1' from intake.official_community_staging;
    insert into intake.directory_fact_evidence(site_key,fact,value,verification_url,access_review_url,verified_on,basis,decision_note)
      select s.site_key,f,v,'https://test.invalid/evidence/','https://test.invalid/review/',current_date,
       case when property_name='Blocked Fact' and f='zip' then 'restricted' else 'reviewed_no_conflicting_terms' end,'Independent test evidence'
      from intake.official_community_staging s
      cross join lateral (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v);
  `);
});
afterAll(resetPgDatabaseForTests);

async function read(q="", page=1, fn="apartment_directory") {
  return withAnonDb(async tx => (await tx.query<{ d: { total:number; rows: {name:string;classification:string;source:string}[] } }>(
    `select public.${fn}($1,$2) d`, [q,page])).rows[0].d);
}
it("lists only verified address facts, deduplicates against the legacy directory, and holds restricted facts", async ()=>{
  const live=await read();
  expect(live.total).toBe(3);
  expect(live.rows.map(x=>x.name)).toEqual(["Fact Grove","Provider Grove","Provider Temporary"]);
  expect(live.rows[0]).toEqual({name:"Fact Grove",street:"10 Fact Street",city:"Dallas",zip:"75201",classification:"directory_listed",source:"independent"});
  expect(await read("Fact Street")).toEqual({total:1,rows:[live.rows[0]]});
  expect(await read("",2)).toEqual({total:3,rows:[]});
  expect((await read("",1,"community_directory")).total).toBe(2);
  await expect(withAnonDb(t=>t.query("select * from intake.directory_fact_evidence"))).rejects.toThrow();
  await expect(withAnonDb(t=>t.query("insert into intake.directory_leasing_authorizations(site_key) values ('no')"))).rejects.toThrow();
});
it.each(["anon", "authenticated"] as const)("enforces identity renter rights in both RPCs for %s", async role => {
  const pg = await getPgDatabase();
  const actor = randomUUID();
  const execute = <T>(query: (tx: SqlExecutor) => Promise<T>) =>
    role === "anon" ? withAnonDb(query) : withTenantDb(actor, query);
  const directory = (fn: string) => execute(async tx => (await tx.query<{
    d: { total: number; rows: { name: string; source?: string }[] }
  }>(`select public.${fn}('',1) d`)).rows[0].d);
  const grant = () => pg.exec(`insert into public.source_rights
    (source,field_group,can_renter_display,evidence_ref)
    values ('housingfeed','identity',true,'Directory test permission')
    on conflict (source,field_group) do update set can_renter_display=true,expires_at=null`);
  const assertVisible = async (visible: boolean) => {
    for (const fn of ["community_directory", "apartment_directory"]) {
      const result = await directory(fn);
      expect(result.rows.filter(r => ["Provider Grove", "Provider Temporary"].includes(r.name))
        .map(r => r.name)).toEqual(visible ? ["Provider Grove", "Provider Temporary"] : []);
      expect(result.total).toBe(fn === "community_directory" ? (visible ? 2 : 0) : (visible ? 3 : 2));
      if (fn === "apartment_directory") {
        expect(result.rows.find(r => r.name === "Fact Grove")?.source).toBe("independent");
        if (!visible) {
          expect(result.rows.every(r => r.source === "independent")).toBe(true);
          expect(result.rows.some(r => r.name === "Provider Duplicate")).toBe(true);
        }
      }
    }
  };
  try {
    await assertVisible(true);
    // Other uses, sources and field groups cannot substitute for this permission.
    await pg.exec(`insert into public.source_rights(source,field_group,can_renter_display,evidence_ref)
      values ('rentcast','identity',true,'Unrelated test permission'),
             ('housingfeed','pricing',true,'Unrelated test permission');
      update public.source_rights set can_renter_display=false,can_store=true,
        can_locator_view=true,can_ai_match=true
      where source='housingfeed' and field_group='identity'`);
    await assertVisible(false);
    await grant();
    await assertVisible(true);
    await pg.exec(`update public.source_rights set expires_at=statement_timestamp()
      where source='housingfeed' and field_group='identity'`);
    await assertVisible(false);
    await grant();
    await pg.exec("delete from public.source_rights where source='housingfeed' and field_group='identity'");
    await assertVisible(false);
  } finally {
    await pg.exec(`delete from public.source_rights where
      (source='rentcast' and field_group='identity') or (source='housingfeed' and field_group='pricing')`);
    await grant();
  }
  await assertVisible(true);
});
it("requires current explicit partner evidence and hides modified or withdrawn facts",async()=>{
  const pg=await getPgDatabase();
  await pg.exec(`insert into intake.directory_leasing_authorizations(site_key,authorization_reference,verified_at,valid_until)
    select site_key,'test-only authorization',now()-interval '1 day',now()+interval '1 day'
    from intake.official_community_staging where property_name='Fact Grove'`);
  expect((await read("Fact Grove")).rows[0].classification).toBe("verified_leasing_partner");
  await pg.exec("update intake.directory_leasing_authorizations set revoked_at=now()");
  expect((await read("Fact Grove")).rows[0].classification).toBe("directory_listed");
  await pg.exec("update intake.directory_fact_evidence set value='not the verified value' where fact='name' and value='Fact Grove'");
  expect((await read("Fact Grove")).total).toBe(0);
});
it("preserves provider-specific expiration and avoids fallthrough into a restricted provider record", async()=>{
  const pg=await getPgDatabase();
  await pg.exec("update intake.independent_directory_release set withheld_at=now(); update intake.providers set expires_at=now()-interval '1 day' where code='housingfeed'");
  expect((await read()).rows.map(r=>r.name)).toEqual(["Provider Grove"]);
  expect((await read("",1,"community_directory")).total).toBe(1);
  await pg.exec("update intake.providers set display_ok=false where code='housingfeed'");
  expect((await read()).total).toBe(0);
});
