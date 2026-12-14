import {isDfwCity,officialWebsite} from "./rpm-directory.mjs";
export function safeUrl(value, rules) {
  if(typeof value!=="string" || value.length>1000) return null;
  const m=value.match(/^https:\/\/([a-z0-9.-]+)(\/[a-zA-Z0-9/_~.-]*)$/);
  if(!m || m[2].split("/").some(s=>s==="."||s==="..") || m[2].includes("//")) return null;
  if(m[1]==="www.greystar.com" && /^\/[a-z0-9-]+-tx\/p_\d+$/.test(m[2]) && rules.some(r=>r.host===m[1] && r.prefix==="/properties/"))return value;
  return rules.some(r=>m[1]===r.host && typeof r.prefix==="string" && r.prefix.startsWith("/") && r.prefix.endsWith("/") && m[2].startsWith(r.prefix))?value:null;
}

export function discover(xml,rules) {
  if(typeof xml!=="string" || xml.length>2_000_000) throw Error("Invalid sitemap snapshot");
  const out=new Set();
  for(const m of xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)){
    const u=safeUrl(m[1].trim(),rules);
    if(u && !/\.xml(?:\.gz)?$/i.test(u)) out.add(u);
    if(out.size>=100) break;
  }
  return [...out];
}

export const pageByteLimit=url=>new URL(url).hostname==="www.maac.com"?4000000:2000000;

