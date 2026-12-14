import {test} from "node:test";
import assert from "node:assert/strict";
import {safeUrl,discover,extract} from "./official-web.mjs";
function testCases(){
const rules=[{host:"example.com",prefix:"/communities/"}], url="https://example.com/communities/test", date="2026-12-13";
const fixture={ "@type":"ApartmentComplex",name:"Synthetic Court",address:{"@type":"PostalAddress",streetAddress:"123 Test St",addressLocality:"Dallas",addressRegion:"TX",postalCode:"75201",addressCountry:"US"},telephone:"(214) 555-0100"};
const html=x=>`<script type="application/ld+json">${JSON.stringify(x)}</script>`;
return [
["valid",extract(html(fixture),url,rules,date).record?.phone==="+12145550100"],
["no external url",extract(html(fixture),"https://example.com.evil.test/communities/test",rules,date).reason==="invalid-source"],
["no traversal",safeUrl("https://example.com/communities/../private",rules)===null],
["unit held out",extract(html({...fixture,address:{...fixture.address,streetAddress:"123 Test St Apt 3"}}),url,rules,date).reason==="no-structured-community"],
["ambiguous",extract(html([fixture,{...fixture,name:"Other"}]),url,rules,date).reason==="ambiguous-community"],
["dedup",!!extract(html([fixture,fixture]),url,rules,date).record],
["wrong state",extract(html({...fixture,address:{...fixture.address,addressRegion:"OK"}}),url,rules,date).reason==="no-structured-community"],
["organization ignored",extract(html({...fixture,"@type":"Organization"}),url,rules,date).reason==="no-structured-community"],
["discovery",discover(`<urlset><loc>${url}</loc><loc>https://other.example/communities/a</loc><loc>${url}</loc></urlset>`,rules).length===1],
["no phone",extract(html({...fixture,telephone:undefined}),url,rules,date).record?.phone===null]
];}
for(const [name,pass] of testCases()) test(name,()=>assert.ok(pass));
