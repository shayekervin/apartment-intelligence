import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { fetchBatch } from "@/lib/intake/feed";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 24 ||
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  )
    return new Response(null, { status: 401, headers: PRIVATE_NO_STORE_HEADERS });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    return new Response(null, { status: 503, headers: PRIVATE_NO_STORE_HEADERS });
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  async function rpc(action: string, payload: object = {}) {
    const { data, error } = await db.rpc("provider_intake", {
      action,
      payload,
    });
    if (error) throw Error("Sync unavailable");
    return data;
  }
  try {
    const codes: string[] = await rpc("scheduled");
    const results = await Promise.allSettled(
      codes.map(async (provider) => {
        const ticket = await rpc("reserve", { provider });
        if (!ticket) return "skipped";
        const rows = await fetchBatch(
          process.env["FEED_" + provider.toUpperCase()] ?? "",
          ticket,
        );
        return (await rpc("finish", { provider, id: ticket.id, rows })).status;
      }),
    );
    const failed = results.filter(
      (x) => x.status === "rejected" || ["failed", "partial"].includes(x.value),
    ).length;
    return Response.json(
      { scheduled: codes.length, failed },
      { status: failed ? 502 : 200, headers: PRIVATE_NO_STORE_HEADERS },
    );
  } catch {
    return new Response(null, { status: 503, headers: PRIVATE_NO_STORE_HEADERS });
  }
}
