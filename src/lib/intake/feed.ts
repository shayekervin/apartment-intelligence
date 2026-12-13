import { z } from "zod";
import { type Config, maxBytes, normalize } from "./normalize";
// Deployment-only configuration. No client-supplied URLs, redirects, retries or automatic pagination.
const feed = z
  .object({
    url: z
      .string()
      .url()
      .refine((s) => {
        const u = new URL(s);
        return u.protocol === "https:" && !u.username && !u.password;
      }),
    header: z.enum(["Authorization", "X-Api-Key", "Api-Key"]).optional(),
    secret: z.string().min(1).optional(),
    format: z.enum(["csv", "json"]).default("json"),
    items: z.string().optional(),
  })
  .strict()
  .refine((x) => !!x.header === !!x.secret);
export async function fetchBatch(settings: string, config: Config) {
  try {
    const spec = feed.parse(JSON.parse(settings));
    const res = await fetch(spec.url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: spec.header ? { [spec.header]: spec.secret! } : {},
    });
    if (!res.ok || !res.body) return [{ error: "HTTP " + res.status }];
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return [{ error: "Response exceeds 1 MB" }];
      }
      chunks.push(value);
    }
    let text = Buffer.concat(chunks).toString("utf8");
    if (spec.items && spec.format === "json")
      text = JSON.stringify(
        spec.items.split(".").reduce((a, k) => a[k], JSON.parse(text)),
      );
    return normalize(text, spec.format, config);
  } catch {
    return [{ error: "Check feed settings, timeout or response format" }];
  }
}
