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
  // Forward only the expiring capability and aggregate counts to our own
  // reservation gate. The service role stays inside Supabase.
  async function gate(operation: string, result_summary?: Summary) {
    const response = await fetch(
      "https://iyfsfnsmsqtktiihnvet.supabase.co/functions/v1/rentcast-gate",
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
        headers: {
          Authorization: "Bearer " + ticket,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ operation, result_summary }),
      },
    );
    return response.ok && (await response.json()) === true;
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
