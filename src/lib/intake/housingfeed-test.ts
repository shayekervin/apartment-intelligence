import { createHash } from "node:crypto";

export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const abbreviations: Record<string, string> = {
  street: "st", boulevard: "blvd", avenue: "ave", road: "rd", drive: "dr",
  lane: "ln", parkway: "pkwy", place: "pl", court: "ct", highway: "hwy",
  north: "n", south: "s", east: "e", west: "w", circle: "cir", trail: "trl",
};
type Listing = Record<string, unknown>;
const clean = (x: unknown) => typeof x === "string" ? x.trim() : "";
export function site(row: Listing) {
  const zip = String(row.zip ?? "").match(/^(\d{5})(?:-\d{4})?$/)?.[1];
  if (!zip || !/^(tx|texas)$/i.test(clean(row.state))) return null;
  const first = clean(row.address).split(",")[0];
  const street = (/^\d/.test(first) ? first : clean(row.street))
    .toLowerCase()
    .replace(/\s+(#|apt\.? |unit |suite |ste\.? ).*$/, "")
    .replace(/\b[a-z]+\b/g, x => Object.hasOwn(abbreviations,x) ? abbreviations[x] : x)
    .replace(/[^a-z0-9]/g, "");
  return /^\d+[a-z]/.test(street) ? zip + ":" + street : null;
}

// Project before leaving server memory. No unit numbers, contacts or listing IDs.
export function identity(row: Listing) {
  const id = site(row);
  const name = clean(row.property_name);
  const city = clean(row.city);
  const address = clean(row.address).split(",")[0];
  const street = (/^\d/.test(address) ? address : clean(row.street))
    .replace(/\s+(#|apt\.? |unit |suite |ste\.? ).*$/i,"").trim();
  if (!id || !city || city.length>80 || street.length>200 ||
      !/[a-z]/i.test(name) || name.length>150 || /https?:|@|\d{7}|[\r\n]/i.test(name+street+city) ||
      /^(unknown|null|n\/?a|apartments?|none|not available|undisclosed)$/i.test(name) ||
      /^\d+\s/.test(name) && site({...row,address:name}) === id) return;
  return {name,street,city,zip:id.slice(0,5)};
}
type Lead = NonNullable<ReturnType<typeof identity>>;
export async function compare(key: string, salt: string, index: Record<string, number>, request = fetch,
  save?: (leads: Lead[]) => Promise<number>) {
  const leads: Lead[] = [];
  const status: number[] = [];
  const fields = ["address","street","city","zip","lat","lng","rent_min","rent_max",
    "rent_usd","beds","baths","sqft_min","available","units_available","amenities",
    "description","property_name","building_name","community_name","publisher_company","neighborhood"];
  const populated: Record<string, number> = Object.fromEntries(fields.map(f => [f,0]));
  const seen = new Set<string>(), matched = new Set<string>();
  let listings = 0, usable = 0, overlap = 0;
  async function read(path: string) {
    const r = await request("https://housingfeed.com/api/v1/feed/" + path, {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8500),
    });
    status.push(r.status);
    if (!r.ok) throw Error();
    return r.json();
  }
  try {
    const info = await read("status");
    const {listing_count: total, listing_pages: pages, version} = info;
    if (!Number.isInteger(total) || total < 1 || total > 2000 ||
        pages !== Math.ceil(total/500) || info.page_size !== 500 ||
        typeof version !== "string" || !version) return {status, stop:"scope"};
    for (let i=1; i<=pages; i++) {
      const data = await read("listings?version=" + encodeURIComponent(version) + "&page=" + i);
      if (data.page !== i || data.pages !== pages || (data.version && data.version !== version) ||
          !Array.isArray(data.listings) || data.listings.length !== Math.min(500,total-listings))
        return {status, stop:"page"};
      for (const row of data.listings) {
        listings++;
        for (const f of fields) {
          const v = row[f];
          if (v != null && (typeof v !== "string" || v.trim()) &&
              (typeof v !== "object" || Object.keys(v).length)) populated[f]++;
        }
        const id = site(row);
        if (!id) continue;
        const lead = save && identity(row);
        if (lead) leads.push(lead);
        usable++;
        const hash = digest(salt + id);
        seen.add(hash);
        if (Object.hasOwn(index,hash)) {
          matched.add(hash);
          overlap++;
        }
      }
    }
    const hits = [...matched];
    const saved = save ? await save(leads) : undefined;
    return {status, saved, listings, usable, addresses:seen.size, overlap, matched:matched.size,
      previouslyNamed:hits.filter(h=>index[h]===2).length,
      permitOnly:hits.filter(h=>index[h]===1).length,
      previouslyUnsupported:hits.filter(h=>index[h]===0).length, populated};
  } catch { return {status, stop:"request"}; }
}
