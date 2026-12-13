// The private SQL function authenticates the 256-bit batch capability, enforces
// expiry and serializes reservations. Never pass service credentials to Vercel.
export {};
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(fn: (r: Request) => Promise<Response>): void;
};
Deno.serve(async (req) => {
  const token = req.headers
    .get("authorization")
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const deny = () => new Response(null, { status: 403 });
  if (
    !token ||
    req.method !== "POST" ||
    Number(req.headers.get("content-length")) > 6000000
  )
    return deny();
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    url = Deno.env.get("SUPABASE_URL");
  if (!service || !url) return deny();
  try {
    const { op, arg } = await req.json();
    if (!["reserve", "finish"].includes(op) || !arg || typeof arg !== "object")
      return deny();
    const result = await fetch(url + "/rest/v1/rpc/rc_bulk", {
      method: "POST",
      headers: {
        apikey: service,
        Authorization: "Bearer " + service,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ token, op, arg }),
      redirect: "error",
    });
    if (!result.ok) return deny();
    const safe = await result.json();
    return Response.json(safe, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return deny();
  }
});
