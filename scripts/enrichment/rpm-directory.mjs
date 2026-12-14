// The operator's public DFW page embeds discrete property cards with their
// published leasing contacts. No third-party URLs are requested by this adapter.
export const rpmDirectory = "https://rpmliving.com/cities/dallas-texas/";
const dfw = new Set(("addison|allen|anna|arlington|aubrey|balch springs|bedford|benbrook|carrollton|celina|coppell|dallas|denton|desoto|euless|farmers branch|flower mound|fort worth|frisco|garland|grand prairie|grapevine|haltom city|highland village|irving|lewisville|mansfield|mckinney|melissa|mesquite|north richland hills|northlake|plano|prosper|richardson|rockwall|rowlett|sachse|saginaw|terrell|the colony|wylie").split("|"));
const clean = s => s.trim().replace(/\s+/g," ").replace(/&(?:amp|quot|apos|#39|nbsp);/gi,x=>({"&amp;":"&","&quot;":'"',"&apos;":"'","&#39;":"'","&nbsp;":" "})[x.toLowerCase()]);
const plain = s => clean(s.replace(/<br\s*\/?>/gi," ").replace(/<[^>]*>/g,""));
export function isDfwCity(city){return typeof city==="string" && dfw.has(city.toLowerCase());}
export function officialWebsite(link){
 if(!link)return null;
 try{
  const u=new URL(clean(link));
  if(u.protocol!=="https:" || u.username || u.password || u.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(u.hostname))return null;
  for(const k of [...u.searchParams.keys()])if(/^utm_|^rcstdid$/i.test(k))u.searchParams.delete(k);
  u.hash="";return u.href;
 }catch{return null;}
}
export function parseRpmDirectory(html, source, checkedOn){
 if(source!==rpmDirectory || typeof html!=="string" || html.length>2000000 || !/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)) return {records:[],review:[{reason:"invalid-directory-source"}]};
 const cards=html.replace(/<!--[\s\S]*?-->/g,"").split(/<div\b[^>]*\bclass=["']property-listings-single["'][^>]*>/i).slice(1);
 const records=[],review=[];
 for(const card of cards){
  const read=(c)=>plain(card.match(new RegExp('<div\\b[^>]*class=["\']'+c+'["\'][^>]*>([\\s\\S]*?)<\\/div>','i'))?.[1]??"");
  const name=read("property-title"), address=read("address-icon"), raw=read("phone-icon").replace(/\D/g,"");
  const match=address.match(/^([0-9]+\s+[^,]+),\s*([^,]+),\s*(?:TX|Texas)\s+(\d{5})$/i);
  const link=[...card.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>\s*Visit Website\s*<\/a>/gi)][0]?.[1];
  const city=match?.[2].trim().replace(/^Forth Worth$/i,"Fort Worth").replace(/^Las Colinas$/i,"Irving");
  const website=officialWebsite(link);
  if(!match||!isDfwCity(city)||!/^7[56]\d{3}$/.test(match[3])||!name||name.length>150||!website||!/^1?[2-9]\d{2}[2-9]\d{6}$/.test(raw)||/\b(apt|unit|suite|ste)\.?\s+\w+$|#/i.test(match[1])){
    review.push({reason:"outside-dfw-or-incomplete-official-card"});continue;
  }
  records.push({property_name:name,address:match[1].trim(),city,state:"TX",postal_code:match[3],phone:"+1"+raw.slice(-10),website_url:website,operator_brand:"RPM Living",source_url:source,source_type:"official_operator_directory",checked_on:checkedOn,phone_type:"published leasing contact; not phone-confirmed",review_status:"held"});
 }
 return {records,review};
}
