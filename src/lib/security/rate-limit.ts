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

function sanitizeIpCandidate(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim() ?? "";
  if (!first || first.length > MAX_IP_LENGTH) return null;
  // Accept only IPv4, IPv6 and IPv4-mapped forms.
  if (!/^[0-9a-fA-F:.]+$/.test(first)) return null;
  return first.toLowerCase();
}

/**
 * Resolves the client IP for rate limiting.
 *
 * Prefers `x-vercel-forwarded-for`, which Vercel sets itself, then `x-real-ip`,
 * then the first `x-forwarded-for` entry. Each candidate is length capped and
 * must look like an IP address, so oversized or junk header values cannot be
 * used to create unbounded distinct rate limit keys.
 */
export function getClientIp(request: Request): string {
  return (
    sanitizeIpCandidate(request.headers.get("x-vercel-forwarded-for")) ??
    sanitizeIpCandidate(request.headers.get("x-real-ip")) ??
    sanitizeIpCandidate(request.headers.get("x-forwarded-for")) ??
    "unknown"
  );
}

/** Test helper: number of keys currently tracked by the in-memory limiter. */
export function getRateLimitBucketCount(): number {
  return buckets.size;
}
