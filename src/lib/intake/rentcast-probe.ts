// Shared configuration validation for the live RentCast bulk importer.
const endpoint = "https://api.rentcast.io/v1/listings/rental/long-term";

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
