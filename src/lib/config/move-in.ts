import type { FieldProvenanceEntry } from "@/types/domain";

export const MOVE_IN_INFERRED_CONFIDENCE = 0.7;
export const MOVE_IN_MAX_INFER_MONTHS_AHEAD = 12;

export const MOVE_IN_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const CANONICAL_ENGLISH_MONTHS: ReadonlyArray<readonly [string, number]> = [
  ["january", 1],
  ["february", 2],
  ["march", 3],
  ["april", 4],
  ["may", 5],
  ["june", 6],
  ["july", 7],
  ["august", 8],
  ["september", 9],
  ["october", 10],
  ["november", 11],
  ["december", 12],
];

export const MONTH_NAME_MAP: Record<string, number> = {
  january: 1,
  jan: 1,
  ene: 1,
  enero: 1,
  february: 2,
  feb: 2,
  febrero: 2,
  march: 3,
  mar: 3,
  marzo: 3,
  april: 4,
  apr: 4,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  june: 6,
  jun: 6,
  junio: 6,
  july: 7,
  jul: 7,
  julio: 7,
  august: 8,
  aug: 8,
  ago: 8,
  agosto: 8,
  september: 9,
  sept: 9,
  sep: 9,
  septiembre: 9,
  setiembre: 9,
  october: 10,
  oct: 10,
  octubre: 10,
  november: 11,
  nov: 11,
  noviembre: 11,
  december: 12,
  dec: 12,
  dic: 12,
  diciembre: 12,
};

const FUZZY_MONTH_STOPWORDS = new Set<string>([
  "maybe",
  "mayor",
  "mayhem",
  "market",
  "markets",
  "married",
  "margin",
  "mark",
  "marks",
  "marked",
  "mars",
  "marble",
  "match",
  "matches",
  "matched",
  "marsh",
  "parch",
  "larch",
  "junior",
  "junk",
  "jungle",
  "junction",
  "junes",
  "separate",
  "separately",
  "separation",
  "decide",
  "decided",
  "deciding",
  "decision",
  "decent",
  "deck",
  "decor",
  "decline",
  "decrease",
  "declare",
  "novel",
  "novice",
  "apron",
  "apricot",
  "augment",
  "octave",
  "janitor",
]);

const EXACT_MONTH_ALT =
  "january|jan|february|febrero|feb|march|marzo|mar|april|abril|apr|abr|mayo|may|june|junio|jun|july|julio|jul|august|agosto|aug|ago|september|septiembre|setiembre|sept|sep|october|octubre|oct|november|noviembre|nov|december|diciembre|dec|dic|enero|ene";

// Excludes bare "ago" so English phrases like "around a month ago" do not trigger a move-in hedge.
const HEDGE_MONTH_ALT =
  "january|jan|february|febrero|feb|march|marzo|mar|april|abril|apr|abr|mayo|may|june|junio|jun|july|julio|jul|august|agosto|aug|september|septiembre|setiembre|sept|sep|october|octubre|oct|november|noviembre|nov|december|diciembre|dec|dic|enero|ene";

export interface MonthExpressionMatch {
  span: string;
  month: number;
  year: number | null;
  qualifier: string | null;
  fuzzy: boolean;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Resolves a single misspelled English month name using:
 * (a) first-3-letter match when token >= 3 chars (with length/distance guards against non-month words)
 * (b) Levenshtein edit distance <= 1 when token >= 5 chars
 * Returns null if ambiguous (>1 candidate) or unmatched.
 */
export function fuzzyLookupMonthName(rawToken: string): number | null {
  const token = rawToken.toLowerCase().replace(/\.$/, "");
  if (!/^[a-z]+$/.test(token) || token.length < 3) return null;
  if (FUZZY_MONTH_STOPWORDS.has(token)) return null;
  // Exact names/aliases (including guarded "may" and "ago") are handled exclusively in Pass 1.
  if (Object.prototype.hasOwnProperty.call(MONTH_NAME_MAP, token)) return null;

  // (a) First-3-letter match when token >= 3 chars
  const prefix = token.slice(0, 3);
  const prefixCandidates = new Set<number>();
  for (const [name, num] of CANONICAL_ENGLISH_MONTHS) {
    if (!name.startsWith(prefix)) continue;
    if (name.length <= 4) {
      if (name.startsWith(token)) {
        prefixCandidates.add(num);
      }
    } else if (name.startsWith(token) || levenshteinDistance(token, name) <= 2) {
      prefixCandidates.add(num);
    }
  }
  if (prefixCandidates.size === 1) {
    return Array.from(prefixCandidates)[0];
  }
  if (prefixCandidates.size > 1) {
    return null;
  }

  // (b) Levenshtein distance <= 1 when token >= 5 chars
  if (token.length >= 5) {
    const editCandidates = new Set<number>();
    for (const [name, num] of CANONICAL_ENGLISH_MONTHS) {
      if (levenshteinDistance(token, name) <= 1) {
        editCandidates.add(num);
      }
    }
    if (editCandidates.size === 1) {
      return Array.from(editCandidates)[0];
    }
  }

  return null;
}

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

export interface InferredMoveInWindow {
  moveInDateText: string | null;
  month: number | null;
  year: number | null;
  flexible: boolean;
  monthProvenance: FieldProvenanceEntry | null;
  yearProvenance: FieldProvenanceEntry | null;
  flexibleProvenance: FieldProvenanceEntry | null;
  sawSeasonOrVague: boolean;
  matchedSpan: string | null;
}

export function getChicagoYearMonth(now: Date = new Date()): {
  year: number;
  month: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);

