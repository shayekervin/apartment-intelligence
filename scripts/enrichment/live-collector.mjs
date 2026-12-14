import {rpmDirectory,parseRpmDirectory} from "./rpm-directory.mjs";
import {safeUrl,extract,pageByteLimit} from "./official-web.mjs";

export const rules=[
  {host:"www.simpsonpropertygroup.com",prefix:"/apartments/"},
  {host:"www.udr.com",prefix:"/dallas-apartments/"},
  {host:"cortland.com",prefix:"/apartments/"},
  ...["dallas","addison","fort-worth","plano","richardson","frisco","irving","lewisville","carrollton","mckinney","flower-mound","grapevine","euless","arlington","allen"].map(city=>({host:"www.camdenliving.com",prefix:`/apartments/${city}-tx/`})),
  {host:"www.amli.com",prefix:"/apartments/dallas/"},
  {host:"www.greystar.com",prefix:"/properties/"},
  {host:"www.maac.com",prefix:"/texas/dallas/"},
  {host:"www.willowbridgepc.com",prefix:"/properties/"},
  {host:"rpmliving.com",prefix:"/cities/"},
  {host:"www.gables.com",prefix:"/community/"},
  {host:"bellpartnersinc.com",prefix:"/properties/"},
  {host:"livebh.com",prefix:"/apartments/"},
  {host:"www.zrsapartments.com",prefix:"/texas/dallas/"},
  {host:"www.zrsapartments.com",prefix:"/texas/fort-worth/"},
  {host:"www.camdenliving.com",prefix:"/homes-for-rent/"}
];
export const agent="ApartmentIntelligenceResearch/1.0";
// Apply wildcard and our own agent groups. Keep the stricter behavior of
// honoring every applicable Disallow (never override it with Allow).
export function robotsPolicy(body){
  if(typeof body!=="string" || /<html|<!doctype/i.test(body)) return null;
  const blocked=[];let delay=3000, agents=[], directives=false, sawAgent=false;
  const product=agent.split("/")[0].toLowerCase();
  for(const raw of body.split(/\r?\n/)){
    const clean=raw.split("#")[0].replace(/^\uFEFF/,"").trim();if(!clean)continue;
    const m=clean.match(/^([a-z-]+)\s*:\s*(.*)$/i);if(!m)return null;
    const key=m[1].toLowerCase(),v=m[2].trim();
    if(key==="user-agent"){
      if(!v)return null;
      if(directives)agents=[];
      directives=false;
      agents.push(v.toLowerCase());sawAgent=true;
      continue;
    }
    if(!["allow","disallow","crawl-delay","request-rate"].includes(key))continue;
    if(!agents.length)return null;
    directives=true;
    if(!agents.some(a=>a==="*" || product.startsWith(a)))continue;
    if(key==="disallow" && v){
      if(!v.startsWith("/") || /[%\\]/.test(v))return null;
      const escaped=v.replace(/[^a-zA-Z0-9/_$* -]/g,c=>"\\"+c).replace(/\*/g,".*");
      blocked.push(new RegExp("^"+escaped.replace(/\$(?!$)/g,"\\$")));
    }
    if(key==="crawl-delay"){
      const n=Number(v);if(!Number.isFinite(n)||n<0||n>60)return null;
      delay=Math.max(delay,n*1000);
    }
    if(key==="request-rate")return null;
  }
  if(!sawAgent)return null;
  return {delay,allows:path=>!blocked.some(r=>r.test(path))};
}

export async function collect(urls,{request=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms)),checkedOn=new Date().toISOString().slice(0,10)}={}){
  if(!Array.isArray(urls)||urls.length>10)throw Error("Maximum 10 community URLs per run");
  const records=[],review=[],hosts=new Map(),seen=new Set();
  let requests=0;
  async function read(url,kind){
    requests++;
    const r=await request(url,{method:"GET",redirect:"manual",cache:"no-store",headers:{"User-Agent":agent,"Accept":kind==="robots"?"text/plain":"text/html"},signal:AbortSignal.timeout(12000)});
    if(r.status!==200)throw Error("http-"+r.status);
    const type=r.headers.get("content-type")??"";
    if(!(kind==="robots"?/^text\/(?:plain|html)\b/i:/^text\/html\b/i).test(type))throw Error("unexpected-content-type");
    const max=kind==="robots"?256000:pageByteLimit(url);
    const reader=r.body?.getReader();if(!reader)throw Error("missing-body");
    const decoder=new TextDecoder();let size=0,body="";
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error("response-too-large");body+=decoder.decode(value,{stream:true});}return body+decoder.decode();}
    finally{await reader.cancel().catch(()=>{});}
  }
  for(const input of urls){
    const url=safeUrl(input,rules);
    if(!url){review.push({reason:"outside-approved-scope"});continue;}
    if(seen.has(url))continue;seen.add(url);
    const u=new URL(url);
    try{
      if(!hosts.has(u.hostname)){
        hosts.set(u.hostname,null);
        const policy=robotsPolicy(await read(u.origin+"/robots.txt","robots"));
        if(!policy)throw Error("robots-unusable");
        hosts.set(u.hostname,policy);
      }
      const policy=hosts.get(u.hostname);
      if(!policy || !policy.allows(u.pathname)){review.push({url,reason:"robots-blocked-or-unavailable"});continue;}
      await sleep(policy.delay);
      const html=await read(url,"page");
      if(/<title>\s*(?:just a moment|access denied|attention required|verify (?:you are|that you are) human)/i.test(html)){
        hosts.set(u.hostname,null);
        review.push({url,reason:"access-challenge"});
        continue;
      }
      if(url===rpmDirectory){
        const out=parseRpmDirectory(html,url,checkedOn);
        records.push(...out.records);
        review.push(...out.review.map(r=>({...r,url})));
        continue;
      }
      const result=extract(html,url,rules,checkedOn);
      if(result.record)records.push(result.record);else review.push({url,reason:result.reason});
    }catch(e){
      // A missing/redirected detail is held without visiting its destination.
      // Only an already approved host may continue to other independent URLs.
      if(!hosts.get(u.hostname) || !/^http-(?:30[12378]|404|410)$/.test(e.message))hosts.set(u.hostname,null);
      review.push({url,reason:/^(?:http-\d+|robots-unusable|unexpected-content-type|response-too-large)$/.test(e.message)?e.message:(e.cause?.code ? `transport-${e.cause.code}` : "host-stopped")});
    }
  }
  // Do not release duplicate sites, even if the pages are from approved hosts.
  const groups=new Map();
  for(const r of records){const key=r.postal_code+":"+r.address.toLowerCase().replace(/[^a-z0-9]/g,"");groups.set(key,[...(groups.get(key)??[]),r]);}
  const held=[];
  for(const g of groups.values()){if(g.length===1)held.push(g[0]);else for(const r of g)review.push({url:r.source_url,reason:"possible-duplicate-site"});}
  return {requests,records:held,review,scope:"private review only; no database writes"};
}
