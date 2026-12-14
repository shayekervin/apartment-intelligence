import {test} from "node:test";
import assert from "node:assert/strict";
import {robotsPolicy,collect} from "./live-collector.mjs";
const url="https://cortland.com/apartments/synthetic-test/";
const html='<script type="application/ld+json">'+JSON.stringify({"@type":"ApartmentComplex",name:"Synthetic Court",address:{streetAddress:"123 Test St",addressLocality:"Dallas",addressRegion:"TX",postalCode:"75201"},telephone:"214-555-0100"})+'</script>';
const resp=(body,type,status=200)=>new Response(body,{status,headers:{"content-type":type}});
const options=(request)=>({request,sleep:async()=>{},checkedOn:"2026-12-13"});
test("disallow and crawl delay",()=>{const p=robotsPolicy("User-agent: *\nDisallow: /private*\nCrawl-delay: 5");assert.equal(p.delay,5000);assert.equal(p.allows("/private/foo"),false);assert.equal(p.allows("/public"),true);});
test("unusable robots fails closed",()=>assert.equal(robotsPolicy("<html>blocked</html>"),null));
test("successful bounded collection",async()=>{let n=0;const out=await collect([url,url],options(async()=>++n===1?resp("User-agent: *\nDisallow:","text/plain"):resp(html,"text/html")));assert.equal(out.requests,2);assert.equal(out.records.length,1);assert.equal(out.records[0].review_status,"held");});
test("robots blocks page",async()=>{const out=await collect([url],options(async()=>resp("User-agent: *\nDisallow: /apartments/","text/plain")));assert.equal(out.requests,1);assert.equal(out.records.length,0);});
test("rate limit stops host",async()=>{let n=0;const out=await collect([url,url+"other"],options(async()=>++n===1?resp("User-agent: *","text/plain"):resp("stop","text/html",429)));assert.equal(out.requests,2);assert.equal(out.records.length,0);});
test("redirect not followed",async()=>{const out=await collect([url],options(async()=>resp("redirect","text/plain",302)));assert.equal(out.requests,1);assert.equal(out.records.length,0);});
test("external host rejected",async()=>{const out=await collect(["https://example.com/apartments/x"],options(async()=>{throw Error("must not fetch");}));assert.equal(out.requests,0);});
test("maximum batch enforced",async()=>assert.rejects(()=>collect(Array(11).fill(url),options(async()=>{throw Error("must not fetch");}))));
test("unrelated named crawler group does not block our identified agent",()=>{
 const p=robotsPolicy("User-agent: OtherBot\nDisallow: /\nUser-agent: *\nDisallow: /private\nUser-agent: ApartmentIntelligenceResearch\nDisallow: /licensed");
 assert.equal(p.allows("/apartments/a"),true);
 assert.equal(p.allows("/private"),false);
 assert.equal(p.allows("/licensed"),false);
});
test("mislabeled robots text may be read but an HTML challenge stays blocked",async()=>{
 let n=0;const out=await collect([url],options(async()=>{n++;return resp("<html>verify</html>","text/html");}));
 assert.equal(n,1);assert.equal(out.review[0].reason,"robots-unusable");
});
test("RPM directory uses only complete in-region operator cards", async()=>{
 const source="https://rpmliving.com/cities/dallas-texas/";
 const card=(city,zip)=>`<div class="property-listings-single"><div class="property-title">Synthetic Court</div><div class="address-icon">123 Test St,<br> ${city}, Texas ${zip}</div><div class="phone-icon">214-555-0100</div><a href="https://synthetic.example/?utm_source=test"><!-- icon -->Visit Website</a></div>`;
 let n=0;
 const out=await collect([source],options(async()=>++n===1?resp("User-agent: *","text/plain"):resp(card("Dallas","75201")+card("Tyler","75703"),"text/html")));
 assert.equal(out.records.length,1);
 assert.equal(out.records[0].website_url,"https://synthetic.example/");
 assert.equal(out.records[0].operator_brand,"RPM Living");
 assert.equal(out.review.length,1);
});
test("staging export rejects unchecked providers and escapes data as one literal",async()=>{
 const {stagingSql}=await import("./staging-sql.mjs");
 let i=0;
 const {records}=await collect([url],options(async()=>++i===1?resp("User-agent: *","text/plain"):resp(html.replace("Synthetic Court","O'Court"),"text/html")));
 const sql=stagingSql(records);
 assert.match(sql,/O''Court/);
 assert.match(sql,/insert into intake\.official_community_staging/);
 assert.throws(()=>stagingSql(records.map(x=>({...x,source_url:"https://rentcast.io/apartments/example/"}))));
});
test("a moved property is held without following it or disrupting other allowed properties",async()=>{
 let n=0;
 const out=await collect([url,url+"other"],options(async()=>++n===1?resp("User-agent: *","text/plain"):n===2?resp("moved","text/html",301):resp(html,"text/html")));
 assert.equal(n,3);
 assert.equal(out.review[0].reason,"http-301");
 assert.equal(out.records.length,1);
});
test("staging accepts a named Knightvest detail URL, not the index or other operators",async()=>{
 const {stagingSql}=await import("./staging-sql.mjs");
 const record={source_url:"https://knightvestresidential.com/communities/example/",property_name:"Example",address:"123 Test St",city:"Dallas",state:"TX",postal_code:"75201",phone:"+12145550100",website_url:"https://example.com/",operator_brand:"Knightvest Residential",source_type:"official_community_website",checked_on:"2026-12-13",phone_type:"published leasing contact; not phone-confirmed",review_status:"held"};
 assert.match(stagingSql([record]),/Knightvest Residential/);
 assert.throws(()=>stagingSql([{...record,source_url:"https://knightvestresidential.com/communities/"}]),/unverified/);
 assert.throws(()=>stagingSql([{...record,operator_brand:"Different Company"}]),/unverified/);
});
