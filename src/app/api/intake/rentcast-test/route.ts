import { createClient } from "@supabase/supabase-js";
import {
  configuration,
  probe,
  type Summary,
} from "@/lib/intake/rentcast-probe";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
export async function POST(req: Request) {
  const ticket = req.headers
    .get("authorization")
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const deny = () => new Response(null, { status: 403 });
  if (!ticket || process.env.VERCEL_ENV !== "production") return deny();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) return new Response(null, { status: 503 });
  const db = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  async function gate(operation: string, result_summary?: Summary) {
    const { data, error } = await db.rpc("rentcast_once", {
      ticket,
      operation,
      result_summary: result_summary ?? null,
    });
    return !error && data === true;
  }
  try {
    if (!(await gate("check"))) return deny();
    const raw = process.env.FEED_RENTCAST;
    const headers = { "Cache-Control": "private, no-store" };
    if (req.headers.get("x-probe-action") === "check")
      return Response.json(
        { configured: Boolean(configuration(raw)) },
        { headers },
      );
    if (req.headers.get("x-probe-action") !== "execute") return deny();
    const result = await probe(raw, gate);
    return result ? Response.json(result, { headers }) : deny();
  } catch {
    return new Response(null, { status: 502 });
  }
}