export function extract(html,url,rules,checkedOn) {
  const source=safeUrl(url,rules);
  if(!source || typeof html!=="string" || html.length>pageByteLimit(source) || !/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)) return {reason:"invalid-source"};
  const clean=(v,max)=>typeof v==="string" && v.trim().length<=max && !/[<>{}\r\n]/.test(v) ? v.trim() : "";
  const candidates=[];
  const host=new URL(source).hostname;
  const brands={"www.simpsonpropertygroup.com":"Simpson Housing","www.udr.com":"UDR","cortland.com":"Cortland","www.camdenliving.com":"Camden","www.amli.com":"AMLI Residential","www.maac.com":"MAA","www.greystar.com":"Greystar","www.willowbridgepc.com":"Willow Bridge Property Company","www.gables.com":"Gables Residential","bellpartnersinc.com":"Bell Partners","livebh.com":"BH Management","www.zrsapartments.com":"ZRS Management"};
  const footerZip=host==="cortland.com"?html.match(/class=["']footer__contact-text["'][^>]*data-property-zip=["'](\d{5})["']/i)?.[1]:null;
  const phoneLinks=host==="cortland.com"?[...new Set([...html.matchAll(/href=["']tel:([0-9]{10})["']/gi)].map(m=>m[1]))]:[];
  if(host==="www.willowbridgepc.com"){
    const name=clean(html.match(/<title>Willow Bridge\s*-\s*Properties\s*-\s*([^<]+)<\/title>/i)?.[1],150).replace(/&amp;/g,"&").replace(/&#39;|&apos;/g,"'");
    const anchors=[...html.matchAll(/<a\b[^>]*>/gi)].map(m=>m[0]);
    const named=(title)=>anchors.filter(a=>(a.includes('title="'+title+'"')||a.includes("title='"+title+"'"))).map(a=>a.match(/\bhref=(["'])(.*?)\1/i)?.[2]).filter(Boolean);
    const maps=named("Address Link");
    const phones=[...new Set(named("Phone Number").map(x=>x.replace(/^tel:/,"").replace(/\D/g,"")))];
    const sites=[...new Set(named("Visit Website").map(officialWebsite).filter(Boolean))];
    // The manager's community page is itself an official destination. Do not
    // upgrade a third-party HTTP link or verify it using an unapproved request.
    const website=sites.length===1?sites[0]:source;
    let match;
    if(maps.length===1)try{
      const map=new URL(maps[0].replace(/&amp;/g,"&"));
      if(map.origin==="https://www.google.com")match=map.searchParams.get("destination").match(/^[^,]+,\s*(\d+\s+[^,]+),\s*([^,]+),\s*TX\s+(7[56]\d{3})$/i);
    }catch{}
    if(name && match && isDfwCity(match[2].trim()) && phones.length===1 && /^1?[2-9]\d{2}[2-9]\d{6}$/.test(phones[0]) && !/(?:#|\b(?:apt|unit|suite|ste)\.?\s+\w+|\s-\s*\w+$)/i.test(match[1])){
      return {record:{property_name:name,address:match[1].trim(),city:match[2].trim(),state:"TX",postal_code:match[3],phone:"+1"+phones[0].slice(-10),website_url:website,operator_brand:brands[host],source_url:source,source_type:"official_community_website",checked_on:checkedOn,phone_type:"published leasing contact; not phone-confirmed",review_status:"held"}};
    }
    return {reason:"incomplete-official-community-details"};
  }
  const maaVisible=host==="www.maac.com"?html.match(/<a\b[^>]*class="property-details__location-text"[^>]*>([^<]+)<\/a>/i)?.[1]?.match(/^([^,]+),\s*([^,]+),\s*TX$/i):null;
  const maaName=host==="www.maac.com"?clean(html.match(/<h1 class="property-hero__title"[^>]*>([^<]+)<\/h1>/i)?.[1],150):"";


  function walk(node,depth=0){
    if(depth>12 || !node || typeof node!=="object") return;
    if(Array.isArray(node)){for(const item of node) walk(item,depth+1);return;}
    const types=[node["@type"]].flat();
    if(types.includes("ApartmentComplex") || (host==="www.greystar.com" && types.includes("LodgingBusiness") && node.brand?.name==="Greystar" && source.endsWith("/p_"+node.identifier))){
      // UDR also embeds non-property structured objects on its detail pages.
      if(host==="www.udr.com" && !/^\/dallas-apartments\/[a-z0-9-]+\/[a-z0-9-]+\/$/.test(new URL(source).pathname))return;
      if(host==="www.simpsonpropertygroup.com" && (!/^\/apartments\/[a-z0-9-]+-texas\/[a-z0-9-]+$/.test(new URL(source).pathname) || node["@id"]!==source))return;
      const a=node.address;
      if(!a || typeof a!=="object" || Array.isArray(a)) return;
      const name=maaName||clean(node.name,150),address=clean(a.streetAddress,200),city=clean(maaVisible?.[2]??a.addressLocality,80),zip=clean(a.postalCode||footerZip,10).match(/^\d{5}(?:-\d{4})?$/)?.[0]?.slice(0,5);
      if((host==="www.maac.com" && (!maaName || maaVisible?.[1].trim()!==address)) || (brands[host]&&!isDfwCity(city)) || !name || !/^[0-9]+\s+\S/.test(address) || /(?:#|\b(?:apt|unit|suite|ste)\.?\s+\w+|\s-\s*\w+$)/i.test(address) || !city || !zip || !/^(TX|Texas)$/i.test(clean(a.addressRegion,30)) || !/^7[56]\d{3}$/.test(zip)) return;
      const country=typeof a.addressCountry==="object"?a.addressCountry?.name:a.addressCountry;
      if(country && !/^(US|USA|United States(?: of America)?)$/i.test(String(country)))return;
      const raw=clean(phoneLinks.length===1?phoneLinks[0]:node.telephone,40).replace(/[^\d]/g,"");
      if(host==="www.simpsonpropertygroup.com"){
        const visible=new Set([...html.matchAll(/href=["']tel:([^"']+)/gi)].map(m=>m[1].replace(/[^\d]/g,"").replace(/^1(?=\d{10}$)/,"")));
        if(![...visible].includes(raw.replace(/^1(?=\d{10}$)/,"")))return;
      }
      const phone=/^1?[2-9]\d{2}[2-9]\d{6}$/.test(raw)?"+1"+raw.slice(-10):null;
      candidates.push({property_name:name,address,city,state:"TX",postal_code:zip,phone,website_url:source,operator_brand:brands[host]??null,source_url:source,source_type:"official_community_website",checked_on:checkedOn,phone_type:phone?"published leasing contact; not phone-confirmed":null,review_status:"held"});
    }
    for(const item of Object.values(node)) if(typeof item==="object") walk(item,depth+1);
  }
  for(const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    let parsed;try{parsed=JSON.parse(m[1]);}catch{continue;}walk(parsed);
  }
  const unique=[...new Map(candidates.map(c=>[JSON.stringify(c),c])).values()];
  return unique.length===1?{record:unique[0]}:{reason:unique.length?"ambiguous-community":"no-structured-community"};
}
