import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/intake/rentcast-bulk/route";

const authorization = "Bearer " + "a".repeat(64);
const gateUrl = "https://configured-project.supabase.co/functions/v1/rentcast-bulk";
const request = (token = authorization) => new Request("http://localhost/api/intake/rentcast-bulk", {
  method: "POST",
  headers: { authorization: token, "x-city": "Dallas", "x-offset": "0" },
});
const api = vi.fn();

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://configured-project.supabase.co");
  vi.stubEnv("FEED_RENTCAST", JSON.stringify({
    url: "https://api.rentcast.io/v1/listings/rental/long-term",
    header: "X-Api-Key", secret: "fixture-only-123",
  }));
  api.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.body) {
      const { op } = JSON.parse(String(init.body));
      return Response.json(op === "reserve" ? { id: "reservation", remaining: 1 } : { saved: 0, status: 200 });
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", api);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses the configured Supabase URL for both gate calls and preserves the bulk response", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ saved: 0, status: 200, remaining: 1 });
  expect(api).toHaveBeenCalledTimes(3);
  expect(api.mock.calls[0][0]).toBe(gateUrl);
  expect(api.mock.calls[2][0]).toBe(gateUrl);
  expect(api.mock.calls[0][1].headers.Authorization).toBe(authorization);
});

it.each([undefined, ""])("returns 503 without requests when the Supabase URL is %s", async url => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  expect((await POST(request())).status).toBe(503);
  expect(api).not.toHaveBeenCalled();
});

it.each(["", "Bearer invalid", "Basic " + "a".repeat(64)])("still rejects invalid authorization: %s", async token => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
  expect((await POST(request(token))).status).toBe(403);
  expect(api).not.toHaveBeenCalled();
});

it("still rejects requests outside production", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect((await POST(request())).status).toBe(403);
  expect(api).not.toHaveBeenCalled();
});
