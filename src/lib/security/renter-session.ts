import "server-only";
import crypto from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";
import { formatMoveInMonthYear } from "@/lib/config/move-in";
import { DFW_HUBS } from "@/lib/services/rationale";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { ExtractedSearchCriteria, PetsRequired } from "@/types/domain";

export const RENTER_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const RENTER_SESSION_QUERY_PARAM = "session";
const RENTER_SESSION_AUDIENCE = "renter-concierge";
const RENTER_SESSION_TYP = "renter_session";
// Keep the encryption key separate from the former HS256 signing key.
const RENTER_SESSION_KEY_DOMAIN = "pai-renter-session-jwe-v1";
const MIN_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 4096;

const PHONE_LIKE_REGEX =
  /(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/;
const uuidSchema = z.string().uuid();

const KNOWN_HUB_LABELS = new Map<string, string>(
  Object.entries(DFW_HUBS).map(([key, hub]) => [key, hub.label])
);
const SORTED_HUB_KEYS = Object.keys(DFW_HUBS).sort(
  (a, b) => b.length - a.length
);

export interface RenterSessionState {
  criteria: ExtractedSearchCriteria;
  shortlistIds: string[];
  showStretch: boolean;
  expiresAt: string;
}

const sessionPayloadSchema = z.object({
  preferred_cities: z.array(z.string().max(80)).max(20).default([]),
  preferred_neighborhoods: z.array(z.string().max(80)).max(20).default([]),
  budget_min: z.number().int().min(0).max(50000).nullable().default(null),
  budget_max: z.number().int().min(0).max(50000).nullable().default(null),
  budget_basis: z.enum(["base_rent", "total_monthly", "unknown"]).default("unknown"),
  budget_soft: z.number().min(0).max(55000).nullable().default(null),
  bedroom_count: z.number().min(0).max(10).nullable().default(null),
  bathroom_count: z.number().min(0).max(10).nullable().default(null),
  move_in_month: z.number().int().min(1).max(12).nullable().default(null),
  move_in_year: z.number().int().min(1900).max(2100).nullable().default(null),
  move_in_flexible: z.boolean().default(false),
  pets_required: z
    .enum(["none", "dog", "cat", "other", "unknown"])
    .default("unknown"),
  parking_required: z.boolean().nullable().default(null),
  parking_covered: z.boolean().default(false),
  amenities: z.array(z.string().max(80)).max(30).default([]),
  maximum_commute_minutes: z
    .number()
    .int()
    .positive()
    .max(180)
    .nullable()
    .default(null),
  commute_hub: z.string().max(80).nullable().default(null),
  shortlist_ids: z.array(uuidSchema).max(3).default([]),
  show_stretch: z.boolean().default(false),
});

function getRenterSessionKey(): Uint8Array | null {
  const dedicated = process.env.RENTER_SESSION_SECRET?.trim();
  const fallback = process.env.LOCAL_AUTH_JWT_SECRET?.trim();
  const baseSecret =
    dedicated && dedicated.length >= MIN_SECRET_LENGTH
      ? dedicated
      : fallback && fallback.length >= MIN_SECRET_LENGTH
        ? fallback
        : null;
  if (!baseSecret) return null;

  return new Uint8Array(
    crypto
      .createHmac("sha256", baseSecret)
      .update(RENTER_SESSION_KEY_DOMAIN)
      .digest()
  );
}

function sanitizeNonPiiList(
  values: readonly string[] | undefined,
  maxItems: number
): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, 80);
    if (!trimmed) continue;
    if (trimmed.includes("@") || PHONE_LIKE_REGEX.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function matchKnownCommuteHub(
  destination: string | null | undefined
): string | null {
  if (!destination || typeof destination !== "string") return null;
  const lower = destination.trim().toLowerCase();
  if (!lower) return null;
  const key = SORTED_HUB_KEYS.find((k) => lower.includes(k));
  if (key) return KNOWN_HUB_LABELS.get(key) ?? null;
  for (const label of KNOWN_HUB_LABELS.values()) {
    if (label.toLowerCase() === lower) return label;
  }
  return null;
}

function sanitizeShortlistIds(ids: readonly string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) continue;
    if (!seen.has(parsed.data)) {
      seen.add(parsed.data);
      out.push(parsed.data);
      if (out.length >= 3) break;
    }
  }
  return out;
}

function normalizePetsEnum(value: unknown): PetsRequired {
  if (
    value === "none" ||
    value === "dog" ||
    value === "cat" ||
    value === "other" ||
    value === "unknown"
  ) {
    return value;
  }
  return "unknown";
}

/**
 * Encrypts a 7-day renter session. Even sanitized search criteria can contain
 * personal details in free-text fields. Returns null without a valid secret.
 */
