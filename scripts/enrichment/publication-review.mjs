// Generates a bounded, audited SQL review batch; never connects to a database.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const publicFacts=["name","street","city","zip"];
const allowed=new Set(["reviewed_no_conflicting_terms","independent_public_source","express_grant","restricted","needs_verification"]);
const href=v=>typeof v==="string"&&v.length<1000&&/^https:\/\/[A-Za-z0-9.-]+(?::443)?(?:\/[^\s<>]*)?$/.test(v)&&!v.includes("\\");
export function publicationReviewSql(batch,rows) {
 if(!/^[A-Za-z0-9_-]{1,80}$/.test(batch)||!Array.isArray(rows)||!rows.length||rows.length>200)throw Error("Invalid review batch");
 const seen=new Set();
 for(const r of rows){
   if(!r||typeof r.name!=="string"||r.name.length>150||typeof r.street!=="string"||r.street.length>200||
     !r.name.trim()||!r.street.trim()||typeof r.city!=="string"||!r.city.trim()||r.city.length>80||
     !/^7[56]\d{3}$/.test(r.zip)||!href(r.stage_source)||!r.facts||Object.keys(r.facts).length!==4||
     !publicFacts.every(f=>{const e=r.facts[f];return e&&href(e.verification_url)&&href(e.access_review_url)&&
       allowed.has(e.basis)&&/^\d{4}-\d{2}-\d{2}$/.test(e.verified_on)&&typeof e.decision_note==="string"&&
       e.decision_note.trim().length>=4&&e.decision_note.length<=1200;}))throw Error("Per-field evidence required");
   const k=JSON.stringify([r.zip,r.street,r.city,r.name]);if(seen.has(k))throw Error("Duplicate candidate");
   seen.add(k);
 }
 const payload=JSON.stringify(rows).replace(/\\/g,"\\\\").replace(/'/g,"''");
 return `with incoming as materialized (
   select * from jsonb_to_recordset(E'${payload}'::jsonb) i(name text,street text,city text,zip text,stage_source text,facts jsonb)
 ), matched as materialized (
   select i.*,s.site_key from incoming i join intake.official_community_staging s
   on s.site_key in (i.zip||':'||intake.street(i.street), i.zip||':'||intake.street_legacy(i.street)) and s.property_name=i.name
   and s.address=i.street and s.city=i.city and s.source_url=i.stage_source
 ), ready as materialized (
   select m.* from matched m
   where (select count(*) from matched)=(select count(*) from incoming)
 ), evidence as (
   insert into intake.directory_fact_evidence(site_key,fact,value,verification_url,access_review_url,verified_on,basis,decision_note)
   select r.site_key,v.fact,v.value,f.e->>'verification_url',f.e->>'access_review_url',
    (f.e->>'verified_on')::date,f.e->>'basis',f.e->>'decision_note'
   from ready r cross join lateral (values('name',r.name),('street',r.street),('city',r.city),('zip',r.zip)) v(fact,value)
   cross join lateral (select r.facts->v.fact e) f
   on conflict(site_key,fact) do nothing
   returning site_key,basis,verified_on
 ), good as (
   select site_key from evidence group by 1
   having count(*)=4 and bool_and(basis in ('reviewed_no_conflicting_terms','independent_public_source','express_grant') and verified_on<=current_date)
 ), release as (
   insert into intake.independent_directory_release(site_key,batch)
   select g.site_key,'${batch}' from good g
   on conflict do nothing
   returning site_key
 )
 select (select count(*) from incoming) submitted,(select count(*) from matched) matched,
 (select count(*) from evidence) facts_recorded,(select count(*) from release) released;
`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {batch,rows}=JSON.parse(readFileSync(process.argv[2],"utf8"));
  process.stdout.write(publicationReviewSql(batch,rows));
}
