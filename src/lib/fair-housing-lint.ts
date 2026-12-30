import bannedFixture from "../../fixtures/fair-housing-banned.json";
import type {
  ExtractedSearchCriteria,
  FollowUpClientContext,
  FollowUpMatchRecord,
  PropertyWithIntelligence,
} from "@/types/domain";

export interface FairHousingBannedEntry {
  phrase: string;
  reason: string;
  factual_replacement: string;
  factual_guidance: string;
}

export interface FairHousingFixtureCase {
  id: string;
  surface: string;
  text: string;
  expectWarning: boolean;
  expectedPhrases: string[];
}

export const FAIR_HOUSING_BANNED_PHRASES: readonly FairHousingBannedEntry[] =
  bannedFixture.phrases;

export const FAIR_HOUSING_FIXTURE_CASES: readonly FairHousingFixtureCase[] =
  bannedFixture.cases;

export const FAIR_HOUSING_PROSE_SURFACES = [
  "follow_up_questions",
  "match_rationale",
  "match_mismatch_reasons",
  "strengths_highlights",
  "property_caveats",
  "match_explanation",
  "reason_chips",
  "comparison_report",
  "conversation_summary",
  "lead_intake_summary",
  "follow_up_draft",
  "concierge_reply",
  "renter_confirmation_email",
] as const;

export type FairHousingProseSurface =
  (typeof FAIR_HOUSING_PROSE_SURFACES)[number];

export const FAIR_HOUSING_PROSE_PROMPT_RULE =
  "Fair Housing prose rule: Do NOT use contestable descriptors (quiet, family-friendly, young professionals, safe, up-and-coming, diverse) unless quoting a recorded database field verbatim with its attribute context; otherwise write objective, factual housing descriptions only.";

export type FairHousingRecordFields = Record<
  string,
  string | readonly string[] | null | undefined
>;

export interface FairHousingLintFinding {
  phrase: string;
  matchedText: string;
  start: number;
  end: number;
  surface: string | null;
  sourceField: string | null;
  attributed: boolean;
  attributedField: string | null;
  reason: string;
  factualReplacement: string;
  factualGuidance: string;
}

export interface FairHousingLintResult {
  clean: boolean;
  warnings: FairHousingLintFinding[];
  attributed: FairHousingLintFinding[];
  findings: FairHousingLintFinding[];
}

export interface FairHousingRewriteItem {
  phrase: string;
  original: string;
  replacement: string;
  reason: string;
  factualGuidance: string;
}

export interface FairHousingRewriteResult {
  text: string;
  rewrites: FairHousingRewriteItem[];
}

export type FairHousingLintInput =
  | string
  | readonly string[]
  | readonly { text: string; sourceField?: string | null }[];

