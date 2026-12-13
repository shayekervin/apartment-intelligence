import { configuration } from "./rentcast-probe";

type Listing = Record<string, unknown>;
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const amount = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 10000000
    ? v
    : null;

// Unit labels are hints. Never synthesize a community name from a listing.
export function mapListing(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const row = value as Listing;
  const first =
    clean(row.addressLine1) || clean(row.formattedAddress).split(",")[0].trim();
  const suffix = /\s+(?:#\s*|(?:apt\.?|unit|suite|ste\.?)\s+#?)([\w-]+)$/i;
  const street = first.replace(suffix, "").trim();
  const unit =
    clean(row.unitNumber) ||
    clean(row.addressLine2) ||
    first.match(suffix)?.[1] ||
    null;
  const timestamp = Date.parse(clean(row.lastSeenDate));
  const seen =
    Number.isFinite(timestamp) && timestamp <= Date.now() + 86400000
      ? new Date(timestamp).toISOString()
      : null;
  return {
    id: clean(row.id),
    street,
    unit,
    city: clean(row.city),
    zip: clean(row.zipCode).slice(0, 5),
    price: amount(row.price),
    beds: amount(row.bedrooms),
    baths: amount(row.bathrooms),
    sqft: amount(row.squareFootage),
    seen,
    original: row,
  };
}
type Gate = (
  op: "reserve" | "finish",
  arg: Record<string, unknown>,
) => Promise<{
  id?: string;
  remaining?: number;
  stop?: string;
  [k: string]: unknown;
}>;
export async function bulkPage(
  raw: string | undefined,
  city: string,
  offset: number,
  gate: Gate,
) {
  const config = configuration(raw);
  if (
    !config ||
    !/^[A-Za-z .'-]{2,50}$/.test(city) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset % 500 !== 0
  )
    return { stop: "configuration or query" };
  const params = new URLSearchParams({
    city,
    state: "TX",
    propertyType: "Apartment",
    status: "Active",
    limit: "500",
    offset: String(offset),
  });
  if (!offset) params.set("includeTotalCount", "true");
  const { id, remaining, stop } = await gate("reserve", { city, offset });
  if (!id) return { stop: stop ?? "no reservation" };
  let status = 0,
    total: number | null = null,
    rows: unknown[] | null = null;
  try {
    const res = await fetch(
      "https://api.rentcast.io/v1/listings/rental/long-term?" + params,
      {
        headers: { "X-Api-Key": config.secret, Accept: "application/json" },
        signal: AbortSignal.timeout(14500),
        redirect: "manual",
        cache: "no-store",
      },
    );
    status = res.status;
    if (res.status === 200) {
      const count = res.headers.get("X-Total-Count");
      if (count && /^\d{1,9}$/.test(count)) total = Number(count);
      const data: unknown = await res.json();
      if (Array.isArray(data) && data.length <= 500)
        rows = data.map(mapListing);
    } else await res.body?.cancel();
  } catch {
    /* Return no body or exception details and never retry a reserved page. */
  }
  const result = await gate("finish", { id, status, total, rows });
  return { ...result, remaining };
}

// Always await a committed page before requesting the next one. The caller
// can resume from the final aggregate and never needs the actual records.
export async function walkPages(
  cities: string[],
  offset: number,
  maxPages: number,
  load: (city: string, offset: number) => Promise<Record<string, unknown>>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
) {
  const start = Date.now(),
    pages: Record<string, unknown>[] = [];
  let index = 0;
  while (index < cities.length && pages.length < maxPages) {
    if (pages.length) await wait(5200);
    if (Date.now() - start > 27000) break;
    const page = await load(cities[index], offset);
    pages.push(page);
    if (
      page.stop ||
      page.status !== 200 ||
      !page.remaining ||
      page.received !== page.saved
    )
      break;
    if (page.more) offset += 500;
    else {
      index++;
      offset = 0;
    }
  }
  return pages;
}
