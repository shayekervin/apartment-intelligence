import { compare, digest } from "@/lib/intake/housingfeed-test";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(req: Request) {
  const ticket = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const deny = () => new Response(null,{status:403});
  if (!ticket || process.env.VERCEL_ENV !== "production" ||
      Date.now() >= Date.parse("2026-12-27T00:00:00Z")) return deny();
  const key = process.env.FEED_HOUSINGFEED?.trim().replace(/^Bearer +/i,"");
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key || !/^hfk_[\w-]+$/.test(key) || !anon) return deny();
  try {
    const gate = await fetch("https://iyfsfnsmsqtktiihnvet.supabase.co/rest/v1/rpc/hf_trial_claim", {
      method:"POST", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(8000),
      headers:{apikey:anon,"Content-Type":"application/json"},
      body:JSON.stringify({token:digest("claim:"+ticket),salt:digest("salt:"+ticket)}),
    });
    if (!gate.ok) return deny();
    const index = await gate.json();
    if (!index || !Object.keys(index).length) return deny();
    const result = await compare(key,digest("salt:"+ticket),index,fetch,async leads => {
      const saved = await fetch("https://iyfsfnsmsqtktiihnvet.supabase.co/rest/v1/rpc/hf_save_names", {
        method:"POST", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(7500),
        headers:{apikey:anon,"Content-Type":"application/json"},
        body:JSON.stringify({token:digest("claim:"+ticket),leads}),
      });
      if (!saved.ok) throw Error();
      const n = await saved.json();
      if (!Number.isInteger(n)) throw Error();
      return n;
    });
    return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
  } catch { return deny(); }
}
