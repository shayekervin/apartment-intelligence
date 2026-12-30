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

const MONTH_NAME_MAP: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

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

const MONTH_ALT =
  "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";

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
      `\\b(early|mid|late)[-\\s]+(?:${MONTH_ALT}|spring|summer|fall|autumn|winter|next\\s+month|this\\s+(?:spring|summer|fall|autumn|winter)|next\\s+(?:spring|summer|fall|autumn|winter))\\b`,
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
      `\\b(around)\\s+(?:(?:early|mid|late)[-\\s]+)?(?:${MONTH_ALT}|next\\s+month|in\\s+(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+months?|spring|summer|fall|autumn|winter|this\\s+(?:spring|summer|fall|autumn|winter)|next\\s+(?:spring|summer|fall|autumn|winter)|the\\s+end\\s+of)\\b`,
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

function findNamedMonthMatch(text: string): RegExpExecArray | null {
  const regex = new RegExp(
    `\\b((?:around\\s+)?(?:(?:early|mid|late)[-\\s]+)?(${MONTH_ALT})\\.?)(?:[-\\s]+(\\d{1,2})(?:st|nd|rd|th)?)?(?:,?[-\\s]+(20[0-9]{2}))?\\b`,
    "gi"
  );

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const rawMonth = match[2];
    const hasYear = Boolean(match[4]);
    const hasDay = Boolean(match[3]);
    const hasPrefixQualifier = /\b(?:around|early|mid|late)[-\s]+/i.test(match[1]);

    // Guard lowercase modal verb "may" (e.g., "I may need covered parking")
    if (rawMonth.toLowerCase() === "may" && !hasYear && !hasDay && !hasPrefixQualifier) {
      const before = text.slice(0, match.index);
      const isCapitalized = rawMonth[0] === "M";
      const isStandalone = text.trim().toLowerCase() === "may";
      const hasMoveCueBefore =
        /\b(?:in|by|for|moving|move[-\s]?in|start(?:ing)?)\s+$/i.test(before);
      if (!isCapitalized && !isStandalone && !hasMoveCueBefore) {
        continue;
      }
    }

    return match;
  }
  return null;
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

  // Rule A3 & Rule B: Named month (with or without explicit 4-digit year)
  const monthMatch = findNamedMonthMatch(trimmed);
  if (monthMatch) {
    const span = monthMatch[0].trim();
    const statedMonth = MONTH_NAME_MAP[monthMatch[2].toLowerCase()];
    const statedYear = monthMatch[4] ? Number(monthMatch[4]) : null;
    if (statedYear !== null) {
      return {
        moveInDateText: span,
        month: statedMonth,
        year: statedYear,
        flexible: hedge.flexible,
        monthProvenance: { source_span: span, confidence: 1, method: "literal" },
        yearProvenance: { source_span: span, confidence: 1, method: "literal" },
        flexibleProvenance,
        sawSeasonOrVague: false,
        matchedSpan: span,
      };
    }

    const inferredYear = defaultMoveInYearForMonth(statedMonth, options);
    return {
      moveInDateText: span,
      month: statedMonth,
      year: inferredYear,
      flexible: hedge.flexible,
      monthProvenance: { source_span: span, confidence: 1, method: "literal" },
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
