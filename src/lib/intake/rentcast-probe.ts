// A fixed origin, path and query. Never forward the stored URL, headers or
// response body. Only explicit schema names can leave the server.
const endpoint = "https://api.rentcast.io/v1/listings/rental/long-term";
const columns = [
  "id",
  "formattedAddress",
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "zipCode",
  "county",
  "countyFips",
  "latitude",
  "longitude",
  "propertyType",
  "bedrooms",
  "bathrooms",
  "squareFootage",
  "lotSize",
  "yearBuilt",
  "status",
  "price",
  "listingType",
  "listedDate",
  "removedDate",
  "createdDate",
  "lastSeenDate",
  "daysOnMarket",
  "mlsName",
  "mlsNumber",
  "listingAgent",
  "listingOffice",
  "builder",
  "history",
  "hoa",
  "features",
  "unitNumber",
  "propertyName",
  "amenities",
  "petPolicy",
  "availableDate",
  "concessions",
  "managementCompany",
  "listingAgent.name",
  "listingAgent.phone",
  "listingAgent.email",
  "listingAgent.website",
  "listingOffice.name",
  "listingOffice.phone",
  "listingOffice.email",
  "listingOffice.website",
];

function populated(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(populated);
  if (v && typeof v === "object") return Object.values(v).some(populated);
  return v != null && (typeof v !== "string" || v.trim().length > 0);
}

export type Summary = {
  status: number | null;
  count: number | null;
  fields: Record<string, number>;
  outcome: "ok" | "http_error" | "unexpected_body" | "transport_error";
};
type Gate = (op: "reserve" | "finish", summary?: Summary) => Promise<boolean>;

export function configuration(raw?: string) {
  if (!raw) return;
  try {
    const spec = JSON.parse(raw);
    const url = new URL(spec.url);
    if (
      url.origin !== "https://api.rentcast.io" ||
      url.pathname !== new URL(endpoint).pathname ||
      url.username ||
      url.password ||
      spec.header?.toLowerCase() !== "x-api-key" ||
      typeof spec.secret !== "string" ||
      !/^[!-~]{12,256}$/.test(spec.secret)
    )
      return;
    const limit = Number(url.searchParams.get("limit"));
    return {
      secret: spec.secret,
      limit: Number.isInteger(limit) && limit >= 1 && limit <= 25 ? limit : 5,
    };
  } catch {
    return;
  }
}

export async function probe(raw: string | undefined, gate: Gate) {
  const config = configuration(raw);
  if (!config || !(await gate("reserve"))) return null;
  const summary: Summary = {
    status: null,
    count: null,
    fields: {},
    outcome: "transport_error",
  };
  try {
    const query = new URLSearchParams({
      city: "Dallas",
      state: "TX",
      propertyType: "Apartment",
      status: "Active",
      limit: String(config.limit),
    });
    const response = await fetch(endpoint + "?" + query, {
      method: "GET",
      headers: { "X-Api-Key": config.secret, Accept: "application/json" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    summary.status = response.status;
    summary.outcome = response.ok ? "unexpected_body" : "http_error";
    if (response.ok) {
      const rows: unknown = await response.json();
      if (
        Array.isArray(rows) &&
        rows.length <= config.limit &&
        rows.every(
          (row) => row && typeof row === "object" && !Array.isArray(row),
        )
      ) {
        summary.count = rows.length;
        for (const key of columns) {
          const n = rows.filter((row) =>
            populated(key.split(".").reduce((obj, k) => obj?.[k], row)),
          ).length;
          if (n > 0) summary.fields[key] = n;
        }
        summary.outcome = "ok";
      }
    } else await response.body?.cancel();
  } catch {
    /* Never log response bodies, exception text or request details. */
  }
  const recorded = await gate("finish", summary).catch(() => false);
  return { summary, recorded };
}
