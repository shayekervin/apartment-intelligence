// Offline: prepare an insert-only batch for an authorized staging operator.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {rules} from "./live-collector.mjs";
import {safeUrl} from "./official-web.mjs";
import {isDfwCity,officialWebsite,rpmDirectory} from "./rpm-directory.mjs";
const weidnerDirectory="https://www.weidner.com/tx/apartments";
const knightvestSource=/^https:\/\/knightvestresidential\.com\/communities\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/;
const operators={
 "knightvestresidential.com":"Knightvest Residential",
 "www.weidner.com":"Weidner Apartment Homes",
 "www.simpsonpropertygroup.com":"Simpson Housing","www.udr.com":"UDR","cortland.com":"Cortland","www.camdenliving.com":"Camden","www.amli.com":"AMLI Residential",
 "www.maac.com":"MAA","www.greystar.com":"Greystar","www.willowbridgepc.com":"Willow Bridge Property Company",
 "rpmliving.com":"RPM Living","www.gables.com":"Gables Residential","bellpartnersinc.com":"Bell Partners","livebh.com":"BH Management","www.zrsapartments.com":"ZRS Management",
};
const cols="property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type,review_status";
const spec="property_name text,address text,city text,state text,postal_code text,phone text,website_url text,operator_brand text,source_url text,source_type text,checked_on date,phone_type text,review_status text";
export function stagingSql(records){
 if(!Array.isArray(records)||records.length>200)throw Error("Expected a bounded batch of up to 200 records");
 for(const r of records){
  const origin=r?.source_url===weidnerDirectory?weidnerDirectory:
    typeof r?.source_url==="string"&&knightvestSource.test(r.source_url)?r.source_url:safeUrl(r?.source_url,rules);
  if(!origin || !r.phone || !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(r.phone) || r.state!=="TX" ||
     !isDfwCity(r.city) || !/^7[56]\d{3}$/.test(r.postal_code) ||
     !officialWebsite(r.website_url) || r.operator_brand!==operators[new URL(origin).hostname] ||
     r.source_type!==([rpmDirectory,weidnerDirectory,"https://www.zrsapartments.com/texas/dallas/","https://www.zrsapartments.com/texas/fort-worth/"].includes(origin)?"official_operator_directory":"official_community_website") ||
     r.review_status!=="held" || !/^\d{4}-\d{2}-\d{2}$/.test(r.checked_on)){
    throw Error("An unverified row was supplied; no SQL emitted");
  }
 }
 // Escape arbitrary source strings in a PostgreSQL E literal; do not
 // interpolate a source value into identifiers or executable SQL clauses.
 const payload=JSON.stringify(records).replace(/\\/g,"\\\\").replace(/'/g,"''");
 return `with checked as (
 select x.*,postal_code||':'||intake.street(address) as site_key,lower(city)||':'||intake.key(property_name) as city_name
 from jsonb_to_recordset(E'${payload}'::jsonb) as x(${spec})
), distinct_rows as (
 select distinct on(site_key,city_name,operator_brand,address,phone,website_url)
 * from checked order by site_key,city_name,operator_brand,address,phone,website_url,checked_on desc,source_url
), examined as (
 select *,count(*) over(partition by site_key) as same_site,count(*) over(partition by city_name) as same_name from distinct_rows
), accepted as (
 select e.* from examined e where same_site=1 and same_name=1
 and not exists (select from intake.official_community_staging s where s.site_key=e.site_key
  or (lower(s.city)||':'||intake.key(s.property_name))=e.city_name)
), saved as (
 insert into intake.official_community_staging(site_key,${cols})
 select site_key,${cols} from accepted on conflict do nothing returning operator_brand
)
select (select count(*) from checked) candidates,
 (select count(*) from examined where same_site>1 or same_name>1) ambiguous,
 (select count(*) from accepted) eligible, (select count(*) from saved) inserted,
 (select jsonb_object_agg(operator_brand,n) from (select operator_brand,count(*) n from saved group by 1) per_operator) operators;
`;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const records=process.argv.slice(2).flatMap(p=>JSON.parse(readFileSync(p,"utf8")).records);
 process.stdout.write(stagingSql(records));
}