  const yearPart = parts.find((p) => p.type === "year")?.value;
  const monthPart = parts.find((p) => p.type === "month")?.value;

  return {
    year: yearPart ? Number(yearPart) : now.getUTCFullYear(),
    month: monthPart ? Number(monthPart) : now.getUTCMonth() + 1,
  };
}

/**
 * Defaults the move-in year for a selected month (1-12) using America/Chicago:
 * returns current year when month >= current month, else current year + 1.
 */
export function defaultMoveInYearForMonth(
  month: number,
  options?: { now?: Date }
): number {
  const { year: currentYear, month: currentMonth } = getChicagoYearMonth(
    options?.now
  );
  return month >= currentMonth ? currentYear : currentYear + 1;
}

export function getMoveInYearOptions(
  now: Date = new Date(),
  existingYear?: number | null
): number[] {
  const { year: currentYear } = getChicagoYearMonth(now);
  const years = new Set<number>([currentYear, currentYear + 1, currentYear + 2]);
  if (
    typeof existingYear === "number" &&
    Number.isInteger(existingYear) &&
    existingYear >= 1900 &&
    existingYear <= 2100
  ) {
    years.add(existingYear);
  }
  return Array.from(years).sort((a, b) => a - b);
}

export function formatMoveInMonthYear(month: number, year: number): string {
  const name = MOVE_IN_MONTH_NAMES[month - 1];
  if (!name) return String(year);
  return `${name} ${year}`;
}

export function validateMoveInMonthYear(
  month: number | null | undefined,
  year: number | null | undefined
): { valid: true } | { valid: false; error: string } {
  if (month !== null && month !== undefined && (year === null || year === undefined)) {
    return {
      valid: false,
      error: "Move-in month requires a move-in year.",
    };
  }
  return { valid: true };
}

function addMonths(
  baseYear: number,
  baseMonth: number,
  offset: number
): { year: number; month: number } {
  const zeroBased = baseMonth - 1 + offset;
  return {
    year: baseYear + Math.floor(zeroBased / 12),
    month: (zeroBased % 12) + 1,
  };
}

function findMoveInHedge(
  text: string
): { flexible: boolean; span: string | null } {
  const flexMatch = text.match(/\b(?:flexible|sometime)\b/i);
  if (flexMatch) {
    return { flexible: true, span: flexMatch[0] };
  }

  const qualMatch = text.match(
    new RegExp(
      `\\b(early|mid|late)[-\\s]+(?:${HEDGE_MONTH_ALT}|spring|summer|fall|autumn|winter|next\\s+month|this\\s+(?:spring|summer|fall|autumn|winter)|next\\s+(?:spring|summer|fall|autumn|winter))\\b`,
      "i"
    )
  );
  if (qualMatch) {
    return { flexible: true, span: qualMatch[1] };
  }

  // Only treat "around" as a move-in hedge when tied to a move-in cue or temporal
  // window — never when it hedges a soft budget like "around $1,500".
  const aroundTemporalMatch = text.match(
    new RegExp(
      `\\b(around)\\s+(?:(?:early|mid|late)[-\\s]+)?(?:${HEDGE_MONTH_ALT}|next\\s+month|in\\s+(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+months?|spring|summer|fall|autumn|winter|this\\s+(?:spring|summer|fall|autumn|winter)|next\\s+(?:spring|summer|fall|autumn|winter)|the\\s+end\\s+of)\\b`,
      "i"
    )
  );
  if (aroundTemporalMatch) {
    return { flexible: true, span: aroundTemporalMatch[1] };
  }

  const aroundMoveInMatch = text.match(
    /\b(?:move[-\s]?in|moving(?:\s+in)?)\s+(?:is\s+)?(around)\b(?!\s*\$?\s*\d{3,5})/i
  );
  if (aroundMoveInMatch) {
    return { flexible: true, span: aroundMoveInMatch[1] };
  }

  return { flexible: false, span: null };
}