interface CompiledPhraseRule {
  entry: FairHousingBannedEntry;
  regex: RegExp;
  sourcePattern: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPhraseSourcePattern(phrase: string): string {
  const parts = phrase
    .trim()
    .split(/[-\s]+/)
    .filter(Boolean)
    .map(escapeRegex);
  return `\\b${parts.join("[-\\s]+")}\\b`;
}

const COMPILED_RULES: readonly CompiledPhraseRule[] =
  FAIR_HOUSING_BANNED_PHRASES.map((entry) => {
    const sourcePattern = buildPhraseSourcePattern(entry.phrase);
    return {
      entry,
      sourcePattern,
      regex: new RegExp(sourcePattern, "gi"),
    };
  });

function toStringList(
  value: string | readonly string[] | null | undefined
): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Merges multiple record-field maps while preserving deduplicated value lists
 * so multi-property surfaces never overwrite earlier properties' attributes.
 */
export function mergeRecordFields(
  ...maps: ReadonlyArray<FairHousingRecordFields | null | undefined>
): FairHousingRecordFields {
  const merged = new Map<string, string[]>();
  const seen = new Map<string, Set<string>>();

  for (const map of maps) {
    if (!map) continue;
    for (const [key, rawValue] of Object.entries(map)) {
      const values = toStringList(rawValue);
      if (values.length === 0) continue;
      if (!merged.has(key)) {
        merged.set(key, []);
        seen.set(key, new Set());
      }
      const list = merged.get(key)!;
      const keySeen = seen.get(key)!;
      for (const value of values) {
        const lower = value.toLowerCase();
        if (!keySeen.has(lower)) {
          keySeen.add(lower);
          list.push(value);
        }
      }
    }
  }

  const out: FairHousingRecordFields = {};
  for (const [key, values] of merged.entries()) {
    out[key] = values;
  }
  return out;
}

/**
 * Extracts public property record fields eligible for Fair Housing attribution.
 * Never reads private `locator_notes`.
 */
export function extractPropertyRecordFields(
  property: Pick<
    PropertyWithIntelligence,
    | "property_name"
    | "neighborhood"
    | "city"
    | "address"
    | "description"
    | "amenities"
    | "parking_information"
    | "pet_policy"
    | "active_special"
    | "verified_fee_notes"
    | "floor_plans"
  >
): FairHousingRecordFields {
  return {
    "properties.property_name": property.property_name,
    "properties.neighborhood": property.neighborhood,
    "properties.city": property.city,
    "properties.address": property.address,
    "properties.description": property.description,
    "properties.amenities": property.amenities ?? [],
    "properties.parking_information": property.parking_information,
    "properties.pet_policy": property.pet_policy,
    "property_pricing.special_offer": property.active_special,
    "property_pricing.fee_notes": property.verified_fee_notes,
    "floor_plans.floor_plan_name": (property.floor_plans ?? []).map(
      (fp) => fp.floor_plan_name
    ),
  };
}

/**
 * Extracts structured renter criteria fields eligible for Fair Housing attribution.
 */
export function extractCriteriaRecordFields(
  criteria: Partial<ExtractedSearchCriteria> | null | undefined
): FairHousingRecordFields {
  if (!criteria) return {};
  return {
    "renter_preferences.preferred_cities": criteria.preferred_cities ?? [],
    "renter_preferences.preferred_neighborhoods":
      criteria.preferred_neighborhoods ?? [],
    "renter_preferences.commute_destination": criteria.commute_destination,
    "renter_preferences.amenities": criteria.amenities ?? [],
    "renter_preferences.pet_requirements": criteria.pet_requirements,
    "renter_preferences.parking_requirements": criteria.parking_requirements,
    "renter_preferences.lifestyle_preferences": criteria.lifestyle_preferences,
    "renter_preferences.move_in_date": criteria.move_in_date,
    "renter_preferences.additional_requirements":
      criteria.additional_requirements,
  };
}

/**
 * Extracts widened public client and match record fields for follow-up draft attribution.
 * Never reads private `locator_notes`.
 */
export function extractFollowUpRecordFields(
  clientContext: FollowUpClientContext | null | undefined,
  records: readonly FollowUpMatchRecord[] = []
): FairHousingRecordFields {
  const fields: FairHousingRecordFields[] = [];
  if (clientContext) {
    fields.push({
      "clients.full_name": clientContext.full_name,
      "clients.move_in_date": clientContext.move_in_date,
    });
  }
  for (const record of records) {
    const feeScheduleNotes =
      record.fee_schedule && typeof record.fee_schedule.notes === "string"
        ? record.fee_schedule.notes
        : null;
    fields.push({
      "properties.property_name": record.property_name,
      "properties.city": record.city,
      "properties.neighborhood": record.neighborhood,
      "property_pricing.fee_notes": record.verified_fee_notes,
      "property_pricing.special_offer": record.active_special,
      "properties.fee_schedule.notes": feeScheduleNotes,
      "floor_plans.floor_plan_name": (record.price_records ?? [])
        .map((pr) => pr.floor_plan_name)
        .filter((name): name is string => Boolean(name)),
      "property_pricing.price_special_offer": (record.price_records ?? [])
        .map((pr) => pr.special_offer)
        .filter((offer): offer is string => Boolean(offer)),
    });
  }
  return mergeRecordFields(...fields);
}

function tokenizeWithSpans(
  value: string
): Array<{ token: string; start: number; end: number }> {
  const tokens: Array<{ token: string; start: number; end: number }> = [];
  const regex = /[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
  for (const match of value.matchAll(regex)) {
    const start = match.index ?? 0;
    tokens.push({
      token: match[0],
      start,
      end: start + match[0].length,
    });
  }
  return tokens;
}

function buildFlexibleSubstringPattern(value: string): string {
  return value
    .trim()
    .split(/[-\s]+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join("[-\\s]+");
}

function phraseOccursCoveringSpan(
  prose: string,
  candidatePhrase: string,
  targetStart: number,
  targetEnd: number
): boolean {
  const pattern = buildFlexibleSubstringPattern(candidatePhrase);
  if (!pattern) return false;
  const regex = new RegExp(pattern, "gi");
  for (const match of prose.matchAll(regex)) {
    const occStart = match.index ?? 0;
    const occEnd = occStart + match[0].length;
    if (occStart <= targetStart && occEnd >= targetEnd) {
      return true;
    }
  }
  return false;
}

function hasExplicitFieldCitation(text: string, fieldName: string): boolean {
  const escaped = escapeRegex(fieldName);
  const regex = new RegExp(
    `\\[${escaped}\\]|\\((?:source:\\s*)?${escaped}\\)`,
    "i"
  );
  return regex.test(text);
}

function buildLongFieldContextWindows(
  recordedValue: string,
  rule: CompiledPhraseRule
): string[] {
  const tokens = tokenizeWithSpans(recordedValue);
  if (tokens.length === 0) return [];
  const windows: string[] = [];
  const phraseRegex = new RegExp(rule.sourcePattern, "gi");

  for (const match of recordedValue.matchAll(phraseRegex)) {
    const mStart = match.index ?? 0;
    const mEnd = mStart + match[0].length;
    let firstIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].end > mStart && tokens[i].start < mEnd) {
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
      }
    }
    if (firstIdx === -1 || lastIdx === -1) continue;

    // Require at least one neighboring word from the recorded context so an
    // unrelated use like "quiet neighborhood" never matches "quiet study lounge".
    const candidates: Array<[number, number]> = [
      [Math.max(0, firstIdx - 1), Math.min(tokens.length - 1, lastIdx + 1)],
      [firstIdx, Math.min(tokens.length - 1, lastIdx + 1)],
      [Math.max(0, firstIdx - 1), lastIdx],
      [firstIdx, Math.min(tokens.length - 1, lastIdx + 2)],
      [Math.max(0, firstIdx - 2), lastIdx],
    ];
    for (const [startIdx, endIdx] of candidates) {
      if (startIdx === firstIdx && endIdx === lastIdx) continue;
      windows.push(
        recordedValue.slice(tokens[startIdx].start, tokens[endIdx].end)
      );
    }
  }

