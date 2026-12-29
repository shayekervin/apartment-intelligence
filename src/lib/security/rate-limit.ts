import { isIP } from "node:net";

/**
 * Sliding-window in-memory rate limiter for public and auth endpoints.
 */
interface Bucket {
  timestamps: number[];
  expiresAt: number;
}

const buckets = new Map<string, Bucket>();

/** Hard cap on tracked keys so spoofed or rotating identifiers cannot grow memory without bound. */
export const MAX_RATE_LIMIT_BUCKETS = 5000;
const MAX_IP_LENGTH = 64;
let nextExpiryAt = 0;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

function pruneExpiredBuckets(now: number): void {
  let minExpiry = 0;
  for (const [k, b] of buckets.entries()) {
    if (b.expiresAt <= now) {
      buckets.delete(k);
    } else if (minExpiry === 0 || b.expiresAt < minExpiry) {
      minExpiry = b.expiresAt;
    }
  }
  nextExpiryAt = minExpiry;
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const windowStart = now - windowMs;
  const existing = buckets.get(key);

  if (existing) {
    const recent = existing.timestamps.filter((t) => t > windowStart);

    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000)
      );
      const expiresAt = (recent[recent.length - 1] ?? now) + windowMs;
      existing.timestamps = recent;
      existing.expiresAt = expiresAt;
      nextExpiryAt = nextExpiryAt === 0 ? expiresAt : Math.min(nextExpiryAt, expiresAt);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    recent.push(now);
    const expiresAt = now + windowMs;
    existing.timestamps = recent;
    existing.expiresAt = expiresAt;
    nextExpiryAt = nextExpiryAt === 0 ? expiresAt : Math.min(nextExpiryAt, expiresAt);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }

  if (maxRequests <= 0) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }

  if ((buckets.size >= MAX_RATE_LIMIT_BUCKETS || buckets.size > 2000) && now >= nextExpiryAt) {
    pruneExpiredBuckets(now);
  }

  // Never evict live or blocked buckets; reject new keys while saturated.
  if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(((nextExpiryAt || now + windowMs) - now) / 1000)
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  const expiresAt = now + windowMs;
  buckets.set(key, { timestamps: [now], expiresAt });
  nextExpiryAt = nextExpiryAt === 0 ? expiresAt : Math.min(nextExpiryAt, expiresAt);

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - 1),
    retryAfterSeconds: 0,
  };
}

function sanitizeIpCandidate(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim() ?? "";
  if (!first || first.length > MAX_IP_LENGTH) return null;
  if (isIP(first) === 0) return null;
  return first.toLowerCase();
}

/**
 * Resolves the client IP for rate limiting.
 *
 * Prefers `x-vercel-forwarded-for`, which Vercel sets itself, then `x-real-ip`,
 * then the first `x-forwarded-for` entry. Each candidate is length capped and
 * validated with `net.isIP()`, so oversized or malformed header values cannot
 * be used to create unbounded distinct rate limit keys.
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

/** Test helper: clears all tracked rate-limit buckets and expiry tracking. */
export function resetRateLimitStoreForTests(): void {
  buckets.clear();
  nextExpiryAt = 0;
}
