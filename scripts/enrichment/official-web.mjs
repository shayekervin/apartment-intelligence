export function safeUrl(value, rules) {
  if(typeof value!=="string" || value.length>1000) return null;
  const m=value.match(/^https:\/\/([a-z0-9.-]+)(\/[a-zA-Z0-9/_~.-]*)$/);
  if(!m || m[2].split("/").some(s=>s==="."||s==="..") || m[2].includes("//")) return null;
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

export function extract(html,url,rules,checkedOn) {
  const source=safeUrl(url,rules);
  if(!source || typeof html!=="string" || html.length>2_000_000 || !/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)) return {reason:"invalid-source"};
  const clean=(v,max)=>typeof v==="string" && v.trim().length<=max && !/[<>{}\r\n]/.test(v) ? v.trim() : "";
  const candidates=[];
  function walk(node,depth=0){
    if(depth>12 || !node || typeof node!=="object") return;
    if(Array.isArray(node)){for(const item of node) walk(item,depth+1);return;}
    const types=[node["@type"]].flat();
    if(types.includes("ApartmentComplex")){
      const a=node.address;
      if(!a || typeof a!=="object" || Array.isArray(a)) return;
      const name=clean(node.name,150),address=clean(a.streetAddress,200),city=clean(a.addressLocality,80),zip=clean(a.postalCode,10).match(/^\d{5}(?:-\d{4})?$/)?.[0]?.slice(0,5);
      if(!name || !/^[0-9]+\s+\S/.test(address) || /(?:#|\b(?:apt|unit|suite|ste)\.?\s+\w+|\s-\s*\w+$)/i.test(address) || !city || !zip || !/^(TX|Texas)$/i.test(clean(a.addressRegion,30)) || !/^7[56]\d{3}$/.test(zip)) return;
      const country=typeof a.addressCountry==="object"?a.addressCountry?.name:a.addressCountry;
      if(country && !/^(US|USA|United States(?: of America)?)$/i.test(String(country)))return;
      const raw=clean(node.telephone,40).replace(/[^\d]/g,"");
      const phone=/^1?[2-9]\d{2}[2-9]\d{6}$/.test(raw)?"+1"+raw.slice(-10):null;
      candidates.push({property_name:name,address,city,state:"TX",postal_code:zip,phone,website_url:source,operator_brand:null,source_url:source,source_type:"official_community_website",checked_on:checkedOn,phone_type:phone?"published leasing contact; not phone-confirmed":null,review_status:"held"});
    }
    for(const item of Object.values(node)) if(typeof item==="object") walk(item,depth+1);
  }
  for(const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    let parsed;try{parsed=JSON.parse(m[1]);}catch{continue;}walk(parsed);
  }
  const unique=[...new Map(candidates.map(c=>[JSON.stringify(c),c])).values()];
  return unique.length===1?{record:unique[0]}:{reason:unique.length?"ambiguous-community":"no-structured-community"};
}
