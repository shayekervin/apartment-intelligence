import {
  extractFollowUpRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  formatGroundedValue,
  formatVerificationStatus,
  getAuthoritativeVerificationDate,
  provenanceMarker,
} from "@/lib/provenance";
import { formatDateShort } from "@/lib/utils";
import type {
  DraftChannelMetrics,
  DraftFieldCitation,
  DraftNumberLintResult,
  FollowUpClientContext,
  FollowUpFeeEntry,
  FollowUpMatchRecord,
  FollowUpPriceRecord,
  PropertyWithIntelligence,
  UngroundedNumberFlag,
} from "@/types/domain";

export const SMS_HARD_MAX_CHARS = 319;
export const SMS_SEGMENT_WARNING_THRESHOLD = 2;
const GSM_7_MAX_TWO_SEGMENTS_SEPTETS = 153 * SMS_SEGMENT_WARNING_THRESHOLD; // 306

const GSM_7_BASIC = new Set(
  Array.from(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
  )
);

const GSM_7_EXTENDED = new Set(Array.from("^{}\\[~]|€\f"));

const STRUCTURED_FEE_FIELDS: ReadonlyArray<{
  key: string;
  label: string;
  frequency: "one_time" | "monthly";
}> = [
  { key: "application_fee", label: "Application fee", frequency: "one_time" },
  { key: "admin_fee", label: "Admin fee", frequency: "one_time" },
  { key: "security_deposit", label: "Security deposit", frequency: "one_time" },
  { key: "pet_fee", label: "Pet fee", frequency: "one_time" },
  { key: "pet_deposit", label: "Pet deposit", frequency: "one_time" },
  { key: "pet_rent", label: "Pet rent", frequency: "monthly" },
  { key: "parking_fee", label: "Parking fee", frequency: "monthly" },
  { key: "trash_fee", label: "Trash fee", frequency: "monthly" },
  { key: "amenity_fee", label: "Amenity fee", frequency: "monthly" },
];

const METADATA_CITATION_REGEXES = [
  /\[(?:clients|properties|floor_plans|property_pricing|property_sources)\.[a-z0-9_.]+\]/gi,
  /\((?:source:\s*)?(?:clients|properties|floor_plans|property_pricing|property_sources)\.[a-z0-9_.]+\)/gi,
];

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseNumericToken(rawDigits: string, kSuffix?: string): number {
  if (
    rawDigits.includes(",") &&
    !/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(rawDigits)
  ) {
    return Number.NaN;
  }
  const parsed = Number(rawDigits.replace(/,/g, ""));
  if (!Number.isFinite(parsed)) return Number.NaN;
  const scaled = kSuffix ? parsed * 1000 : parsed;
  return roundMoney(scaled);
}

/**
 * Telecom-accurate SMS segment counter:
 * - GSM-7 (GSM 03.38): basic chars = 1 septet, extended chars (^{}\[~]|€\f) = 2 septets.
 *   Single segment <= 160 septets; multipart = 153 septets/segment without splitting
 *   a 2-septet extended character across a segment boundary.
 * - UCS-2 (UTF-16 fallback for any non-GSM-7 char such as emoji or em-dash):
 *   Single segment <= 70 UTF-16 code units; multipart = 67 code units/segment.
 * Warns when segmentCount > 2.
 */
export function calculateSmsSegments(text: string): DraftChannelMetrics {
  const charCount = text.length;
  if (charCount === 0) {
    return {
      charCount: 0,
      encoding: "GSM-7",
      unitCount: 0,
      segmentCount: 0,
      perSegmentLimit: 160,
      warnsAboveLimit: false,
    };
  }

  let isGsm7 = true;
  let totalSeptets = 0;
  const charSeptets: number[] = [];

  for (const ch of text) {
    if (GSM_7_BASIC.has(ch)) {
      totalSeptets += 1;
      charSeptets.push(1);
    } else if (GSM_7_EXTENDED.has(ch)) {
      totalSeptets += 2;
      charSeptets.push(2);
    } else {
      isGsm7 = false;
      break;
    }
  }

  if (!isGsm7) {
    const unitCount = text.length;
    const perSegmentLimit = unitCount <= 70 ? 70 : 67;
    const segmentCount = unitCount <= 70 ? 1 : Math.ceil(unitCount / 67);
    return {
      charCount,
      encoding: "UCS-2",
      unitCount,
      segmentCount,
      perSegmentLimit,
      warnsAboveLimit: segmentCount > SMS_SEGMENT_WARNING_THRESHOLD,
    };
  }

  if (totalSeptets <= 160) {
    return {
      charCount,
      encoding: "GSM-7",
      unitCount: totalSeptets,
      segmentCount: 1,
      perSegmentLimit: 160,
      warnsAboveLimit: false,
    };
  }

  let segmentCount = 1;
  let chunkSeptets = 0;
  for (const septets of charSeptets) {
    if (chunkSeptets + septets > 153) {
      segmentCount += 1;
      chunkSeptets = septets;
    } else {
      chunkSeptets += septets;
    }
  }

  return {
    charCount,
    encoding: "GSM-7",
    unitCount: totalSeptets,
    segmentCount,
    perSegmentLimit: 153,
    warnsAboveLimit: segmentCount > SMS_SEGMENT_WARNING_THRESHOLD,
  };
}

