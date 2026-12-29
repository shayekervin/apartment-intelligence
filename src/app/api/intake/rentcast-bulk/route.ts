import { bulkPage, walkPages } from "@/lib/intake/rentcast-bulk";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(req: Request) {
  const authorization = req.headers.get("authorization");
  if (
    !authorization ||
    !/^Bearer [a-f0-9]{64}$/.test(authorization) ||
    process.env.VERCEL_ENV !== "production"
  )
    return new Response(null, { status: 403 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return new Response(null, { status: 503 });
  try {
    const city = req.headers.get("x-city") ?? "";
    const offset = Number(req.headers.get("x-offset") ?? "-1");
    const limit = Number(req.headers.get("x-max-pages") ?? "1");
    if (!Number.isInteger(limit) || limit < 1 || limit > 5)
      return new Response(null, { status: 400 });
    const cities = [
      city,
      ...(req.headers.get("x-next-cities") ?? "").split("|").filter(Boolean),
    ].slice(0, limit);
    const result = await walkPages(
      cities,
      offset,
      limit,
      async (city, offset) =>
        bulkPage(process.env.FEED_RENTCAST, city, offset, async (op, arg) => {
          const r = await fetch(
            url + "/functions/v1/rentcast-bulk",
            {
              method: "POST",
              headers: {
                Authorization: authorization,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ op, arg }),
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.timeout(op === "reserve" ? 5000 : 10000),
            },
          );
          if (!r.ok) throw Error("Gate denied");
          return r.json();
        }),
    );
    return Response.json(limit === 1 ? result[0] : result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