  return Array.from(new Set(windows));
}

function findAttributedField(
  text: string,
  matchStart: number,
  matchEnd: number,
  rule: CompiledPhraseRule,
  recordFields?: FairHousingRecordFields,
  sourceField?: string | null
): string | null {
  if (!recordFields) return null;

  const candidateKeys = sourceField?.trim()
    ? sourceField
        .split(",")
        .map((key) => key.trim())
        .filter((key) => key.length > 0 && key in recordFields)
    : Object.keys(recordFields);

  for (const fieldName of candidateKeys) {
    const values = toStringList(recordFields[fieldName]);
    for (const value of values) {
      const checkRegex = new RegExp(rule.sourcePattern, "i");
      if (!checkRegex.test(value)) continue;

      if (value.length <= 60) {
        if (phraseOccursCoveringSpan(text, value, matchStart, matchEnd)) {
          return fieldName;
        }
      } else {
        const windows = buildLongFieldContextWindows(value, rule);
        if (
          windows.some((windowText) =>
            phraseOccursCoveringSpan(text, windowText, matchStart, matchEnd)
          )
        ) {
          return fieldName;
        }
        if (hasExplicitFieldCitation(text, fieldName)) {
          return fieldName;
        }
      }
    }
  }

  return null;
}

/**
 * Pure Fair Housing linter checking generated prose against
 * `fixtures/fair-housing-banned.json`. A phrase is attributed (non-warning) only
 * when backed in matching context by a recorded field.
 */