function extractCurrencyTokens(
  text: string
): Array<{ raw: string; value: number; start: number; end: number }> {
  const tokens: Array<{ raw: string; value: number; start: number; end: number }> = [];
  const used = new Set<string>();

  const pushToken = (raw: string, value: number, start: number, end: number) => {
    const key = `${start}:${end}`;
    if (used.has(key)) return;
    used.add(key);
    tokens.push({ raw, value, start, end });
  };

  // Primary $ amounts (e.g. $1,445, $1,445/mo, $1.5k) plus tight range second bounds ($1,400–1,600)
  const dollarRangeRegex =
    /(\$\s*(\d[\d,]*(?:\.\d+)?)(?:\s*([kK]\b))?(?:\s*\/\s*mo\b)?)(?:(\s*[-–]\s*\$?\s*)(\d[\d,]*(?:\.\d+)?)(?:\s*([kK]\b))?(?:\s*\/\s*mo\b)?)?/g;
  for (const match of text.matchAll(dollarRangeRegex)) {
    const start1 = match.index ?? 0;
    const raw1 = match[1];
    const value1 = parseNumericToken(match[2], match[3]);
    pushToken(raw1, value1, start1, start1 + raw1.length);

    if (match[5]) {
      const separator = match[4] ?? "";
      const start2 = start1 + raw1.length + separator.length;
      const tailFromSep = match[0].slice(raw1.length + separator.length);
      const value2 = parseNumericToken(match[5], match[6]);
      // Include preceding '$' when the second bound itself has a dollar sign
      const hasSecondDollar = /\$\s*$/.test(separator);
      const adjustedStart = hasSecondDollar
        ? start2 - (separator.length - separator.lastIndexOf("$"))
        : start2;
      const raw2 = text.slice(adjustedStart, start2 + tailFromSep.length);
      pushToken(raw2, value2, adjustedStart, start2 + tailFromSep.length);
    }
  }

  // USD prefix amounts (e.g. USD 1500, USD 1.5k)
  const usdRegex = /\bUSD\s*(\d[\d,]*(?:\.\d+)?)\s*([kK]\b)?/gi;
  for (const match of text.matchAll(usdRegex)) {
    const start = match.index ?? 0;
    const raw = match[0];
    pushToken(raw, parseNumericToken(match[1], match[2]), start, start + raw.length);
  }

  // Spoken dollar amounts (e.g. 1,500 dollars)
  const wordsRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*([kK])?\s*dollars?\b/gi;
  for (const match of text.matchAll(wordsRegex)) {
    const start = match.index ?? 0;
    const raw = match[0];
    pushToken(raw, parseNumericToken(match[1], match[2]), start, start + raw.length);
  }

  return tokens.sort((a, b) => a.start - b.start);
}

function extractFeeNoteEntries(
  feeNotes: string,
  verificationDate: string | null
): FollowUpFeeEntry[] {
  const entries: FollowUpFeeEntry[] = [];
  const pattern =
    /\$\s*(\d[\d,]*(?:\.\d+)?)\s*(\/\s*mo\b)?\s*([^.,;\n]{0,40})/gi;
  let index = 0;
  for (const match of feeNotes.matchAll(pattern)) {
    const amount = parseNumericToken(match[1]);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const isMonthly = Boolean(match[2]);
    const rawLabel = (match[3] ?? "")
      .replace(/\b(?:and|or|plus|with|per)\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const label = rawLabel
      ? rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1)
      : isMonthly
        ? "Monthly fee"
        : "Recorded fee";
    entries.push({
      key: `fee_note_${index++}`,
      label,
      amount,
      frequency: isMonthly ? "monthly" : "one_time",
      source_field: "property_pricing.fee_notes",
      verification_date: verificationDate,
    });
  }
  return entries;
}

