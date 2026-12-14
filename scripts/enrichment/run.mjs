import {readFileSync,statSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {discover,extract} from "./official-web.mjs";

const manifestPath=process.argv[2];
if(!manifestPath) throw Error("Usage: node scripts/enrichment/run.mjs <manifest.json>");
function readBounded(path,max=2_000_000){
  if(!statSync(path).isFile() || statSync(path).size>max) throw Error("Snapshot too large or not a file");
  return readFileSync(path,"utf8");
}
const base=dirname(resolve(manifestPath));
const m=JSON.parse(readBounded(manifestPath,200_000));
if(!Array.isArray(m.rules) || !m.rules.length || m.rules.length>30 ||
   !Array.isArray(m.pages) || m.pages.length>100 ||
   !Array.isArray(m.sitemaps??[]) || (m.sitemaps??[]).length>10 ||
   !/^\d{4}-\d{2}-\d{2}$/.test(m.checked_on??"")) throw Error("Invalid manifest");
const urls=new Set(),records=[],review=[];
for(const file of m.sitemaps??[]){
  for(const url of discover(readBounded(resolve(base,file)),m.rules)) {
    if(urls.size<100) urls.add(url);
  }
}
const seen=new Set();
for(const page of m.pages){
  if(seen.has(page.url)) continue;
  seen.add(page.url);
  if(page.approved!==true){review.push({url:page.url,reason:"source-not-approved"});continue;}
  try{
    const r=extract(readBounded(resolve(base,page.file)),page.url,m.rules,m.checked_on);
    if(r.record) records.push(r.record); else review.push({url:page.url,reason:r.reason});
  }catch{review.push({url:page.url,reason:"snapshot-unreadable"});}
}
const groups=new Map();
for(const r of records){
  const key=[r.postal_code,r.address.toLowerCase().replace(/[^a-z0-9]/g,"")].join(":");
  groups.set(key,[...(groups.get(key)??[]),r]);
}
const held=[];
for(const group of groups.values()){
  if(group.length>1){for(const r of group) review.push({url:r.source_url,reason:"possible-duplicate-site"});}
  else held.push(group[0]);
}
process.stdout.write(JSON.stringify({scope:"offline official-site research; review only",discovered_urls:[...urls],records:held,review},null,2)+"\n");
