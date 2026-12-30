import type {
  MatchCounts,
  MatchTier,
  PropertySourceRecord,
  PropertyWithIntelligence,
} from "@/types/domain";
import { formatCurrency, formatCurrencyExact, formatDateShort } from "@/lib/utils";

export const VERIFIED_TIER_MAX_AGE_DAYS = 7;
export const UNCONFIRMED_TIER_MAX_AGE_DAYS = 30;

export function getLatestSourceCheckDate(
  sources: readonly Pick<PropertySourceRecord, "last_checked_at">[]
): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const source of sources) {
    const checked = new Date(source.last_checked_at);
    const ms = checked.getTime();
    if (!Number.isFinite(ms)) continue;
    const value =
      typeof source.last_checked_at === "string"
        ? source.last_checked_at
        : checked.toISOString();
    if (latest === null || ms > latestMs) {
      latest = value;
      latestMs = ms;
    }
  }
  return latest;
}

export function classifyMatchTier(
  property: Pick<
    PropertyWithIntelligence,
    | "property_status"
    | "catalog_research_only"
    | "effective_verification_status"
    | "sources"
  >,
  now: Date = new Date()
): MatchTier | null {
  if (
    property.property_status === "INACTIVE" ||
    property.catalog_research_only === true ||
    property.effective_verification_status === "OUTDATED"
  ) {
    return null;
  }
  const verifiedDate = getAuthoritativeVerificationDate(property.sources);
  const verifiedMs = verifiedDate ? Date.parse(verifiedDate) : Number.NaN;
  const hasValidVerifiedDate = Boolean(verifiedDate) && Number.isFinite(verifiedMs);
  if (
    hasValidVerifiedDate &&
    now.getTime() - verifiedMs > UNCONFIRMED_TIER_MAX_AGE_DAYS * 86_400_000
  ) {
    return null;
  }
  if (property.effective_verification_status === "NEEDS_CONFIRMATION") {
    return "unconfirmed";
  }
  if (
    !hasValidVerifiedDate ||
    now.getTime() - verifiedMs > VERIFIED_TIER_MAX_AGE_DAYS * 86_400_000
  ) {
    return "unconfirmed";
  }
  return "verified";
}

export function emptyMatchCounts(): MatchCounts {
  return {
    verified_evaluated_count: 0,
    verified_in_budget_count: 0,
    unconfirmed_evaluated_count: 0,
    unconfirmed_in_budget_count: 0,
    evaluated_count: 0,
    in_budget_count: 0,
  };
}

export function formatMatchDenominator(counts: MatchCounts): string {
  const verified = `${counts.verified_in_budget_count} of ${counts.verified_evaluated_count} verified`;
  if (counts.unconfirmed_evaluated_count === 0) {
    return `${verified} in your budget`;
  }
  return `${verified} · ${counts.unconfirmed_in_budget_count} of ${counts.unconfirmed_evaluated_count} unconfirmed in your budget`;
}

/** The only authoritative verification-date selector. Observation history is not evidence. */
export function getAuthoritativeVerificationDate(
  sources: readonly Pick<PropertySourceRecord, "verification_status" | "last_checked_at">[],
): string | null {
  let latest: string | null = null;
  for (const source of sources) {
    // PGlite returns timestamptz as Date objects; Supabase returns ISO strings.
    const checked = new Date(source.last_checked_at);
    if (source.verification_status !== "VERIFIED" || !Number.isFinite(checked.getTime())) continue;
    const value = typeof source.last_checked_at === "string" ? source.last_checked_at : checked.toISOString();
    if (latest === null || checked.getTime() > Date.parse(latest)) latest = value;
  }
  return latest;
}

export function provenanceMarker(verifiedAt?: string | null): string {
  return verifiedAt && Number.isFinite(Date.parse(verifiedAt))
    ? `recorded ${formatDateShort(verifiedAt)}` : "estimated";
}

export function formatCurrencyRange(
  value: number | null | undefined,
  max?: number | null,
  options?: { preserveDecimals?: boolean },
): string {
  if (value == null || !Number.isFinite(value)) return "Call for pricing";
  const fmt = options?.preserveDecimals ? formatCurrencyExact : formatCurrency;
  const low = fmt(value);
  const high = max != null && Number.isFinite(max) ? fmt(max) : low;
  return low === high ? low : `${low} – ${high}`;
}

export function formatGroundedValue(
  value: number | null | undefined,
  verifiedAt?: string | null,
  max?: number | null,
  unit = "/mo",
  options?: { preserveDecimals?: boolean },
): string {
  if (value == null || !Number.isFinite(value)) return "Call for pricing";
  return `${formatCurrencyRange(value, max, options)}${unit} (${provenanceMarker(verifiedAt)})`;
}

export function formatVerificationStatus(status: string, verifiedAt?: string | null): string {
  if (status === "VERIFIED") return verifiedAt
    ? `VERIFIED · ${formatDateShort(verifiedAt)}` : "NEEDS CONFIRMATION";
  return status.replaceAll("_", " ");
}

// Used only on deterministic text assembled from record fields, never to bless model output.
export function groundRecordedProse(text: string, verifiedAt?: string | null): string {
  return text
    .replace(/(\$[\d,]+(?:\.\d+)?)\s*[–-]\s*\$?([\d,]+(?:\.\d+)?)/g,
      (whole, low: string, high: string) => Number(low.slice(1).replaceAll(",", "")) === Number(high.replaceAll(",", "")) ? low : whole)
    .replace(/\$[\d,]+(?:\.\d+)?(?:\s*[–-]\s*\$?[\d,]+(?:\.\d+)?)?(?:\/mo)?(?![\d,])/g,
      (amount, offset: number, full: string) => /^ \((?:recorded [^)]+|estimated)\)/.test(full.slice(offset + amount.length))
        ? amount : `${amount} (${provenanceMarker(verifiedAt)})`)
    .replace(/\bVERIFIED\b(?! · )/g, formatVerificationStatus("VERIFIED", verifiedAt));
}

/** Model text must preserve a complete monetary citation from its grounded input. */
export function hasGroundedProse(text: string, groundedInputs: readonly string[]): boolean {
  const citations = groundedInputs.join("\n");
  const money = /(?:\$\s*[\d,]+(?:\.\d+)?(?:\s*[–-]\s*\$?[\d,]+(?:\.\d+)?)?(?:\/mo)?)(?: \((?:recorded [^)]+|estimated)\))?/g;
  for (const match of text.matchAll(money)) {
    if (!/ \((?:recorded [^)]+|estimated)\)$/.test(match[0]) || !citations.includes(match[0])) return false;
  }
  // Other currency spellings cannot bypass the citation contract.
  if (/\bUSD\s*\d|\d[\d,.]*\s*(?:k\s*)?(?:dollars?|USD)\b/i.test(text)) return false;
  for (const match of text.matchAll(/\bVERIFIED\b(?: · [A-Z][a-z]{2} \d{1,2}, \d{4})?/g)) {
    if (match[0] === "VERIFIED" || !citations.includes(match[0])) return false;
  }
  return !/((?:\$)[\d,]+)\s*[–-]\s*\1(?![\d,])/.test(text);
}