export function extractFeeEntriesFromProperty(
  property: PropertyWithIntelligence,
  verificationDate: string | null
): FollowUpFeeEntry[] {
  const entries: FollowUpFeeEntry[] = [];
  const schedule = property.fee_schedule;

  if (schedule && typeof schedule === "object") {
    for (const field of STRUCTURED_FEE_FIELDS) {
      const rawVal = schedule[field.key];
      if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal >= 0) {
        entries.push({
          key: field.key,
          label: field.label,
          amount: roundMoney(rawVal),
          frequency: field.frequency,
          source_field: `properties.fee_schedule.${field.key}`,
          verification_date: verificationDate,
        });
      }
    }

    if (Array.isArray(schedule.other_fees)) {
      schedule.other_fees.forEach((item, idx) => {
        if (
          item &&
          typeof item.amount === "number" &&
          Number.isFinite(item.amount) &&
          item.amount >= 0
        ) {
          entries.push({
            key: `other_fee_${idx}`,
            label: (item.label || "Other fee").trim(),
            amount: roundMoney(item.amount),
            frequency: item.frequency ?? "one_time",
            source_field: "properties.fee_schedule.other_fees",
            verification_date: verificationDate,
          });
        }
      });
    }
  }

  if (entries.length === 0 && property.verified_fee_notes?.trim()) {
    return extractFeeNoteEntries(property.verified_fee_notes, verificationDate);
  }

  return entries;
}

/**
 * Projects a hydrated PropertyWithIntelligence record into the widened
 * FollowUpMatchRecord shape used by /api/ai/follow-up and draftClientFollowUp.
 * Strictly excludes private locator_notes and uses the latest VERIFIED source's
 * last_checked_at (never properties.last_verified_at).
 */
export function buildFollowUpMatchRecord(
  property: PropertyWithIntelligence | null,
  fallback: {
    property_id?: string;
    property_name: string;
    city: string;
    verification_status: string;
  }
): FollowUpMatchRecord {
  if (!property) {
    return {
      property_id: fallback.property_id,
      property_name: fallback.property_name,
      city: fallback.city,
      verification_status: fallback.verification_status,
      verification_date: null,
    };
  }

  const verificationDate = getAuthoritativeVerificationDate(property.sources);
  const pricedPlans = property.floor_plans
    .filter(
      (fp) => typeof fp.pricing_min === "number" || typeof fp.pricing_max === "number"
    )
    .sort(
      (a, b) =>
        (a.pricing_min ?? Number.POSITIVE_INFINITY) -
        (b.pricing_min ?? Number.POSITIVE_INFINITY)
    );

  const priceRecords: FollowUpPriceRecord[] =
    pricedPlans.length > 0
      ? pricedPlans.map((fp) => ({
          floor_plan_name: fp.floor_plan_name,
          bedrooms: Number(fp.bedrooms),
          bathrooms: Number(fp.bathrooms),
          minimum_price: fp.pricing_min,
          maximum_price: fp.pricing_max,
          special_offer: property.active_special,
          verification_status: property.effective_verification_status,
          verification_date: verificationDate,
          source_field: "floor_plans.pricing_min",
        }))
      : property.pricing_records.map((pr) => ({
          floor_plan_name: null,
          bedrooms: null,
          bathrooms: null,
          minimum_price: pr.minimum_price,
          maximum_price: pr.maximum_price,
          special_offer: pr.special_offer,
          verification_status: pr.verification_status,
          verification_date: verificationDate,
          source_field: "property_pricing.minimum_price",
        }));

  const hasPlanPricing = pricedPlans.some(
    (fp) => typeof fp.pricing_min === "number"
  );
  const rentSourceField: FollowUpMatchRecord["rent_source_field"] = hasPlanPricing
    ? "floor_plans.pricing_min"
    : property.min_rent !== null
      ? "property_pricing.minimum_price"
      : null;

  const feeEntries = extractFeeEntriesFromProperty(property, verificationDate);

  return {
    property_id: property.id,
    property_name: property.property_name,
    city: property.city,
    neighborhood: property.neighborhood,
    verification_status: property.effective_verification_status,
    verification_date: verificationDate,
    min_rent: property.min_rent,
    max_rent: property.max_rent,
    rent_source_field: rentSourceField,
    price_records: priceRecords,
    fee_schedule: property.fee_schedule ?? null,
    fee_entries: feeEntries,
    verified_fee_notes: property.verified_fee_notes,
    fee_verification_date: verificationDate,
    active_special: property.active_special,
  };
}