export async function createRenterSessionToken(input: {
  agentSlug: string;
  criteria: Partial<ExtractedSearchCriteria>;
  shortlistIds?: readonly string[];
  showStretch?: boolean;
  now?: Date;
}): Promise<{ token: string; expiresAt: string } | null> {
  const key = getRenterSessionKey();
  const slug = input.agentSlug.trim().toLowerCase();
  if (!key || !slug) return null;

  const c = input.criteria;
  const parkingCovered = /cover|garage/i.test(c.parking_requirements ?? "");
  const payload = sessionPayloadSchema.parse({
    preferred_cities: sanitizeNonPiiList(c.preferred_cities, 20),
    preferred_neighborhoods: sanitizeNonPiiList(c.preferred_neighborhoods, 20),
    budget_min:
      typeof c.budget_min === "number" && Number.isFinite(c.budget_min)
        ? Math.round(c.budget_min)
        : null,
    budget_max:
      typeof c.budget_max === "number" && Number.isFinite(c.budget_max)
        ? Math.round(c.budget_max)
        : null,
    budget_basis: c.budget_basis ?? "unknown",
    budget_soft:
      typeof c.budget_soft === "number" && Number.isFinite(c.budget_soft)
        ? c.budget_soft
        : null,
    bedroom_count:
      typeof c.bedroom_count === "number" && Number.isFinite(c.bedroom_count)
        ? c.bedroom_count
        : null,
    bathroom_count:
      typeof c.bathroom_count === "number" && Number.isFinite(c.bathroom_count)
        ? c.bathroom_count
        : null,
    move_in_month:
      typeof c.move_in_month === "number" && Number.isInteger(c.move_in_month)
        ? c.move_in_month
        : null,
    move_in_year:
      typeof c.move_in_year === "number" && Number.isInteger(c.move_in_year)
        ? c.move_in_year
        : null,
    move_in_flexible: Boolean(c.move_in_flexible),
    pets_required: normalizePetsEnum(c.pets_required),
    parking_required:
      typeof c.parking_required === "boolean" ? c.parking_required : null,
    parking_covered: parkingCovered,
    amenities: sanitizeNonPiiList(c.amenities, 30),
    maximum_commute_minutes:
      typeof c.maximum_commute_minutes === "number" &&
      Number.isInteger(c.maximum_commute_minutes)
        ? c.maximum_commute_minutes
        : null,
    commute_hub: matchKnownCommuteHub(c.commute_destination),
    shortlist_ids: sanitizeShortlistIds(input.shortlistIds),
    show_stretch: Boolean(input.showStretch),
  });

  const nowMs = (input.now ?? new Date()).getTime();
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + RENTER_SESSION_TTL_SECONDS;

  const token = await new EncryptJWT({
    typ: RENTER_SESSION_TYP,
    v: 1,
    slug,
    ...payload,
  })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(RENTER_SESSION_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .encrypt(key);

  // Never issue a link that verification would reject for size.
  if (token.length > MAX_TOKEN_LENGTH) return null;

  return {
    token,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/**
 * Decrypts and verifies a renter session strictly bound to `expectedAgentSlug`.
 * Returns null for missing, oversized, tampered, cross-agent, auth-JWT, or
 * expired tokens.
 */
export async function verifyRenterSessionToken(
  token: string,
  expectedAgentSlug: string,
  options?: { now?: Date }
): Promise<RenterSessionState | null> {
  if (!token || typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const key = getRenterSessionKey();
  const slug = expectedAgentSlug.trim().toLowerCase();
  if (!key || !slug) return null;

  try {
    const { payload } = await jwtDecrypt(token, key, {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      audience: RENTER_SESSION_AUDIENCE,
      currentDate: options?.now,
    });

    if (
      payload.typ !== RENTER_SESSION_TYP ||
      payload.v !== 1 ||
      payload.slug !== slug ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }

    const parsed = sessionPayloadSchema.safeParse(payload);
    if (!parsed.success) return null;

    const d = parsed.data;
    const moveInDate =
      d.move_in_month !== null && d.move_in_year !== null
        ? formatMoveInMonthYear(d.move_in_month, d.move_in_year)
        : null;

    const criteria = extractedPreferencesSchema.parse({
      preferred_cities: sanitizeNonPiiList(d.preferred_cities, 20),
      preferred_neighborhoods: sanitizeNonPiiList(d.preferred_neighborhoods, 20),
      commute_destination: matchKnownCommuteHub(d.commute_hub),
      maximum_commute_minutes: d.maximum_commute_minutes,
      budget_min: d.budget_min,
      budget_max: d.budget_max,
      budget_basis: d.budget_basis,
      budget_soft: d.budget_soft,
      bedroom_count: d.bedroom_count,
      bathroom_count: d.bathroom_count,
      amenities: sanitizeNonPiiList(d.amenities, 30),
      pet_requirements: null,
      pets_required: d.pets_required,
      parking_requirements: d.parking_covered ? "Covered" : null,
      parking_required: d.parking_covered ? true : d.parking_required,
      lifestyle_preferences: null,
      move_in_date: moveInDate,
      move_in_month: d.move_in_month,
      move_in_year: d.move_in_year,
      move_in_flexible: d.move_in_flexible,
      additional_requirements: null,
      field_provenance: {},
    });

    return {
      criteria,
      shortlistIds: sanitizeShortlistIds(d.shortlist_ids),
      showStretch: d.show_stretch,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}
