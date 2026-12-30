import type { PropertySourceRecord } from "@/types/domain";
import { formatCurrency, formatDateShort } from "@/lib/utils";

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

export function formatCurrencyRange(value: number | null | undefined, max?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Call for pricing";
  const low = formatCurrency(value);
  const high = max != null && Number.isFinite(max) ? formatCurrency(max) : low;
  return low === high ? low : `${low} – ${high}`;
}

export function formatGroundedValue(value: number | null | undefined, verifiedAt?: string | null, max?: number | null, unit = "/mo"): string {
  if (value == null || !Number.isFinite(value)) return "Call for pricing";
  return `${formatCurrencyRange(value, max)}${unit} (${provenanceMarker(verifiedAt)})`;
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
