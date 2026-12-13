import { bulkPage } from "@/lib/intake/rentcast-bulk";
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
  try {
    const city = req.headers.get("x-city") ?? "";
    const offset = Number(req.headers.get("x-offset") ?? "-1");
    const result = await bulkPage(
      process.env.FEED_RENTCAST,
      city,
      offset,
      async (op, arg) => {
        const r = await fetch(
          "https://iyfsfnsmsqtktiihnvet.supabase.co/functions/v1/rentcast-bulk",
          {
            method: "POST",
            headers: {
              Authorization: authorization,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ op, arg }),
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(op === "reserve" ? 8000 : 18000),
          },
        );
        if (!r.ok) throw Error("Gate denied");
        return r.json();
      },
    );
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 502 });
  }
}