export function lintFairHousingProse(
  text: string,
  options?: {
    surface?: string;
    recordFields?: FairHousingRecordFields;
    sourceField?: string | null;
  }
): FairHousingLintResult {
  if (!text || !text.trim()) {
    return { clean: true, warnings: [], attributed: [], findings: [] };
  }

  const findings: FairHousingLintFinding[] = [];
  const surface = options?.surface ?? null;
  const sourceField = options?.sourceField ?? null;

  for (const rule of COMPILED_RULES) {
    rule.regex.lastIndex = 0;
    for (const match of text.matchAll(rule.regex)) {
      const start = match.index ?? 0;
      const matchedText = match[0];
      const end = start + matchedText.length;
      const attributedField = findAttributedField(
        text,
        start,
        end,
        rule,
        options?.recordFields,
        sourceField
      );
      findings.push({
        phrase: rule.entry.phrase,
        matchedText,
        start,
        end,
        surface,
        sourceField,
        attributed: attributedField !== null,
        attributedField,
        reason: rule.entry.reason,
        factualReplacement: rule.entry.factual_replacement,
        factualGuidance: rule.entry.factual_guidance,
      });
    }
  }

  findings.sort((a, b) => a.start - b.start || a.end - b.end);
  const warnings = findings.filter((f) => !f.attributed);
  const attributed = findings.filter((f) => f.attributed);

  return {
    clean: warnings.length === 0,
    warnings,
    attributed,
    findings,
  };
}

