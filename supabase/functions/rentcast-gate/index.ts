// Authenticate a single short-lived capability before using the internal RPC.
// No RentCast secrets or response bodies cross this boundary.
export {};
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};
Deno.serve(async (req: Request) => {
  const deny = () => new Response(null, { status: 403 });
  const ticket = req.headers
    .get("authorization")
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (req.method !== "POST" || !ticket) return deny();
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ticket),
  );
  const digest = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (
    digest !==
      "fe8b96712e9bc214324f555fcf9e44f2d1ad6b18119dbc657fb98ccc51f1fbd2" ||
    Date.now() > Date.parse("2026-12-13T21:04:00Z")
  )
    return deny();
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return new Response(null, { status: 503 });
  try {
    const { operation, result_summary } = await req.json();
    if (!["check", "reserve", "finish"].includes(operation)) return deny();
    const response = await fetch(url + "/rest/v1/rpc/rentcast_once", {
      method: "POST",
      redirect: "error",
      headers: {
        apikey: service,
        Authorization: "Bearer " + service,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ticket,
        operation,
        result_summary: operation === "finish" ? result_summary : null,
      }),
    });
    if (!response.ok) return new Response(null, { status: 502 });
    return Response.json((await response.json()) === true, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return deny();
  }
});