function addGeneralNumbersFromText(text: string | null | undefined, target: Set<number>) {
  if (!text) return;
  for (const match of text.matchAll(
    /(?<![A-Za-z0-9_])\d[\d,]*(?:\.\d+)?(?:%|(?:\s*[kK]\b))?/g
  )) {
    const raw = match[0];
    const hasK = /[kK]\s*$/.test(raw);
    const digits = raw.replace(/[%\sKk]/g, "");
    const val = parseNumericToken(digits, hasK ? "k" : undefined);
    if (Number.isFinite(val)) {
      target.add(val);
    }
  }
}

function addMonetaryNumbersFromText(text: string | null | undefined, target: Set<number>) {
  if (!text) return;
  for (const token of extractCurrencyTokens(text)) {
    if (Number.isFinite(token.value)) {
      target.add(token.value);
    }
  }
}

function collectAllowedFollowUpNumbers(
  clientContext: FollowUpClientContext | null | undefined,
  records: readonly FollowUpMatchRecord[]
): {
  allowedMonetaryValues: Set<number>;
  allowedGeneralNumbers: Set<number>;
  allowedDateStrings: string[];
} {
  const allowedMonetaryValues = new Set<number>();
  const allowedGeneralNumbers = new Set<number>();
  const dateSet = new Set<string>();

  const addMoney = (val: number | null | undefined) => {
    if (typeof val === "number" && Number.isFinite(val)) {
      const rounded = roundMoney(val);
      allowedMonetaryValues.add(rounded);
      allowedGeneralNumbers.add(rounded);
    }
  };

  const addGeneral = (val: number | null | undefined) => {
    if (typeof val === "number" && Number.isFinite(val)) {
      allowedGeneralNumbers.add(roundMoney(val));
    }
  };

  const addDate = (dateInput: string | null | undefined) => {
    if (!dateInput) return;
    const formatted = formatDateShort(dateInput);
    if (formatted && formatted !== "—") {
      dateSet.add(formatted);
    }
  };

  if (clientContext) {
    addMoney(clientContext.budget_min);
    addMoney(clientContext.budget_max);
    addMoney(clientContext.budget_soft);
    addGeneral(clientContext.bedroom_count);
    addGeneral(clientContext.move_in_month);
    addGeneral(clientContext.move_in_year);

    if (clientContext.move_in_date?.trim()) {
      dateSet.add(clientContext.move_in_date.trim());
      addGeneralNumbersFromText(clientContext.move_in_date, allowedGeneralNumbers);
    }
    addMonetaryNumbersFromText(clientContext.full_name, allowedMonetaryValues);
    addMonetaryNumbersFromText(clientContext.move_in_date, allowedMonetaryValues);
  }

  for (const record of records) {
    addDate(record.verification_date);
    addDate(record.fee_verification_date);
    addMoney(record.min_rent);
    addMoney(record.max_rent);

    addMonetaryNumbersFromText(record.property_name, allowedMonetaryValues);
    addMonetaryNumbersFromText(record.city, allowedMonetaryValues);
    addMonetaryNumbersFromText(record.neighborhood, allowedMonetaryValues);
    addMonetaryNumbersFromText(record.verified_fee_notes, allowedMonetaryValues);
    addMonetaryNumbersFromText(record.active_special, allowedMonetaryValues);

    addGeneralNumbersFromText(record.property_name, allowedGeneralNumbers);
    addGeneralNumbersFromText(record.city, allowedGeneralNumbers);
    addGeneralNumbersFromText(record.neighborhood, allowedGeneralNumbers);
    addGeneralNumbersFromText(record.verified_fee_notes, allowedGeneralNumbers);
    addGeneralNumbersFromText(record.active_special, allowedGeneralNumbers);

    for (const pr of record.price_records ?? []) {
      addDate(pr.verification_date);
      addMoney(pr.minimum_price);
      addMoney(pr.maximum_price);
      addGeneral(pr.bedrooms);
      addGeneral(pr.bathrooms);
      addGeneralNumbersFromText(pr.floor_plan_name, allowedGeneralNumbers);
      addMonetaryNumbersFromText(pr.special_offer, allowedMonetaryValues);
      addGeneralNumbersFromText(pr.special_offer, allowedGeneralNumbers);
    }

    for (const fee of record.fee_entries ?? []) {
      addDate(fee.verification_date);
      addMoney(fee.amount);
    }

    const schedule = record.fee_schedule;
    if (schedule && typeof schedule === "object") {
      for (const value of Object.values(schedule)) {
        if (typeof value === "number" && Number.isFinite(value)) {
          addMoney(value);
        }
      }
      if (Array.isArray(schedule.other_fees)) {
        for (const item of schedule.other_fees) {
          if (item && typeof item.amount === "number") {
            addMoney(item.amount);
          }
        }
      }
      if (typeof schedule.notes === "string") {
        addMonetaryNumbersFromText(schedule.notes, allowedMonetaryValues);
        addGeneralNumbersFromText(schedule.notes, allowedGeneralNumbers);
      }
    }
  }

  for (const val of allowedMonetaryValues) {
    allowedGeneralNumbers.add(val);
  }

  return {
    allowedMonetaryValues,
    allowedGeneralNumbers,
    allowedDateStrings: Array.from(dateSet).sort((a, b) => b.length - a.length),
  };
}

