import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Communities from "@/app/communities/page";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb } from "@/lib/db";

const domains = {
  A: "zrsapartments.com cortland.com knightvestresidential.com simpsonpropertygroup.com udr.com willowbridgepc.com",
  C: "rpmliving.com weidner.com livebh.com amli.com camdenliving.com gables.com greystar.com maac.com",
};
const script = readFileSync("scripts/enrichment/reclassify-staging.sql", "utf8");

beforeAll(async () => {
  vi.stubEnv("PAI_TEST_DB_URI", "memory://");
  vi.stubGlobal("React", React); // Vitest uses classic JSX for the Next server page.
  const pg = await getPgDatabase();
  // Simulate rows present before the classification migration.
  await pg.exec(`
    alter table intake.official_community_staging disable trigger classify_directory_source;
    insert into intake.official_community_staging
      (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
    select '75201:'||intake.street(a),n,a,'Dallas','TX','75201','+12145550100',
      'https://unrelated.invalid/','Private description',u,'official_community_website',current_date,
      'published leasing contact; not phone-confirmed'
    from (values ('10 Fact Street','A Grove','https://www.cortland.com/one'),
                 ('12 Fact Street','C Grove','https://dfw.greystar.com/two'),
                 ('14 Fact Street','Unmapped','https://other.invalid/greystar.com')) x(a,n,u);
    alter table intake.official_community_staging enable trigger classify_directory_source;
    insert into intake.independent_directory_release(site_key,batch)
      select site_key,'review' from intake.official_community_staging where property_name like '% Grove';
    insert into intake.directory_fact_evidence(site_key,fact,value,verification_url,access_review_url,verified_on,basis,decision_note)
      select s.site_key,f,v,'https://other.invalid/check','https://other.invalid/review',current_date,
        'independent_public_source','Independent test evidence'
      from intake.official_community_staging s cross join lateral
      (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v);
  `);
});
afterAll(async () => { await resetPgDatabaseForTests(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("matches each .com registrable domain, never a substring, path, credential or query", async () => {
  const pg = await getPgDatabase();
  const classify = async (url: string) =>
    (await pg.query<{tier: string | null}>("select intake.directory_source_tier($1) as tier", [url])).rows[0].tier;
  for (const [tier, list] of Object.entries(domains)) {
    for (const host of list.split(" ")) {
      expect(await classify(`https://${host}`)).toBe(tier);
      expect(await classify(`https://sub.www.${host.toUpperCase()}.:443/path?q=x#y`)).toBe(tier);
    }
  }
  for (const host of ["notgreystar.com","greystar.com.other.com","greystar.com@other.com",
    "other.com/?u=greystar.com","other.com#greystar.com","greystar.com:99999","a..greystar.com"]) {
    expect(await classify("https://" + host)).toBeNull();
  }
});

it("backfills only policy fields, reports unmatched rows and keeps both tiers factual in the anon RPC", async () => {
  const pg = await getPgDatabase();
  const research = async () => (await pg.query(`select to_jsonb(s)-'source_tier'-'expression_blocked' as data
    from intake.official_community_staging s order by site_key`)).rows;
  const before = await research();
  for (let pass = 0; pass < 2; pass++) {
    const results = await pg.exec(script);
    expect(results[1].affectedRows).toBe(pass ? 0 : 3);
    expect(results[3].rows).toEqual([expect.objectContaining({property_name:"Unmapped"})]);
    expect(await research()).toEqual(before);
  }
  expect((await pg.query("select source_tier,expression_blocked from intake.official_community_staging order by property_name")).rows)
    .toEqual([{source_tier:"A",expression_blocked:true},{source_tier:"C",expression_blocked:true},
      {source_tier:null,expression_blocked:true}]);
  const read = () => withAnonDb(async tx => (await tx.query("select public.apartment_directory('Grove',1) as d")).rows[0].d);
  expect(await read()).toEqual({total:2,rows:["A","C"].map((tier,i)=>({
    name:tier+" Grove",street:(10+i*2)+" Fact Street",city:"Dallas",zip:"75201",
    classification:"directory_listed",source:"independent",
  }))});
  const html = renderToStaticMarkup(await Communities({ searchParams: Promise.resolve({ q: "Grove" }) }));
  expect(html).toContain("A Grove");
  expect(html).toContain("C Grove");
  expect(html).not.toMatch(/Private description|greystar.com|cortland.com|expression_blocked|source_tier/);
  await pg.exec("update intake.official_community_staging set source_url='https://maac.com',expression_blocked=false where property_name='A Grove'");
  expect((await pg.query("select source_tier,expression_blocked from intake.official_community_staging where property_name='A Grove'")).rows[0])
    .toEqual({source_tier:"C",expression_blocked:true});
  await pg.exec("update intake.independent_directory_release set withheld_at=now()");
  expect(await read()).toEqual({total:0,rows:[]});
});

it("lets the staging owner run the trigger without granting application roles write or helper access", async () => {
  const pg = await getPgDatabase();
  const result = await pg.query(`
    select
      has_any_column_privilege(role_name, 'intake.official_community_staging', 'INSERT,UPDATE') as writes,
      has_function_privilege(role_name, 'intake.classify_directory_source()', 'EXECUTE') as trigger_exec,
      has_function_privilege(role_name, 'intake.directory_source_tier(text)', 'EXECUTE') as helper_exec
    from (values ('anon'), ('authenticated'), (current_user::text)) roles(role_name)`);
  expect(result.rows).toEqual([
    { writes: false, trigger_exec: false, helper_exec: false },
    { writes: false, trigger_exec: false, helper_exec: false },
    { writes: true, trigger_exec: true, helper_exec: true },
  ]);
});
