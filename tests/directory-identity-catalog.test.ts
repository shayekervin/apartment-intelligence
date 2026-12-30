import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";
import { withSystemActor } from "./helpers/system-fixtures";
import { listSharedPropertiesForAgent } from "@/lib/services/properties";
import { searchProperties } from "@/lib/services/ai-locator";
afterAll(resetPgDatabaseForTests);

it("imports only reviewed Dallas identities, retains provenance, and excludes research from matching and tours", async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  const db = await getPgDatabase();
  const uid = randomUUID();
  const key = "75201:801testst", invalid = "75201:803testst", collision = "75201:805testst", foreign = "76102:807testst";
  await db.query("insert into auth.users(id,email,encrypted_password) values($1,'research@example.invalid','x')", [uid]);
  await db.query("insert into intake.admins(user_id) values($1)", [uid]);
  await db.exec(`
    insert into intake.official_community_staging
      (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
    values ('${key}','Fictional Research Court','801 Test Street','Dallas','TX','75201','+12145550100',
            'https://test.invalid','Test','https://test.invalid/evidence','official_community_website',current_date,'published leasing contact; not phone-confirmed'),
           ('${invalid}','Fictional Held Court','803 Test Street','Dallas','TX','75201','+12145550100',
            'https://test.invalid','Test','https://test.invalid/evidence','official_community_website',current_date,'published leasing contact; not phone-confirmed'),
           ('${collision}','Fictional Collision Court','805 Test Street','Dallas','TX','75201','+12145550100',
            'https://test.invalid','Test','https://test.invalid/evidence','official_community_website',current_date,'published leasing contact; not phone-confirmed'),
           ('${foreign}','Fictional Other City','807 Test Street','Fort Worth','TX','76102','+12145550100',
            'https://test.invalid','Test','https://test.invalid/evidence','official_community_website',current_date,'published leasing contact; not phone-confirmed');
    insert into intake.independent_directory_release(site_key,batch)
      select site_key,'synthetic-test' from intake.official_community_staging where site_key in ('${key}','${invalid}','${collision}','${foreign}');
    insert into intake.directory_fact_evidence(site_key,fact,value,verification_url,access_review_url,verified_on,basis,decision_note)
      select s.site_key,f,v,'https://test.invalid/evidence','https://test.invalid/review',current_date,
        case when s.site_key='${invalid}' and f='zip' then 'restricted' else 'express_grant' end,'Synthetic test only'
      from intake.official_community_staging s cross join lateral(values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v)
      where s.site_key in ('${key}','${invalid}','${collision}','${foreign}');
    insert into public.properties(property_name,slug,address,city,state,postal_code)
      values('Fictional Existing','fictional-existing','805 Test St','Dallas','TX','75201');
  `);
  const run = async (keys: string[]) => (await db.query<{result:{imported:{site_key:string;property_id:string}[];retained:{site_key:string;property_id:string}[]}}>(
    "select intake.import_directory_identities($1::text[]) result",[keys])).rows[0].result;
  await expect(withAnonDb(tx=>tx.query("select intake.import_directory_identities($1::text[])",[[key]]))).rejects.toThrow();
  await expect(withTenantDb(uid,tx=>tx.query("select intake.import_directory_identities($1::text[])",[[key]]))).rejects.toThrow();
  await expect(run([key,key])).rejects.toThrow(/distinct/);
  await expect(run([key,invalid])).rejects.toThrow();
  expect((await db.query("select id from public.properties where directory_site_key=$1",[key])).rows).toHaveLength(0);
  await expect(run([foreign])).rejects.toThrow();
  await expect(run([collision])).rejects.toThrow(/identity conflict/);
  const first = await run([key]);
  expect(first.imported).toHaveLength(1);
  const pid = first.imported[0].property_id;
  expect((await run([key])).retained[0].property_id).toBe(pid);
  const p = (await db.query<any>("select * from public.properties where id=$1",[pid])).rows[0];
  expect(p).toMatchObject({property_name:"Fictional Research Court",catalog_research_only:true,directory_site_key:key,website_url:null,phone:null,verified_at:null});
  const observation = (await db.query<any>("select * from public.fact_observation where community_id=$1",[pid])).rows;
  expect(observation).toHaveLength(1);
  expect(observation[0]).toMatchObject({field_group:"identity",source:"independent_directory",status:"confirmed",rights_snapshot:{scope:"identity_only",ai_match:false,leasing_authorization:false}});
  expect((await db.query("select id from public.floor_plans where property_id=$1",[pid])).rows).toHaveLength(0);
  expect((await db.query("select id from public.property_pricing where property_id=$1",[pid])).rows).toHaveLength(0);
  expect((await listSharedPropertiesForAgent(uid,{search:"Fictional Research Court"}))[0]).toMatchObject({id:pid,catalog_research_only:true,effective_verification_status:"NEEDS_CONFIRMATION",min_rent:null,max_rent:null});
  const criteria = {preferred_cities:["Dallas"],preferred_neighborhoods:[],commute_destination:null,maximum_commute_minutes:null,budget_min:null,budget_max:1500,bedroom_count:1,bathroom_count:1,amenities:[],pet_requirements:null,parking_requirements:null,lifestyle_preferences:null,move_in_date:null,additional_requirements:null};
  expect((await searchProperties(criteria)).find(x=>x.id===pid)).toBeUndefined();
  // Even a later checked plan does not bypass explicit research-only promotion.
  const verify = {op:"verify",site:key,name:p.property_name,street:p.address,confirmed:true,layout:"A1",beds:1,baths:1,rent:1400,reference:"synthetic authorization test",expiry:new Date(Date.now()+86400000).toISOString()};
  const actual = await withSystemActor(uid,async tx=>(await tx.query<{v:{property:string}}>("select public.inventory_review($1::jsonb) v",[JSON.stringify(verify)])).rows[0].v);
  expect(actual.property).toBe(pid);
  expect((await searchProperties(criteria)).find(x=>x.id===pid)).toBeUndefined();
  expect((await db.query("select * from intake.current_checks where property_id=$1",[pid])).rows).toHaveLength(0);
  await expect(db.query("insert into public.matches(search_id,property_id,match_score,verification_status) values($1,$2,0,'NEEDS_CONFIRMATION')",[randomUUID(),pid])).rejects.toThrow(/Research-only community/);
  await expect(db.query("insert into public.tours(agent_id,client_id,property_id,scheduled_at,status,passport_token) values($1,$2,$3,now(),'CONFIRMED',$4)",[randomUUID(),randomUUID(),pid,randomUUID()])).rejects.toThrow(/Research-only community/);
  await expect(db.query("insert into public.comparison_properties(comparison_id,property_id,display_order) values($1,$2,0)",[randomUUID(),pid])).rejects.toThrow(/Research-only community/);
  const anonymousVisible = async()=> (await withAnonDb(tx=>tx.query("select id from public.properties where id=$1",[pid]))).rows.length;
  expect(await anonymousVisible()).toBe(1);
  // Withholding removes visibility of both identity and its child rows.
  await db.query("update intake.independent_directory_release set withheld_at=now() where site_key=$1",[key]);
  expect(await anonymousVisible()).toBe(0);
  expect((await listSharedPropertiesForAgent(uid,{search:"Fictional Research Court"}))).toHaveLength(0);
  expect((await withTenantDb(uid,tx=>tx.query("select id from public.floor_plans where property_id=$1",[pid]))).rows).toHaveLength(0);
  await expect(run([key])).rejects.toThrow();
  const rollback = fs.readdirSync("supabase/rollbacks").find(f=>f.endsWith("_directory_identity_catalog.sql"));
  expect(rollback).toBeDefined();
  await expect(db.transaction(tx=>tx.exec(fs.readFileSync(path.join("supabase/rollbacks",rollback!),"utf8")))).rejects.toThrow(/Directory identities are present/);
  expect((await db.query("select id from public.properties where id=$1",[pid])).rows).toHaveLength(1);
});