/**
 * Finds the latest valid exact (English or Spanish) month expression in text,
 * falling back to unambiguous fuzzy English month matching when no exact month matches.
 */
export function findMonthExpression(
  text: string,
  options?: { requireFuzzyContext?: boolean }
): MonthExpressionMatch | null {
  if (!text || typeof text !== "string") return null;

  // Pass 1: Exact English + Spanish month names/aliases (keep latest match for self-corrections).
  const exactRegex = new RegExp(
    `\\b((?:(around)\\s+)?(?:(early|mid|late)[-\\s]+)?(${EXACT_MONTH_ALT})\\.?)(?:[-\\s]+(\\d{1,2})(?:st|nd|rd|th)?)?(?:,?[\\s-]+(?:de\\s+)?(20[0-9]{2}))?\\b`,
    "gi"
  );

  let lastExact: MonthExpressionMatch | null = null;
  let match: RegExpExecArray | null;
  while ((match = exactRegex.exec(text)) !== null) {
    const rawMonth = match[4];
    const rawLower = rawMonth.toLowerCase();
    const dayNum = match[5] ? Number(match[5]) : null;
    const hasDay = dayNum !== null && dayNum >= 1 && dayNum <= 31;
    const year = match[6] ? Number(match[6]) : null;
    const hasYear = year !== null;
    const qualifier = match[3] ?? match[2] ?? null;
    const hasPrefixQualifier = Boolean(qualifier);

    // Spanish "ago" collides with English "ago"; require an explicit year or day number.
    if (rawLower === "ago" && !hasYear && !hasDay) {
      continue;
    }

    // Guard lowercase modal verb "may" (e.g., "I may need covered parking")
    if (rawLower === "may" && !hasYear && !hasDay && !hasPrefixQualifier) {
      const before = text.slice(0, match.index);
      const isCapitalized = rawMonth[0] === "M";
      const isStandalone = text.trim().toLowerCase() === "may";
      const hasMoveCueBefore =
        /\b(?:in|by|for|moving|move[-\s]?in|start(?:ing)?|mudanza(?:\s+en)?)\s+$/i.test(
          before
        );
      if (!isCapitalized && !isStandalone && !hasMoveCueBefore) {
        continue;
      }
    }

    const month = MONTH_NAME_MAP[rawLower];
    if (month !== undefined) {
      lastExact = {
        span: match[0].trim(),
        month,
        year,
        qualifier,
        fuzzy: false,
      };
    }
  }

  if (lastExact) {
    return lastExact;
  }

  // Pass 2: Fuzzy fallback for misspelled English month names (only when Pass 1 found nothing).
  const fuzzyRegex =
    /\b((?:(around)\s+)?(?:(early|mid|late)[-\s]+)?([a-z]{3,15})\.?)(?:[-\s]+(\d{1,2})(?:st|nd|rd|th)?)?(?:,?[-\s]+(20[0-9]{2}))?\b/gi;
  let lastFuzzy: MonthExpressionMatch | null = null;
  while ((match = fuzzyRegex.exec(text)) !== null) {
    const rawToken = match[4];
    const resolved = fuzzyLookupMonthName(rawToken);
    if (resolved === null) {
      const prefix = match[2] ?? match[3];
      if (prefix) {
        fuzzyRegex.lastIndex = match.index + prefix.length;
      }
      continue;
    }

    const dayNum = match[5] ? Number(match[5]) : null;
    const hasDay = dayNum !== null && dayNum >= 1 && dayNum <= 31;
    const year = match[6] ? Number(match[6]) : null;
    const hasYear = year !== null;
    const qualifier = match[3] ?? match[2] ?? null;
    const hasPrefixQualifier = Boolean(qualifier);

    if (options?.requireFuzzyContext) {
      const isStandalone = match[0].trim().length === text.trim().length;
      const before = text.slice(0, match.index);
      const hasMoveCueBefore =
        /\b(?:in|by|for|moving(?:\s+in)?|move[-\s]?in|start(?:ing)?|mudanza(?:\s+en)?)\s+$/i.test(
          before
        );
      if (
        !hasYear &&
        !hasDay &&
        !hasPrefixQualifier &&
        !isStandalone &&
        !hasMoveCueBefore
      ) {
        continue;
      }
    }

    lastFuzzy = {
      span: match[0].trim(),
      month: resolved,
      year,
      qualifier,
      fuzzy: true,
    };
  }

  return lastFuzzy;
}

