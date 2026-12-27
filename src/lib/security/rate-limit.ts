import { isIP } from "node:net";

/**
 * Sliding-window in-memory rate limiter for public and auth endpoints.
 */
interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();

/** Hard cap on tracked keys so spoofed or rotating identifiers cannot grow memory without bound. */
export const MAX_RATE_LIMIT_BUCKETS = 5000;
const MAX_IP_LENGTH = 64;
const LONGEST_WINDOW_MS = 60 * 60_000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const windowStart = now - windowMs;
  const existing = buckets.get(key) ?? { timestamps: [] };
  const recent = existing.timestamps.filter((t) => t > windowStart);

  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    buckets.delete(key);
    buckets.set(key, { timestamps: recent });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  recent.push(now);
  buckets.delete(key);
  buckets.set(key, { timestamps: recent });

  // Periodic cleanup to prevent unbounded growth
  if (buckets.size > 2000) {
    const expiryCutoff = now - Math.max(windowMs, LONGEST_WINDOW_MS);
    for (const [k, b] of buckets.entries()) {
      if (b.timestamps.every((t) => t <= expiryCutoff)) {
        buckets.delete(k);
      }
    }
  }

  // Hard cap: evict least recently used keys (Map preserves insertion order,
  // and active keys are re-inserted below) until the store is within bounds.
  while (buckets.size > MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - recent.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Only trust the platform-provided header behind the managed proxy. On a
 * standalone server, request headers cannot identify the remote socket.
 * Local pilot users therefore share a bucket per route.
 */
export function getClientIp(request: Request): string {
  if (process.env.VERCEL !== "1") return "unknown";
  const ip = request.headers.get("x-vercel-forwarded-for")?.trim();
  if (!ip || ip.length > MAX_IP_LENGTH || ip.includes("%") || !isIP(ip)) return "unknown";
  return ip.toLowerCase();
}

/** Enforce the actual byte limit even for a request without Content-Length. */
export async function readBoundedJson(
  request: Request,
  maxBytes = 128 * 1024
): Promise<unknown> {
  if (
    !request.body ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
    Number(request.headers.get("content-length")) > maxBytes
  ) return undefined;

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}

/** Test helper: number of keys currently tracked by the in-memory limiter. */
export function getRateLimitBucketCount(): number {
  return buckets.size;
}