function matchInitialCase(original: string, replacement: string): string {
  if (!replacement) return "";
  if (original[0] && original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function shouldUseAn(nextWord: string): boolean {
  const lower = nextWord.toLowerCase();
  if (/^(?:hour|honest|honor|heir)/.test(lower)) return true;
  if (/^(?:uni|use|eur|one)/.test(lower)) return false;
  return /^[aeiou]/.test(lower);
}

/**
 * Rewrites unattributed banned phrases to objective, non-inventive factual
 * forms while preserving phrases genuinely attributed to a recorded field.
 */
export function rewriteFairHousingProse(
  text: string,
  options?: {
    surface?: string;
    recordFields?: FairHousingRecordFields;
    sourceField?: string | null;
  }
): FairHousingRewriteResult {
  const lint = lintFairHousingProse(text, options);
  if (lint.warnings.length === 0) {
    return { text, rewrites: [] };
  }

  let output = text;
  const rewrites: FairHousingRewriteItem[] = [];
  const ordered = [...lint.warnings].sort((a, b) => b.start - a.start);

  for (const warning of ordered) {
    const original = output.slice(warning.start, warning.end);
    let replacement = "";

    if (warning.factualReplacement) {
      replacement = matchInitialCase(original, warning.factualReplacement);
      output =
        output.slice(0, warning.start) + replacement + output.slice(warning.end);
    } else {
      const beforeRaw = output.slice(0, warning.start);
      const afterRaw = output.slice(warning.end);
      const startsSentence = /(?:^|[.!?\n]\s*)$/.test(beforeRaw);

      let before = beforeRaw;
      let after = afterRaw;

      // Trim single duplicate horizontal space left when removing a modifier
      if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
        after = after.replace(/^[ \t]+/, "");
      } else if (/[ \t]$/.test(before) && /^[,.;:!?]/.test(after)) {
        before = before.replace(/[ \t]+$/, "");
      } else if (startsSentence && /^[ \t]+/.test(after)) {
        after = after.replace(/^[ \t]+/, "");
      }

      // Fix indefinite article agreement ("an up-and-coming neighborhood" -> "a neighborhood")
      const articleMatch = before.match(/(^|[\s(\["'])(an?)([ \t]+)$/i);
      const nextWordMatch = after.match(/^([A-Za-z]+)/);
      if (articleMatch && nextWordMatch) {
        const expected = shouldUseAn(nextWordMatch[1]) ? "an" : "a";
        const adjusted =
          articleMatch[2][0] === articleMatch[2][0].toUpperCase()
            ? expected[0].toUpperCase() + expected.slice(1)
            : expected;
        if (adjusted !== articleMatch[2]) {
          before =
            before.slice(0, before.length - articleMatch[0].length) +
            articleMatch[1] +
            adjusted +
            articleMatch[3];
        }
      }

      // Preserve sentence capitalization when a leading modifier is removed
      if (startsSentence && /^[a-z]/.test(after)) {
        after = after[0].toUpperCase() + after.slice(1);
      }

      output = before + after;
    }

    rewrites.unshift({
      phrase: warning.phrase,
      original,
      replacement,
      reason: warning.reason,
      factualGuidance: warning.factualGuidance,
    });
  }

  output = output
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, " ")
        .replace(/[ \t]+([,.;:!?])/g, "$1")
        .replace(/^[ \t]+/, "")
        .trimEnd()
    )
    .join("\n");

  return { text: output, rewrites };
}

/**
 * Warnings emit automatically in dev/test and CI, or when explicitly opted in.
 * Production runtime stays quiet unless CI or FAIR_HOUSING_LINT_WARN=1 is set.
 */
export function shouldEmitFairHousingWarnings(): boolean {
  if (process.env.FAIR_HOUSING_LINT_WARN === "1") return true;
  if (Boolean(process.env.CI)) return true;
  return process.env.NODE_ENV !== "production";
}

function normalizeLintInput(
  input: FairHousingLintInput
): Array<{ text: string; sourceField?: string | null }> {
  if (typeof input === "string") {
    return [{ text: input }];
  }
  return input.map((entry) =>
    typeof entry === "string" ? { text: entry } : entry
  );
}

/**
 * Non-blocking Fair Housing lint check for generated prose surfaces.
 * Logs structured warnings in dev and CI, passes silently on clean or
 * attributed prose, and never throws or alters caller outputs.
 */
export function warnFairHousingProse(
  surface: FairHousingProseSurface | string,
  input: FairHousingLintInput,
  options?: {
    recordFields?: FairHousingRecordFields;
    logger?: (message: string) => void;
    forceWarn?: boolean;
  }
): FairHousingLintResult {
  const warnings: FairHousingLintFinding[] = [];
  const attributed: FairHousingLintFinding[] = [];
  const findings: FairHousingLintFinding[] = [];

  for (const item of normalizeLintInput(input)) {
    const result = lintFairHousingProse(item.text, {
      surface,
      recordFields: options?.recordFields,
      sourceField: item.sourceField ?? null,
    });
    warnings.push(...result.warnings);
    attributed.push(...result.attributed);
    findings.push(...result.findings);
  }

  if (
    warnings.length > 0 &&
    (options?.forceWarn || shouldEmitFairHousingWarnings())
  ) {
    const logger = options?.logger ?? console.warn;
    const detail = warnings
      .map(
        (w) =>
          `"${w.matchedText}" (phrase: "${w.phrase}"${w.sourceField ? `, source: ${w.sourceField}` : ""}) — ${w.factualGuidance}`
      )
      .join(" | ");
    logger(
      `[Fair Housing Lint][${surface}] ${warnings.length} unattributed warning(s): ${detail}`
    );
  }

  return {
    clean: warnings.length === 0,
    warnings,
    attributed,
    findings,
  };
}
