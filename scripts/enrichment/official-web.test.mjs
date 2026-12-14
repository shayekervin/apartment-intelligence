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
test("Cortland's specific rendered postal code supplements its JSON-LD",()=>{
 const url="https://cortland.com/apartments/example/";
 const a={streetAddress:"123 Test St",addressLocality:"Dallas",addressRegion:"TX"};
 const html='<a class="footer__contact-text" data-property-zip="75201"></a><a href="tel:2145550100"></a><script type="application/ld+json">'+JSON.stringify({"@type":"ApartmentComplex",name:"Example",address:a})+'</script>';
 const out=extract(html,url,[{host:"cortland.com",prefix:"/apartments/"}],"2026-12-13");
 assert.equal(out.record?.postal_code,"75201");
 assert.equal(out.record?.phone,"+12145550100");
});
test("Willow Bridge requires matching first-party contact fields",()=>{
 const url="https://www.willowbridgepc.com/properties/example/";
 const html=`<title>Willow Bridge - Properties - Example</title><a title='Address Link' href='https://www.google.com/maps/?destination=Example,123+Test+St,Dallas,TX+75201'></a><a title='Visit Website' href='https://example.com/'></a><a title='Phone Number' href='tel:2145550100'></a>`;
 const out=extract(html,url,[{host:"www.willowbridgepc.com",prefix:"/properties/"}],"2026-12-13");
 assert.equal(out.record?.operator_brand,"Willow Bridge Property Company");
 assert.equal(out.record?.address,"123 Test St");
});
test("UDR accepts nested first-party property details only on a property page",()=>{
 const host="www.udr.com", prefix="/dallas-apartments/", url="https://"+host+prefix+"addison/example/";
 const item={"@type":"ApartmentComplex",name:"Example",address:{streetAddress:"123 Example Rd",addressLocality:"Addison",addressRegion:"TX",postalCode:"75001"},telephone:"(214) 555-0100"};
 const html='<script type="application/ld+json">'+JSON.stringify({"@type":["Product","RealEstateListing"],mainEntity:item})+'</script>';
 const rules=[{host,prefix}], date="2026-12-13";
 assert.equal(extract(html,url,rules,date).record?.operator_brand,"UDR");
 assert.equal(extract(html,"https://"+host+prefix,rules,date).record,undefined);
 assert.equal(extract(html,url+"apartments-pricing/",rules,date).record,undefined);
});
test("Simpson requires the exact property identity and a matching public leasing phone",()=>{
 const host="www.simpsonpropertygroup.com",prefix="/apartments/", url="https://"+host+prefix+"dallas-texas/example";
 const json=JSON.stringify({"@type":"ApartmentComplex","@id":url,name:"Example",address:{streetAddress:"123 Example Rd",addressLocality:"Dallas",addressRegion:"TX",postalCode:"75201"},telephone:"(214) 555-0100"});
 const f=(phone,u=url)=>extract('<script type="application/ld+json">'+json+'</script><a href="tel:'+phone+'"></a>',u,[{host,prefix}],"2026-12-13");
 assert.equal(f("12145550100").record?.operator_brand,"Simpson Housing");
 assert.equal(f("12145550101").record,undefined);
 assert.equal(f("12145550100",url+"-wrong").record,undefined);
});