function findExemptRanges(
  draft: string,
  allowedDateStrings: readonly string[]
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const lowerDraft = draft.toLowerCase();

  for (const dateStr of allowedDateStrings) {
    const needle = dateStr.toLowerCase();
    if (!needle) continue;
    let from = 0;
    while (from < lowerDraft.length) {
      const idx = lowerDraft.indexOf(needle, from);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + needle.length });
      from = idx + needle.length;
    }
  }

  for (const regex of METADATA_CITATION_REGEXES) {
    regex.lastIndex = 0;
    for (const match of draft.matchAll(regex)) {
      const start = match.index ?? 0;
      ranges.push({ start, end: start + match[0].length });
    }
  }

  return ranges;
}

function overlaps(
  start: number,
  end: number,
  ranges: ReadonlyArray<{ start: number; end: number }>
): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

/**
 * Lints a draft before rendering: flags every numeric or monetary token not
 * present in the selected client or property records. Verification dates are
 * exempted as complete formatted strings only (never as day-of-month numbers),
 * so an injected fake fee matching a date day (e.g. "$27") is still caught.
 */
export function lintDraftNumbers(
  draft: string,
  clientContext: FollowUpClientContext | null | undefined,
  records: readonly FollowUpMatchRecord[] = []
): DraftNumberLintResult {
  if (!draft.trim()) {
    return { clean: true, flags: [] };
  }

  const { allowedMonetaryValues, allowedGeneralNumbers, allowedDateStrings } =
    collectAllowedFollowUpNumbers(clientContext, records);
  const exemptRanges = findExemptRanges(draft, allowedDateStrings);
  const currencyTokens = extractCurrencyTokens(draft);
  const claimedRanges: Array<{ start: number; end: number }> = [];
  const flags: UngroundedNumberFlag[] = [];

  for (const token of currencyTokens) {
    claimedRanges.push({ start: token.start, end: token.end });
    if (overlaps(token.start, token.end, exemptRanges)) continue;
    if (!Number.isFinite(token.value) || !allowedMonetaryValues.has(token.value)) {
      flags.push({
        id: `flag-${token.start}-${token.end}`,
        raw: token.raw,
        value: token.value,
        start: token.start,
        end: token.end,
        isCurrency: true,
        reason: "Currency amount not found in selected property or client records.",
      });
    }
  }

  const standaloneRegex =
    /(?<![A-Za-z0-9_])\d[\d,]*(?:\.\d+)?(?:%|(?:\s*[kK]\b))?/g;
  for (const match of draft.matchAll(standaloneRegex)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const end = start + raw.length;
    if (overlaps(start, end, exemptRanges)) continue;
    if (overlaps(start, end, claimedRanges)) continue;

    const hasK = /[kK]\s*$/.test(raw);
    const digits = raw.replace(/[%\sKk]/g, "");
    const value = parseNumericToken(digits, hasK ? "k" : undefined);

    if (!Number.isFinite(value) || !allowedGeneralNumbers.has(value)) {
      flags.push({
        id: `flag-${start}-${end}`,
        raw,
        value,
        start,
        end,
        isCurrency: false,
        reason: "Number not found in selected property or client records.",
      });
    }
  }

  flags.sort((a, b) => a.start - b.start);
  return {
    clean: flags.length === 0,
    flags,
  };
}