/**
 * Infers move_in_month, move_in_year, and move_in_flexible from renter text
 * using today's date in America/Chicago:
 * - Month + year stated ("February 2027") -> literal, confidence 1
 * - Month only ("February", "mid-February") -> current year if >= current month,
 *   else current year + 1 (year inferred, confidence 0.7; month literal, 1)
 * - Relative phrases ("next month", "in two months") -> target month/year in
 *   America/Chicago, both inferred, confidence 0.7 (never > 12 months ahead)
 * - Seasons or vague windows ("spring", "sometime this summer") -> leave
 *   move_in_month null so the completeness gate asks
 * - Never default a missing month to the current month.
 */
export function inferMoveInWindow(
  text: string | null | undefined,
  options?: { now?: Date }
): InferredMoveInWindow {
  const empty: InferredMoveInWindow = {
    moveInDateText: null,
    month: null,
    year: null,
    flexible: false,
    monthProvenance: null,
    yearProvenance: null,
    flexibleProvenance: null,
    sawSeasonOrVague: false,
    matchedSpan: null,
  };

  if (!text || typeof text !== "string") return empty;
  const trimmed = text.trim();
  if (!trimmed) return empty;

  const { year: currentYear, month: currentMonth } = getChicagoYearMonth(
    options?.now
  );
  const hedge = findMoveInHedge(trimmed);
  const flexibleProvenance: FieldProvenanceEntry | null = hedge.flexible
    ? { source_span: hedge.span, confidence: 1, method: "literal" }
    : null;

  // Rule A1: ISO YYYY-MM-DD (month + year both literal)
  const isoMatch = trimmed.match(
    /(?:^|[^0-9])(20[0-9]{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12][0-9]|3[01])(?:$|[^0-9])/
  );
  if (isoMatch) {
    const span = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return {
      moveInDateText: span,
      month: Number(isoMatch[2]),
      year: Number(isoMatch[1]),
      flexible: hedge.flexible,
      monthProvenance: { source_span: span, confidence: 1, method: "literal" },
      yearProvenance: { source_span: span, confidence: 1, method: "literal" },
      flexibleProvenance,
      sawSeasonOrVague: false,
      matchedSpan: span,
    };
  }

  // Rule A2: Numeric MM/DD/YYYY or MM/YYYY (month + year both literal)
  const slashMatch = trimmed.match(
    /(?:^|[^0-9])((0?[1-9]|1[0-2])\/(?:(?:0?[1-9]|[12][0-9]|3[01])\/)?(20[0-9]{2}))(?:$|[^0-9])/
  );
  if (slashMatch) {
    const span = slashMatch[1];
    return {
      moveInDateText: span,
      month: Number(slashMatch[2]),
      year: Number(slashMatch[3]),
      flexible: hedge.flexible,
      monthProvenance: { source_span: span, confidence: 1, method: "literal" },
      yearProvenance: { source_span: span, confidence: 1, method: "literal" },
      flexibleProvenance,
      sawSeasonOrVague: false,
      matchedSpan: span,
    };
  }

  // Rule A3 & Rule B: Named month (English, Spanish, or unambiguous fuzzy; with or without explicit 4-digit year)
  const monthMatch = findMonthExpression(trimmed, { requireFuzzyContext: true });
  if (monthMatch) {
    const span = monthMatch.span;
    const statedMonth = monthMatch.month;
    const statedYear = monthMatch.year;
    const isFlexible = hedge.flexible || Boolean(monthMatch.qualifier);
    const effectiveFlexibleProvenance: FieldProvenanceEntry | null =
      flexibleProvenance ??
      (monthMatch.qualifier
        ? { source_span: monthMatch.qualifier, confidence: 1, method: "literal" }
        : null);
    const monthProvenance: FieldProvenanceEntry = monthMatch.fuzzy
      ? {
          source_span: span,
          confidence: MOVE_IN_INFERRED_CONFIDENCE,
          method: "inferred",
        }
      : { source_span: span, confidence: 1, method: "literal" };

    if (statedYear !== null) {
      return {
        moveInDateText: span,
        month: statedMonth,
        year: statedYear,
        flexible: isFlexible,
        monthProvenance,
        yearProvenance: { source_span: span, confidence: 1, method: "literal" },
        flexibleProvenance: effectiveFlexibleProvenance,
        sawSeasonOrVague: false,
        matchedSpan: span,
      };
    }

    const inferredYear = defaultMoveInYearForMonth(statedMonth, options);
    return {
      moveInDateText: span,
      month: statedMonth,
      year: inferredYear,
      flexible: isFlexible,
      monthProvenance,
      yearProvenance: {
        source_span: span,
        confidence: MOVE_IN_INFERRED_CONFIDENCE,
        method: "inferred",
      },
      flexibleProvenance: effectiveFlexibleProvenance,
      sawSeasonOrVague: false,
      matchedSpan: span,
    };
  }

  // Rule C: Relative phrases ("next month", "in two months", "in 3 months")
  const nextMonthMatch = trimmed.match(
    /\b(?:(?:around|roughly|about)\s+)?(?:early\s+|mid[-\s]+|late\s+)?next\s+month\b/i
  );
  if (nextMonthMatch) {
    const span = nextMonthMatch[0].trim();
    const target = addMonths(currentYear, currentMonth, 1);
    return {
      moveInDateText: span,
      month: target.month,
      year: target.year,
      flexible: hedge.flexible,
      monthProvenance: {
        source_span: span,
        confidence: MOVE_IN_INFERRED_CONFIDENCE,
        method: "inferred",
      },
      yearProvenance: {
        source_span: span,
        confidence: MOVE_IN_INFERRED_CONFIDENCE,
        method: "inferred",
      },
      flexibleProvenance,
      sawSeasonOrVague: false,
      matchedSpan: span,
    };
  }

  const inMonthsMatch = trimmed.match(
    /\b(?:(?:around|roughly|about)\s+)?in\s+(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\s+months?\b/i
  );
  if (inMonthsMatch) {
    const span = inMonthsMatch[0].trim();
    const rawCount = inMonthsMatch[1].toLowerCase();
    const offset = WORD_NUMBERS[rawCount] ?? Number(rawCount);
    if (
      !Number.isInteger(offset) ||
      offset < 1 ||
      offset > MOVE_IN_MAX_INFER_MONTHS_AHEAD
    ) {
      return {
        ...empty,
        moveInDateText: span,
        flexible: hedge.flexible,
        flexibleProvenance,
        sawSeasonOrVague: true,
        matchedSpan: span,
      };
    }
    const target = addMonths(currentYear, currentMonth, offset);
    return {
      moveInDateText: span,
      month: target.month,
      year: target.year,
      flexible: hedge.flexible,
      monthProvenance: {
        source_span: span,
        confidence: MOVE_IN_INFERRED_CONFIDENCE,
        method: "inferred",
      },
      yearProvenance: {
        source_span: span,
        confidence: MOVE_IN_INFERRED_CONFIDENCE,
        method: "inferred",
      },
      flexibleProvenance,
      sawSeasonOrVague: false,
      matchedSpan: span,
    };
  }

  // Rule D: Seasons or vague windows — never pick a month.
  const seasonMatch = trimmed.match(
    /\b(?:sometime\s+)?(?:(?:around|early|mid|late)[-\s]+)?(?:(?:this|next)\s+)?(spring|summer|fall|autumn|winter)(?:\s+(20[0-9]{2}))?\b/i
  );
  if (seasonMatch) {
    const span = seasonMatch[0].trim();
    const literalYear = seasonMatch[2] ? Number(seasonMatch[2]) : null;
    return {
      moveInDateText: span,
      month: null,
      year: literalYear,
      flexible: hedge.flexible,
      monthProvenance: null,
      yearProvenance:
        literalYear !== null
          ? { source_span: span, confidence: 1, method: "literal" }
          : null,
      flexibleProvenance,
      sawSeasonOrVague: true,
      matchedSpan: span,
    };
  }

  const asapMatch = trimmed.match(/\b(?:asap|immediately|right away)\b/i);
  if (asapMatch) {
    const span = asapMatch[0].trim();
    return {
      moveInDateText: "Immediate / ASAP",
      month: null,
      year: null,
      flexible: hedge.flexible,
      monthProvenance: null,
      yearProvenance: null,
      flexibleProvenance,
      sawSeasonOrVague: true,
      matchedSpan: span,
    };
  }

  const vagueMatch = trimmed.match(
    /\b(?:later\s+this\s+year|soon|not\s+sure|flexible)\b/i
  );
  if (vagueMatch) {
    const span = vagueMatch[0].trim();
    return {
      moveInDateText: span,
      month: null,
      year: null,
      flexible: hedge.flexible,
      monthProvenance: null,
      yearProvenance: null,
      flexibleProvenance,
      sawSeasonOrVague: true,
      matchedSpan: span,
    };
  }

  return {
    ...empty,
    flexible: hedge.flexible,
    flexibleProvenance,
  };
}