/**
 * Pure one-click removal of a flagged ungrounded number span from the draft,
 * tidying duplicate spaces and orphaned punctuation spacing while keeping
 * paragraph breaks intact.
 */
export function dropNumberFromDraft(
  draft: string,
  flag: Pick<UngroundedNumberFlag, "start" | "end" | "raw">
): string {
  let start = flag.start;
  let end = flag.end;

  if (draft.slice(start, end) !== flag.raw) {
    let bestIdx = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    let from = 0;
    while (from < draft.length) {
      const idx = draft.indexOf(flag.raw, from);
      if (idx === -1) break;
      const dist = Math.abs(idx - flag.start);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
      from = idx + 1;
    }
    if (bestIdx === -1) return draft;
    start = bestIdx;
    end = bestIdx + flag.raw.length;
  }

  const rawRemoved = draft.slice(0, start) + draft.slice(end);
  return rawRemoved
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, " ")
        .replace(/[ \t]+([,.;:!?)])/g, "$1")
        .trimEnd()
        .replace(/^[ \t]+/, "")
    )
    .join("\n")
    .trim();
}

function getBestMatchRent(match: FollowUpMatchRecord): {
  rent: number | null;
  sourceField: "floor_plans.pricing_min" | "property_pricing.minimum_price";
  verificationDate: string | null;
} {
  const verificationDate = match.verification_date ?? null;
  if (typeof match.min_rent === "number" && Number.isFinite(match.min_rent)) {
    return {
      rent: match.min_rent,
      sourceField: match.rent_source_field ?? "floor_plans.pricing_min",
      verificationDate,
    };
  }
  const priced = (match.price_records ?? []).find(
    (pr) => typeof pr.minimum_price === "number" && Number.isFinite(pr.minimum_price)
  );
  if (priced && priced.minimum_price !== null) {
    return {
      rent: priced.minimum_price,
      sourceField: priced.source_field,
      verificationDate: priced.verification_date ?? verificationDate,
    };
  }
  return {
    rent: null,
    sourceField: "floor_plans.pricing_min",
    verificationDate,
  };
}

function hasAnyPriceOrFeeRecord(matches: readonly FollowUpMatchRecord[]): boolean {
  return matches.some((m) => {
    if (typeof m.min_rent === "number" && Number.isFinite(m.min_rent)) return true;
    if (
      (m.price_records ?? []).some(
        (pr) =>
          typeof pr.minimum_price === "number" && Number.isFinite(pr.minimum_price)
      )
    ) {
      return true;
    }
    if ((m.fee_entries ?? []).length > 0) return true;
    if (m.verified_fee_notes?.trim()) return true;
    if (m.fee_schedule && Object.values(m.fee_schedule).some((v) => typeof v === "number")) {
      return true;
    }
    return false;
  });
}

function shortenName(name: string, maxLen: number): string {
  const clean = name.replace(/\s*\[DEMO SEED\]\s*/gi, "").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(8, maxLen - 3)).trimEnd() + "...";
}

function isWithinSmsTarget(text: string): boolean {
  if (text.length > SMS_HARD_MAX_CHARS) return false;
  const metrics = calculateSmsSegments(text);
  return (
    metrics.encoding === "GSM-7" &&
    metrics.unitCount <= GSM_7_MAX_TWO_SEGMENTS_SEPTETS
  );
}

/**
 * Generates channel-specific follow-up drafts grounded strictly in the provided
 * client context and widened price/fee match records:
 * - Email: Greeting, body with cited recorded/estimated prices & fees, caveat, signoff.
 * - SMS: Single compact GSM-7 paragraph strictly under 320 chars (<= 2 segments).
 */
export function buildChannelFollowUpDraft(
  clientContext: FollowUpClientContext,
  topMatches: readonly FollowUpMatchRecord[],
  channel: "sms" | "email" = "sms",
  options?: { agentName?: string | null }
): {
  draft: string;
  citations: DraftFieldCitation[];
  lint: DraftNumberLintResult;
  metrics: DraftChannelMetrics;
} {
  const firstName = clientContext.full_name.trim().split(/\s+/)[0] || "there";
  const citations: DraftFieldCitation[] = [];
  const hasRichRecords = hasAnyPriceOrFeeRecord(topMatches);

  if (clientContext.budget_max != null && Number.isFinite(clientContext.budget_max)) {
    citations.push({
      property_name: null,
      label: "Target budget",
      formatted_value: formatGroundedValue(clientContext.budget_max),
      source_field: "clients.budget_max",
      marker: provenanceMarker(null),
      verification_date: null,
    });
  }

  let draft: string;

  if (channel === "email") {
    const budgetPart = clientContext.budget_max
      ? ` your ${formatGroundedValue(clientContext.budget_max)} budget`
      : " your housing preferences";
    const moveInPart = clientContext.move_in_date
      ? ` and ${clientContext.move_in_date} move-in target`
      : "";
    const budgetCite = clientContext.budget_max ? " [clients.budget_max]" : "";

    let bodyLines: string;
    if (hasRichRecords && topMatches.length > 0) {
      const bullets = topMatches.slice(0, 3).map((m) => {
        const rentInfo = getBestMatchRent(m);
        const statusText = formatVerificationStatus(
          m.verification_status,
          rentInfo.verificationDate
        );
        let rentClause = "base rent not on record";
        if (rentInfo.rent !== null) {
          const formattedRent = formatGroundedValue(
            rentInfo.rent,
            rentInfo.verificationDate
          );
          rentClause = `base rent ${formattedRent} [${rentInfo.sourceField}]`;
          citations.push({
            property_name: m.property_name,
            label: "Base rent",
            formatted_value: formattedRent,
            source_field: rentInfo.sourceField,
            marker: provenanceMarker(rentInfo.verificationDate),
            verification_date: rentInfo.verificationDate,
          });
        }

        const feeEntries = (m.fee_entries ?? []).slice(0, 2);
        let feeClause = "fee schedule not on file - confirm fees with leasing";
        if (feeEntries.length > 0) {
          const feeParts = feeEntries.map((fee) => {
            const feeDate = fee.verification_date ?? rentInfo.verificationDate;
            const unit = fee.frequency === "monthly" ? "/mo" : "";
            const formattedFee = formatGroundedValue(
              fee.amount,
              feeDate,
              undefined,
              unit
            );
            citations.push({
              property_name: m.property_name,
              label: fee.label,
              formatted_value: formattedFee,
              source_field: fee.source_field,
              marker: provenanceMarker(feeDate),
              verification_date: feeDate,
            });
            return `${fee.label} ${formattedFee} [${fee.source_field}]`;
          });
          feeClause = `fees on record: ${feeParts.join(", ")}`;
        }

        return `- ${m.property_name} (${m.city} — ${statusText}): ${rentClause}; ${feeClause}.`;
      });

      bodyLines = [
        `I put together your DFW apartment shortlist based on${budgetPart}${moveInPart}${budgetCite}. Here are the recorded pricing and fee details on file:`,
        bullets.join("\n"),
        "Please note that apartment rates, specials, and fees change daily and any non-verified items will be confirmed directly with the leasing desk before we tour. Which days work best to schedule tours?",
      ].join("\n\n");
    } else {
      const propList =
        topMatches.length > 0
          ? topMatches
              .slice(0, 3)
              .map(
                (m) =>
                  `${m.property_name} (${m.city} — ${formatVerificationStatus(m.verification_status, m.verification_date)})`
              )
              .join(", ")
          : "several Dallas–Fort Worth options matching your criteria";

      bodyLines = [
        `I put together your DFW apartment shortlist based on${budgetPart}${moveInPart}. Top communities to review include: ${propList}.${budgetCite}`,
        "Please note that apartment rates and specials update daily and any non-verified items will be confirmed directly with the leasing desk before we tour. Which days work best to schedule tours?",
      ].join("\n\n");
    }

    const signoff = options?.agentName?.trim()
      ? `Best,\n${options.agentName.trim()}`
      : "Best,";
    draft = `Hi ${firstName},\n\n${bodyLines}\n\n${signoff}`;
  } else if (!hasRichRecords) {
    const propList =
      topMatches.length > 0
        ? topMatches
            .slice(0, 3)
            .map(
              (m) =>
                `${m.property_name} (${m.city} — ${formatVerificationStatus(m.verification_status, m.verification_date)})`
            )
            .join(", ")
        : "several Dallas–Fort Worth options matching your criteria";
    const legacy = `Hi ${firstName}! I pulled your top DFW apartment matches (${propList}). Rates are subject to daily leasing confirmation — want me to lock in tour times for your favorites this week?`;
    draft =
      legacy.length <= SMS_HARD_MAX_CHARS
        ? legacy
        : `Hi ${firstName}! Top DFW matches: ${topMatches
            .slice(0, 1)
            .map((m) => shortenName(m.property_name, 36))
            .join(", ")}. Rates need leasing confirmation - want to tour?`;
  } else {
    // Rich SMS: single compact GSM-7 paragraph strictly < 320 chars and <= 2 segments
    const suffix = ". Confirm live rates/fees with leasing - want to tour?";
    const prefix = `Hi ${firstName}! Top picks: `;
    const snippets: string[] = [];

    for (const m of topMatches.slice(0, 2)) {
      const rentInfo = getBestMatchRent(m);
      const shortName = shortenName(m.property_name, 32);
      const rentCitation =
        rentInfo.rent !== null
          ? `${formatGroundedValue(rentInfo.rent, rentInfo.verificationDate)} (${rentInfo.sourceField})`
          : "call for rate";
      const baseSnippet = `${shortName} ${rentCitation}`;
      const candidateList = [...snippets, baseSnippet];
      const candidateDraft = `${prefix}${candidateList.join("; ")}${suffix}`;

      if (isWithinSmsTarget(candidateDraft)) {
        snippets.push(baseSnippet);
        if (rentInfo.rent !== null) {
          citations.push({
            property_name: m.property_name,
            label: "Base rent",
            formatted_value: formatGroundedValue(
              rentInfo.rent,
              rentInfo.verificationDate
            ),
            source_field: rentInfo.sourceField,
            marker: provenanceMarker(rentInfo.verificationDate),
            verification_date: rentInfo.verificationDate,
          });
        }
      } else if (snippets.length === 0) {
        // Guarantee complete grounded price citation fits even for very long names
        const minimalName = shortenName(m.property_name, 14);
        const minimalSnippet = `${minimalName} ${rentCitation}`;
        snippets.push(minimalSnippet);
        if (rentInfo.rent !== null) {
          citations.push({
            property_name: m.property_name,
            label: "Base rent",
            formatted_value: formatGroundedValue(
              rentInfo.rent,
              rentInfo.verificationDate
            ),
            source_field: rentInfo.sourceField,
            marker: provenanceMarker(rentInfo.verificationDate),
            verification_date: rentInfo.verificationDate,
          });
        }
        break;
      } else {
        break;
      }
    }

    // Optionally include the first recorded fee entry if it still fits <= 2 GSM-7 segments
    const firstMatch = topMatches[0];
    const firstFee = firstMatch?.fee_entries?.[0];
    if (firstMatch && firstFee && snippets.length > 0) {
      const feeDate =
        firstFee.verification_date ?? firstMatch.verification_date ?? null;
      const unit = firstFee.frequency === "monthly" ? "/mo" : "";
      const feeFormatted = formatGroundedValue(
        firstFee.amount,
        feeDate,
        undefined,
        unit
      );
      const feeSnippet = `, ${firstFee.label} ${feeFormatted} (${firstFee.source_field})`;
      const withFee = `${prefix}${snippets[0]}${feeSnippet}${
        snippets.length > 1 ? `; ${snippets.slice(1).join("; ")}` : ""
      }${suffix}`;
      if (isWithinSmsTarget(withFee)) {
        snippets[0] = `${snippets[0]}${feeSnippet}`;
        citations.push({
          property_name: firstMatch.property_name,
          label: firstFee.label,
          formatted_value: feeFormatted,
          source_field: firstFee.source_field,
          marker: provenanceMarker(feeDate),
          verification_date: feeDate,
        });
      }
    }

    draft = `${prefix}${snippets.join("; ")}${suffix}`;
    if (draft.length > SMS_HARD_MAX_CHARS) {
      // Absolute hard cap < 320 chars while keeping complete citation
      const fallbackSuffix = ". Confirm rates - tour?";
      draft = `${prefix}${snippets[0]}${fallbackSuffix}`.slice(
        0,
        SMS_HARD_MAX_CHARS
      );
    }
  }

  const lint = lintDraftNumbers(draft, clientContext, topMatches);
  const metrics = calculateSmsSegments(draft);
  warnFairHousingProse("follow_up_draft", draft, {
    recordFields: extractFollowUpRecordFields(clientContext, topMatches),
  });
  return { draft, citations, lint, metrics };
}
