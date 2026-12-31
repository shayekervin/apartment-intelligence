import OpenAI from "openai";
import {
  FAIR_HOUSING_PROSE_PROMPT_RULE,
  extractCriteriaRecordFields,
  extractFollowUpRecordFields,
  extractPropertyRecordFields,
  mergeRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  emptyMatchCounts,
  getAuthoritativeVerificationDate,
  formatGroundedValue,
  formatVerificationStatus,
  groundRecordedProse,
  hasGroundedProse,
} from "@/lib/provenance";
import type { MatchCounts } from "@/types/domain";
import { withAnonDb, withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import {
  comparisonSynthesisSchema,
  extractedPreferencesSchema,
  followUpQuestionsSchema,
  getFollowUpDraftSchema,
  matchExplanationSchema,
} from "@/lib/validations/schemas";
import {
  computeSoftBudget,
  effectiveMonthlyCost,
  SOFT_BUDGET_INFERRED_CONFIDENCE,
} from "@/lib/config/budget";
import {
  getMissingRequiredFields,
  getNextRequiredQuestion,
  type RequiredMatchField,
} from "@/lib/config/completeness";
import { findMonthExpression, inferMoveInWindow } from "@/lib/config/move-in";
import type {
  ApartmentMatchResult,
  ClientRecord,
  CriteriaFieldProvenance,
  DraftChannelMetrics,
  DraftFieldCitation,
  DraftNumberLintResult,
  ExtractedSearchCriteria,
  FieldProvenanceEntry,
  FollowUpClientContext,
  FollowUpMatchRecord,
  PetsRequired,
  PropertyWithIntelligence,
  SearchRecord,
} from "@/types/domain";
import {
  buildChannelFollowUpDraft,
  calculateSmsSegments,
  lintDraftNumbers,
} from "./draft-hardening";
import { classifyMatchTier, evaluateDeterministicMatches } from "./matching";
import {
  buildMatchRationales,
  buildPropertyCaveats,
  buildStrengthsHighlights,
} from "./rationale";
import { assignRanksAndReasonChips } from "./reason-chips";
import {
  hydratePropertiesFromExecutor,
  hydratePropertiesFromSupabase,
} from "./properties";

export type AiProviderMode = "openai" | "deterministic-fallback";

export interface ChatHistoryItem {
  role: "renter" | "assistant";
  content: string;
}

function logOpenAiFallback(context: string, err: unknown): void {
  if (err && typeof err === "object") {
    const e = err as {
      status?: unknown;
      code?: unknown;
      type?: unknown;
      message?: unknown;
    };
    console.error(`[AI Locator][${context}] OpenAI fallback:`, {
      status: e.status ?? null,
      code: e.code ?? null,
      type: e.type ?? null,
      message: typeof e.message === "string" ? e.message : String(err),
    });
    return;
  }
  console.error(`[AI Locator][${context}] OpenAI fallback:`, String(err));
}

function parseNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) ? Math.round(val) : null;
  }
  if (typeof val === "string") {
    const cleaned = val.replace(/[$,\s]/g, "");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.round(num) : null;
  }
  return null;
}

function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const cleaned = val.replace(/[$,\s]/g, "");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function normalizeStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function unionStringLists(existingList: string[] | undefined, nextList: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...(existingList ?? []), ...nextList]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizeAmenityKey(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[-–—/\s]+/g, " ")
    .trim();
}

export function deduplicateAmenities(
  existingList: string[] | undefined,
  nextList: string[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...(existingList ?? []), ...nextList]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = normalizeAmenityKey(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

// Best-effort city-qualification list used by deduplicateNeighborhoods();
// city-suffix/prefix dedup applies only to these listed cities (expansion deferred).
const DFW_CITIES = [
  "Dallas",
  "Fort Worth",
  "Irving",
  "Frisco",
  "Plano",
  "Addison",
  "Arlington",
  "Richardson",
  "McKinney",
  "Grapevine",
];

const GENERIC_CITY_QUALIFIED_PREFIXES = new Set([
  "downtown",
  "midtown",
  "north",
  "south",
  "east",
  "west",
  "central",
  "upper",
  "lower",
  "near",
  "old",
  "historic",
  "greater",
]);

function escapeRegexLiteral(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const DFW_CITY_ALT = DFW_CITIES.map((c) =>
  escapeRegexLiteral(c.toLowerCase())
).join("|");

// Check the actual candidates, including saved and model-suggested cities outside DFW_CITIES.
function removeRejectedCities(criteria: ExtractedSearchCriteria, text: string): void {
  const kept = criteria.preferred_cities.filter((city) => {
    const name = escapeRegexLiteral(city.trim());
    const rejection = new RegExp(
      String.raw`\b(?:not(?:\s+in)?|anywhere\s+but|except|avoid|exclude|rule[ds]?\s+out|don['’]?t\s+want)\s+${name}\b|` +
      String.raw`\b${name}\s+(?:is\s+out|is\s+off\s+the\s+list|won['’]?t\s+work)\b`,
      "gi"
    );
    for (const match of text.matchAll(rejection)) {
      // "Haven't ruled out Dallas" and "don't exclude Plano" leave those options open.
      if (!/(?:\bnot|\bnever|n['’]t)\s+$/i.test(text.slice(0, match.index))) return false;
    }
    return true;
  });
  if (kept.length === criteria.preferred_cities.length) return;
  criteria.preferred_cities = kept;

  // Never cite a rejected city as the evidence for a remaining preference.
  const provenance = (criteria.field_provenance ??= {});
  delete provenance.preferred_cities;
  for (const city of kept) {
    const mention = text.match(new RegExp(`\\b${escapeRegexLiteral(city)}\\b`, "i"));
    if (mention) {
      setProvenance(provenance, "preferred_cities", {
        source_span: mention[0], method: "literal", confidence: 1,
      });
      break;
    }
  }
}

export function deduplicateNeighborhoods(
  existingList: string[] | undefined,
  nextList: string[]
): string[] {
  const normalize = (val: string) =>
    val.trim().toLowerCase().replace(/\s+/g, " ");
  const exactSeen = new Set<string>();
  const deduped: Array<{ raw: string; norm: string }> = [];
  for (const item of [...(existingList ?? []), ...nextList]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const norm = normalize(trimmed);
    if (!norm || exactSeen.has(norm)) continue;
    exactSeen.add(norm);
    deduped.push({ raw: trimmed, norm });
  }
  return deduped
    .filter(
      (candidate) =>
        !deduped.some((other) => {
          if (other.norm.length >= candidate.norm.length) return false;
          if (GENERIC_CITY_QUALIFIED_PREFIXES.has(other.norm)) return false;
          const otherEscaped = escapeRegexLiteral(other.norm);
          const isRedundantCityQualified = new RegExp(
            `^(?:${otherEscaped}(?:,\\s*|\\s+)(?:${DFW_CITY_ALT})|(?:${DFW_CITY_ALT})(?:,\\s*|\\s+)${otherEscaped})$`,
            "i"
          ).test(candidate.norm);
          return isRedundantCityQualified;
        })
    )
    .map((entry) => entry.raw);
}

function cleanNullableString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Parses free-text move-in expressions into structured month/year/flexible fields
 * while leaving the original move_in_date free text intact.
 */
export function parseMoveInDateText(
  text: string | null | undefined
): { month: number | null; year: number | null; flexible: boolean } {
  if (!text || typeof text !== "string") {
    return { month: null, year: null, flexible: false };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { month: null, year: null, flexible: false };
  }

  const flexible = /\b(?:flexible|anytime|open)\b/i.test(trimmed);

  const isoMatch = trimmed.match(
    /(?:^|[^0-9])(20[0-9]{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12][0-9]|3[01])(?:$|[^0-9])/
  );
  if (isoMatch) {
    return {
      month: Number(isoMatch[2]),
      year: Number(isoMatch[1]),
      flexible,
    };
  }

  const slashMatch = trimmed.match(
    /(?:^|[^0-9])(0?[1-9]|1[0-2])\/(?:(?:0?[1-9]|[12][0-9]|3[01])\/)?(20[0-9]{2})(?:$|[^0-9])/
  );
  if (slashMatch) {
    return {
      month: Number(slashMatch[1]),
      year: Number(slashMatch[2]),
      flexible,
    };
  }

  const monthMatch = findMonthExpression(trimmed, { requireFuzzyContext: false });
  const yearFallback = trimmed.match(/(?:^|[^0-9])(20[0-9]{2})(?:$|[^0-9])/);
  const month = monthMatch?.month ?? null;
  const year = monthMatch?.year ?? (yearFallback ? Number(yearFallback[1]) : null);

  return { month, year, flexible };
}

type DetectedBudget =
  | {
      kind: "range";
      budgetMin: number;
      budgetMax: number;
      soft: false;
      span: string;
    }
  | {
      kind: "single";
      budgetMax: number;
      soft: boolean;
      span: string;
    }
  | null;

const SHORTHAND_AMOUNT_ATOM =
  "\\d+(?:\\.\\d+)?\\s*(?:k|thousand|hundred|hundo)\\b(?!\\s*(?:sq\\.?\\s*ft|sqft|square\\s+feet|sf|feet|ft|lbs?|pounds?|miles?|mi)\\b)";
const PLAIN_AMOUNT_ATOM = "\\d{1,2},?\\d{3}|\\d{3,5}";
const BUDGET_AMOUNT_ATOM = `(?:${SHORTHAND_AMOUNT_ATOM}|${PLAIN_AMOUNT_ATOM})`;

// Remove only the earnings phrase so a separate rent amount still has its own qualifiers.
const INCOME_AMOUNT = String.raw`(?:\$\s*)?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:k|thousand|hundred|hundo))?\b`;
const INCOME_LABEL = String.raw`(?:(?:monthly|annual|yearly|gross|net)\s+)*(?:income|salary|take[-\s]+home(?:\s+pay)?)\b`;
const INCOME_VALUE = String.raw`(?:between\s+${INCOME_AMOUNT}\s+and\s+${INCOME_AMOUNT}|${INCOME_AMOUNT}(?:\s*(?:to|[-–—])\s*${INCOME_AMOUNT})?)`;
const INCOME_PHRASE = new RegExp(
  String.raw`\b(?:(?:I|we)\s+(?:make|earn)\b|${INCOME_LABEL})(?:\s+(?:is|of)|\s*[:=])?` +
  String.raw`(?:\s+(?:about|around|roughly|approximately|over|under|from))?\s*${INCOME_VALUE}|` +
  String.raw`(?:\b|(?=\$))${INCOME_AMOUNT}\s+(?:(?:a|per)\s+(?:month|year)\s+)?(?:in\s+)?${INCOME_LABEL}`,
  "gi"
);

function parseBudgetAmount(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const shorthandMatch = cleaned.match(
    /^(\d+(?:\.\d+)?)\s*(k|thousand|hundred|hundo)$/i
  );
  if (shorthandMatch) {
    const base = Number(shorthandMatch[1]);
    if (!Number.isFinite(base)) return null;
    const unit = shorthandMatch[2].toLowerCase();
    const multiplier = unit === "k" || unit === "thousand" ? 1000 : 100;
    const resolved = Math.round(base * multiplier);
    return resolved > 0 && resolved <= 50_000 ? resolved : null;
  }
  const plain = Number(cleaned);
  if (!Number.isFinite(plain)) return null;
  const resolved = Math.round(plain);
  return resolved > 0 && resolved <= 50_000 ? resolved : null;
}

/**
 * Detects budget statements and classifies firm vs. soft language per T1 rules:
 * 1. Explicit ranges and firm phrases ("max", "under", "up to", "can't go over",
 *    "ceiling", "budget of", or a bare number with no hedge) never expand.
 * 2. Soft phrases ("around", "about", "roughly", "ideally", "budget is",
 *    "somewhere near") expand via computeSoftBudget.
 *
 * Shorthand amounts (e.g. "1.5k", "18 hundred", "15 hundo") are checked before
 * plain numbers, and firm language is evaluated before soft language so phrases
 * like "budget is $1,500 max", "budget is under $1,500", "max budget is $1,500",
 * and "ideally under $1,500" stay firm.
 */
function detectBudgetLanguage(text: string): DetectedBudget {
  const rangePattern = new RegExp(
    `(?:(?:between|from)\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM})\\s*(?:and|to|-|–|—)\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM}))|(?:\\$?\\s*(${SHORTHAND_AMOUNT_ATOM})\\s*(?:to|-|–|—)\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM}))|(?:\\$\\s*(${PLAIN_AMOUNT_ATOM})\\s*(?:to|-|–|—)\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM}))`,
    "i"
  );
  const rangeMatch = text.match(rangePattern);
  if (rangeMatch) {
    const rawMin = rangeMatch[1] ?? rangeMatch[3] ?? rangeMatch[5];
    const rawMax = rangeMatch[2] ?? rangeMatch[4] ?? rangeMatch[6];
    const budgetMin = parseBudgetAmount(rawMin);
    const budgetMax = parseBudgetAmount(rawMax);
    if (budgetMin !== null && budgetMax !== null && budgetMin <= budgetMax) {
      return {
        kind: "range",
        budgetMin,
        budgetMax,
        soft: false,
        span: rangeMatch[0].trim(),
      };
    }
  }

  const firmTrailingMatch = text.match(
    new RegExp(
      `\\$?\\s*(${BUDGET_AMOUNT_ATOM})\\s*(?:\\/mo|per\\s+month|a\\s+month)?\\s*(?:max(?:imum)?|ceiling|hard\\s+cap|or\\s+less)\\b`,
      "i"
    )
  );
  if (firmTrailingMatch) {
    const budgetMax = parseBudgetAmount(firmTrailingMatch[1]);
    if (budgetMax !== null) {
      return {
        kind: "single",
        budgetMax,
        soft: false,
        span: firmTrailingMatch[0].trim(),
      };
    }
  }

  const firmPrefixMatch = text.match(
    new RegExp(
      `\\b(?:max(?:imum)?(?:\\s+(?:budget|rent))?(?:\\s+is|\\s+of)?|under|below|up\\s+to|at\\s+most|less\\s+than|no\\s+more\\s+than|can'?t\\s+go\\s+over|cannot\\s+go\\s+over|won'?t\\s+go\\s+over|ceiling(?:\\s+is|\\s+of)?|hard\\s+cap(?:\\s+is|\\s+of)?|budget\\s+of)\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM})`,
      "i"
    )
  );
  if (firmPrefixMatch) {
    const budgetMax = parseBudgetAmount(firmPrefixMatch[1]);
    if (budgetMax !== null) {
      return {
        kind: "single",
        budgetMax,
        soft: false,
        span: firmPrefixMatch[0].trim(),
      };
    }
  }

  const softMatch = text.match(
    new RegExp(
      `\\b(?:budget\\s+is(?:\\s+(?:around|about|roughly|ideally|somewhere\\s+near))?|around|about|roughly|ideally|somewhere\\s+near)(?:\\s+(?:around|about|roughly|ideally|somewhere\\s+near))?\\s*\\$?\\s*(${BUDGET_AMOUNT_ATOM})`,
      "i"
    )
  );
  if (softMatch) {
    const budgetMax = parseBudgetAmount(softMatch[1]);
    if (budgetMax !== null) {
      const hasHardBudgetQualifier =
        /\b(?:ceiling|hard\s+cap|can'?t\s+go\s+over|cannot\s+go\s+over|won'?t\s+go\s+over|or\s+less)\b/i.test(
          text
        );
      return {
        kind: "single",
        budgetMax,
        soft: !hasHardBudgetQualifier,
        span: softMatch[0].trim(),
      };
    }
  }

  const bareShorthandMatch = text.match(
    new RegExp(
      `\\$?\\s*(${SHORTHAND_AMOUNT_ATOM})(?:\\s*(?:\\/mo|per\\s+month|a\\s+month))?`,
      "i"
    )
  );
  if (bareShorthandMatch) {
    const budgetMax = parseBudgetAmount(bareShorthandMatch[1]);
    if (budgetMax !== null) {
      return {
        kind: "single",
        budgetMax,
        soft: false,
        span: bareShorthandMatch[0].trim(),
      };
    }
  }

  const bareMatch = text.match(
    new RegExp(
      `\\$\\s*(${PLAIN_AMOUNT_ATOM})(?:\\s*(?:\\/mo|per\\s+month|a\\s+month))?|\\b(${PLAIN_AMOUNT_ATOM})\\s*(?:\\/mo|per\\s+month|a\\s+month)\\b`,
      "i"
    )
  );
  if (bareMatch) {
    const rawNum = bareMatch[1] ?? bareMatch[2];
    const budgetMax = parseBudgetAmount(rawNum);
    if (budgetMax !== null) {
      return {
        kind: "single",
        budgetMax,
        soft: false,
        span: bareMatch[0].trim(),
      };
    }
  }

  return null;
}

const PET_ALLERGY_REGEX =
  /\b(?:allergic to|allergy to|can'?t be around|cannot be around)\s+(cats?|dogs?|pets?)\b/i;
const PET_ALLERGY_GLOBAL_REGEX =
  /\b(?:allergic to|allergy to|can'?t be around|cannot be around)\s+(cats?|dogs?|pets?)(?:\s*[-–—]\s*no\s+(?:cats?|dogs?|pets?))?\b/gi;
const PET_POLICY_PHRASE_GLOBAL_REGEX =
  /(?:\b(?:(?:pet|dog|cat)[- ]?friendly|pets?\s+allowed|pet\s+polic(?:y|ies)|dog[- ]?parks?|dog[- ]?runs?|cat[- ]?cafes?)\b|\bcat[- ]?café(?:s\b|(?![a-z])))/gi;
const NO_PETS_REGEX =
  /\b(?:no\s+pets?|pets?\s*[:=-]\s*none|pet[- ]?free|don'?t\s+(?:have|own)\s+(?:any\s+)?(?:pets?|animals?)|sin\s+mascotas|pas\s+d'?animaux)\b/i;
const NO_PETS_GLOBAL_REGEX =
  /\b(?:no\s+pets?|pets?\s*[:=-]\s*none|pet[- ]?free|don'?t\s+(?:have|own)\s+(?:any\s+)?(?:pets?|animals?)|sin\s+mascotas|pas\s+d'?animaux)\b/gi;

const DOG_ANIMAL_ATOM =
  "(?:dogg?s?(?![-\\s]+friendly\\b|[-\\s]+parks?\\b|[-\\s]+runs?\\b)|pupp(?:y|ies)|golden\\s+retre?i?e?vers?|retre?i?e?vers?|labradors?|labs?|hounds?|terriers?|husk(?:y|ies)|poodles?|bulldogs?|chihuahuas?|beagles?|shepherds?|corgis?|pit\\s*bulls?|pugs?|spaniels?|boxers?|doodles?|dachshunds?|rottweilers?|maltese|shih\\s*tzu|canines?|perr(?:o|a)s?|chiens?)";
const CAT_ANIMAL_ATOM =
  "(?:catt?s?(?![-\\s]+friendly\\b|[-\\s]+caf(?:es?\\b|é(?:s\\b|(?![a-z]))))|kitt(?:y|ies|ens?)|felines?|tabb(?:y|ies)|siamese|gat(?:o|a)s?|chats?)";
const OTHER_PET_ANIMAL_ATOM =
  "(?:rabbits?|bunn(?:y|ies)|birds?|parrots?|ferrets?|hamsters?|guinea\\s+pigs?|gerbils?|turtles?|tortoises?|lizards?|geckos?|snakes?|reptiles?|fish|hedgehogs?|chinchillas?|pigs?|pets?(?![-\\s]+friendly\\b|\\s+allowed\\b|\\s+polic(?:y|ies)\\b)|animals?|mascotas?|animaux)";
const ANY_PET_ANIMAL_ATOM = `(?:${DOG_ANIMAL_ATOM}|${CAT_ANIMAL_ATOM}|${OTHER_PET_ANIMAL_ATOM})`;

const DOG_MENTION_REGEX = new RegExp(`\\b${DOG_ANIMAL_ATOM}\\b`, "i");
const CAT_MENTION_REGEX = new RegExp(`\\b${CAT_ANIMAL_ATOM}\\b`, "i");
const OTHER_PET_MENTION_REGEX = new RegExp(
  `\\b${OTHER_PET_ANIMAL_ATOM}\\b`,
  "i"
);

const PET_MODIFIER_ATOM =
  "(?:(?:\\d+(?:\\s*(?:lbs?|pounds?|lb|yr|year|years|mo|month|months))?|[a-z]+)[\\s-]+){0,4}";
const PET_OWNERSHIP_CUE_REGEX = new RegExp(
  `\\b(?:(?:(?:i|we)\\s+(?:have|own|got|bring|am\\s+bringing|are\\s+bringing)|have|bringing|moving\\s+with|with|tengo)\\s+(?:(?:my|our|a|an|un|una|\\d+|one|two|three)\\s+)?|(?:my|our)\\s+|(?:\\d+|one|two|three)\\s+)${PET_MODIFIER_ATOM}${ANY_PET_ANIMAL_ATOM}\\b`,
  "i"
);

const PET_REMOVAL_PATTERN = `\\b(?:(?:re-?homed|gave\\s+away|not\\s+bringing|no\\s+longer\\s+(?:have|own|bringing|moving\\s+with)|don'?t\\s+(?:have|own))\\s+(?:(?:my|our|the|a|an|any)\\s+)?${ANY_PET_ANIMAL_ATOM}|(?:my|our|the)\\s+${ANY_PET_ANIMAL_ATOM}\\s+(?:passed\\s+away|died)|actually\\s+no\\s+pets?|no\\s+pets?\\s+(?:now|anymore|for\\s+now))\\b`;
const PET_REMOVAL_REGEX = new RegExp(PET_REMOVAL_PATTERN, "i");
const PET_REMOVAL_GLOBAL_REGEX = new RegExp(PET_REMOVAL_PATTERN, "gi");

function petMention(petType: PetsRequired, text: string): string | null {
  if (petType === "dog") return text.match(DOG_MENTION_REGEX)?.[0] ?? null;
  if (petType === "cat") return text.match(CAT_MENTION_REGEX)?.[0] ?? null;
  if (petType === "other") return text.match(OTHER_PET_MENTION_REGEX)?.[0] ?? null;
  return null;
}

function formatPetAllergyRestriction(match: RegExpMatchArray): string {
  const allergen = match[1].toLowerCase();
  const plural = allergen.endsWith("s") ? allergen : `${allergen}s`;
  return `${match[0].trim().toLowerCase()} - no ${plural}`;
}

export function classifyPetsRequired(petText: string | null | undefined): PetsRequired {
  if (!petText) return "unknown";
  const trimmed = petText.trim();
  if (!trimmed) return "unknown";
  if (/^none$/i.test(trimmed)) return "none";

  const withoutPolicyPhrases = trimmed.replace(
    PET_POLICY_PHRASE_GLOBAL_REGEX,
    " "
  );

  if (PET_ALLERGY_REGEX.test(withoutPolicyPhrases)) {
    const remaining = withoutPolicyPhrases
      .replace(PET_ALLERGY_GLOBAL_REGEX, " ")
      .replace(PET_REMOVAL_GLOBAL_REGEX, " ")
      .replace(/\bno\s+(?:cats?|dogs?|pets?)\b/gi, " ")
      .trim();
    if (!remaining || NO_PETS_REGEX.test(remaining)) {
      return "none";
    }
    if (/\b(?:dogs?|pupp(?:y|ies)|golden retrievers?|labradors?|hounds?|terriers?|husk(?:y|ies)|poodles?|bulldogs?)\b/i.test(remaining)) {
      return "dog";
    }
    if (/\b(?:cats?|kittens?)\b/i.test(remaining)) {
      return "cat";
    }
    if (OTHER_PET_MENTION_REGEX.test(remaining) || /\bother\b/i.test(remaining)) {
      return "other";
    }
    return "none";
  }

  const withoutRemovals = withoutPolicyPhrases.replace(
    PET_REMOVAL_GLOBAL_REGEX,
    " "
  );
  if (NO_PETS_REGEX.test(withoutRemovals)) {
    return "none";
  }
  if (/\b(?:dogs?|pupp(?:y|ies)|golden retrievers?|labradors?|hounds?|terriers?|husk(?:y|ies)|poodles?|bulldogs?)\b/i.test(withoutRemovals)) {
    return "dog";
  }
  if (/\b(?:cats?|kittens?)\b/i.test(withoutRemovals)) {
    return "cat";
  }
  if (
    OTHER_PET_MENTION_REGEX.test(withoutRemovals) ||
    /\bother\b/i.test(withoutRemovals)
  ) {
    return "other";
  }
  if (PET_REMOVAL_REGEX.test(withoutPolicyPhrases)) {
    return "none";
  }
  return "unknown";
}

function cleanProvenanceMap(val: unknown): CriteriaFieldProvenance {
  if (!val || typeof val !== "object" || Array.isArray(val)) return {};
  const out: CriteriaFieldProvenance = {};
  for (const [key, entry] of Object.entries(val as Record<string, unknown>)) {
    if (!key || key.length > 64 || !entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const method =
      e.method === "literal" || e.method === "inferred" || e.method === "default"
        ? e.method
        : null;
    const confidence =
      typeof e.confidence === "number" &&
      Number.isFinite(e.confidence) &&
      e.confidence >= 0 &&
      e.confidence <= 1
        ? e.confidence
        : null;
    const sourceSpan =
      e.source_span === null
        ? null
        : typeof e.source_span === "string"
          ? e.source_span.slice(0, 500)
          : null;
    if (method && confidence !== null) {
      out[key] = { source_span: sourceSpan, confidence, method };
    }
  }
  return out;
}

function parseNullableBool(val: unknown): boolean | null {
  if (typeof val === "boolean") return val;
  return null;
}

function normalizePetsRequired(val: unknown): PetsRequired | null {
  if (
    val === "none" ||
    val === "dog" ||
    val === "cat" ||
    val === "other" ||
    val === "unknown"
  ) {
    return val;
  }
  return null;
}

function setProvenance(
  map: CriteriaFieldProvenance,
  field: string,
  entry: FieldProvenanceEntry
): void {
  map[field] = {
    source_span: entry.source_span ? entry.source_span.slice(0, 500) : null,
    confidence: entry.confidence,
    method: entry.method,
  };
}

function conflictsWithMoveIn(
  date: string | null,
  month: number | null,
  year: number | null
): boolean {
  const parsed = parseMoveInDateText(date);
  return (parsed.month !== null && month !== null && parsed.month !== month) ||
    (parsed.year !== null && year !== null && parsed.year !== year);
}

export function normalizeAndMergeCriteria(
  raw: unknown,
  existing?: Partial<ExtractedSearchCriteria>
): ExtractedSearchCriteria | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  const rawProvenance = cleanProvenanceMap(r.field_provenance);
  const existingProvenance = cleanProvenanceMap(existing?.field_provenance);
  const isCurrentMethod = (field: string) =>
    rawProvenance[field]?.method === "literal" ||
    rawProvenance[field]?.method === "inferred";
  const isDefaultMethod = (field: string) =>
    rawProvenance[field]?.method === "default";

  const rawMaxCommute = parseNullableInt(r.maximum_commute_minutes);
  const newMoveInDateText = cleanNullableString(r.move_in_date);
  const rawMoveInDate = newMoveInDateText ?? existing?.move_in_date ?? null;
  const parsedNewMoveIn = newMoveInDateText
    ? parseMoveInDateText(newMoveInDateText)
    : null;
  const parsedExistingMoveIn = existing?.move_in_date
    ? parseMoveInDateText(existing.move_in_date)
    : null;
  const rawMoveInMonth = parseNullableInt(r.move_in_month);
  const validRawMoveInMonth =
    rawMoveInMonth !== null && rawMoveInMonth >= 1 && rawMoveInMonth <= 12
      ? rawMoveInMonth
      : null;
  const rawMoveInYear = parseNullableInt(r.move_in_year);
  const validRawMoveInYear =
    rawMoveInYear !== null && rawMoveInYear >= 1900 && rawMoveInYear <= 2100
      ? rawMoveInYear
      : null;
  const validRawMoveInFlexible = parseNullableBool(r.move_in_flexible);

  // Move-in corrections from the current message (literal/inferred or unannotated explicit value)
  // override existing_criteria; "default" or absent values fall back to existing_criteria.
  const mergedMoveInMonth =
    validRawMoveInMonth !== null && !isDefaultMethod("move_in_month")
      ? validRawMoveInMonth
      : parsedNewMoveIn?.month !== null &&
          parsedNewMoveIn?.month !== undefined &&
          !isDefaultMethod("move_in_date")
        ? parsedNewMoveIn.month
        : existing?.move_in_month ?? parsedExistingMoveIn?.month ?? null;

  const mergedMoveInYear =
    validRawMoveInYear !== null && !isDefaultMethod("move_in_year")
      ? validRawMoveInYear
      : parsedNewMoveIn?.year !== null &&
          parsedNewMoveIn?.year !== undefined &&
          !isDefaultMethod("move_in_date")
        ? parsedNewMoveIn.year
        : existing?.move_in_year ?? parsedExistingMoveIn?.year ?? null;

  const mergedMoveInFlexible =
    validRawMoveInFlexible !== null && isCurrentMethod("move_in_flexible")
      ? validRawMoveInFlexible
      : validRawMoveInFlexible !== null && isDefaultMethod("move_in_flexible")
        ? existing?.move_in_flexible ??
          parsedNewMoveIn?.flexible ??
          parsedExistingMoveIn?.flexible ??
          false
        : validRawMoveInFlexible === true
          ? true
          : parsedNewMoveIn?.flexible === true && !isDefaultMethod("move_in_date")
            ? true
            : existing?.move_in_flexible !== undefined
              ? existing.move_in_flexible
              : validRawMoveInFlexible ??
                parsedNewMoveIn?.flexible ??
                parsedExistingMoveIn?.flexible ??
                false;

  const rawBudgetSoft = parseNullableNumber(r.budget_soft);
  const rawPetsEnum = normalizePetsRequired(r.pets_required);
  const rawPetText =
    cleanNullableString(r.pet_requirements) ??
    existing?.pet_requirements ??
    null;
  const mergedPetsRequired: PetsRequired =
    (rawPetsEnum && rawPetsEnum !== "unknown" ? rawPetsEnum : null) ??
    (existing?.pets_required && existing.pets_required !== "unknown"
      ? existing.pets_required
      : null) ??
    classifyPetsRequired(rawPetText);

  const mergedProvenance: CriteriaFieldProvenance = { ...existingProvenance };
  for (const [key, entry] of Object.entries(rawProvenance)) {
    const existingEntry = existingProvenance[key];
    if (
      entry.method === "default" &&
      (existingEntry?.method === "literal" ||
        existingEntry?.method === "inferred")
    ) {
      continue;
    }
    mergedProvenance[key] = entry;
  }

  if (
    mergedPetsRequired !== "unknown" &&
    classifyPetsRequired(rawPetText) === mergedPetsRequired &&
    mergedProvenance.pets_required?.method !== "literal"
  ) {
    setProvenance(mergedProvenance, "pets_required", {
      source_span: mergedProvenance.pet_requirements?.source_span ?? rawPetText,
      confidence: 1,
      method: "literal",
    });
  }

  const staleDate = conflictsWithMoveIn(rawMoveInDate, mergedMoveInMonth, mergedMoveInYear);
  if (staleDate) delete mergedProvenance.move_in_date;

  const candidate = {
    preferred_cities: unionStringLists(
      existing?.preferred_cities,
      normalizeStringList(r.preferred_cities)
    ),
    preferred_neighborhoods: deduplicateNeighborhoods(
      existing?.preferred_neighborhoods,
      normalizeStringList(r.preferred_neighborhoods)
    ),
    commute_destination:
      cleanNullableString(r.commute_destination) ??
      existing?.commute_destination ??
      null,
    maximum_commute_minutes:
      (rawMaxCommute !== null && rawMaxCommute > 0 ? rawMaxCommute : null) ??
      existing?.maximum_commute_minutes ??
      null,
    budget_min:
      (() => {
        const v = parseNullableInt(r.budget_min);
        return v !== null && v >= 0 ? v : null;
      })() ??
      existing?.budget_min ??
      null,
    budget_max:
      (() => {
        const v = parseNullableInt(r.budget_max);
        return v !== null && v >= 0 ? v : null;
      })() ??
      existing?.budget_max ??
      null,
    budget_basis:
      r.budget_basis === "base_rent" || r.budget_basis === "total_monthly"
        ? r.budget_basis
        : existing?.budget_basis ?? "unknown",
    budget_soft:
      (rawBudgetSoft !== null && rawBudgetSoft >= 0 ? rawBudgetSoft : null) ??
      existing?.budget_soft ??
      null,
    bedroom_count:
      (() => {
        const v = parseNullableNumber(r.bedroom_count);
        return v !== null && v >= 0 && v <= 10 ? v : null;
      })() ??
      existing?.bedroom_count ??
      null,
    bathroom_count:
      (() => {
        const v = parseNullableNumber(r.bathroom_count);
        return v !== null && v >= 0 && v <= 10 ? v : null;
      })() ??
      existing?.bathroom_count ??
      null,
    amenities: deduplicateAmenities(
      existing?.amenities,
      normalizeStringList(r.amenities)
    ),
    pet_requirements: rawPetText,
    pets_required: mergedPetsRequired,
    parking_requirements:
      cleanNullableString(r.parking_requirements) ??
      existing?.parking_requirements ??
      null,
    parking_required:
      parseNullableBool(r.parking_required) ??
      existing?.parking_required ??
      null,
    lifestyle_preferences:
      cleanNullableString(r.lifestyle_preferences) ??
      existing?.lifestyle_preferences ??
      null,
    move_in_date: staleDate ? null : rawMoveInDate,
    move_in_month: mergedMoveInMonth,
    move_in_year: mergedMoveInYear,
    move_in_flexible: mergedMoveInFlexible,
    additional_requirements:
      cleanNullableString(r.additional_requirements) ??
      existing?.additional_requirements ??
      null,
    field_provenance: mergedProvenance,
  };

  const validated = extractedPreferencesSchema.safeParse(candidate);
  return validated.success ? validated.data : null;
}

function getPriorAssistantMessages(history?: ChatHistoryItem[]): string[] {
  if (!history || history.length === 0) return [];
  return history
    .filter((m, idx) => m.role === "assistant" && (idx > 0 || m.content.includes("?")))
    .map((m) => m.content);
}

function detectTopicsAskedInHistory(history?: ChatHistoryItem[]): Set<string> {
  const asked = new Set<string>();
  const assistantMessages = getPriorAssistantMessages(history);
  for (const content of assistantMessages) {
    if (/\b(budget|rent ceiling|price range|spend|per month|max rent)\b/i.test(content)) {
      asked.add("budget_max");
    }
    if (/\b(studio|1-bedroom|bedroom|bedrooms|layout)\b/i.test(content)) {
      asked.add("bedroom_count");
    }
    if (/\b(part of|neighborhood|commute hub|which area|where do you want)\b/i.test(content)) {
      asked.add("location");
    }
    if (/\b(when are you planning to move|move[- ]in date|moving in)\b/i.test(content)) {
      asked.add("move_in_date");
    }
    if (/\b(pets?|dog|cat|breed|weight policies)\b/i.test(content)) {
      asked.add("pet_requirements");
    }
  }
  return asked;
}

export const OPENAI_TIMEOUT_MS = 10_000;
export const OPENAI_MAX_RETRIES = 0;

export const OPENAI_MAX_TOKENS = {
  extractPreferences: 500,
  followUpQuestions: 250,
  matchExplanation: 300,
  comparisonReport: 2000,
  followUpDraftSms: 200,
  followUpDraftEmail: 450,
  conciergeReply: 300,
} as const;

let cachedOpenAiClient: { apiKey: string; client: OpenAI } | null = null;

export function getOpenAiClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    cachedOpenAiClient = null;
    return null;
  }
  if (cachedOpenAiClient && cachedOpenAiClient.apiKey === apiKey) {
    return cachedOpenAiClient.client;
  }
  const client = new OpenAI({
    apiKey,
    timeout: OPENAI_TIMEOUT_MS,
    maxRetries: OPENAI_MAX_RETRIES,
  });
  cachedOpenAiClient = { apiKey, client };
  return client;
}

export function resetOpenAiClientForTests(): void {
  cachedOpenAiClient = null;
}

function getModelName(): string {
  return process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
}

const DFW_NEIGHBORHOODS = [
  "Uptown",
  "Deep Ellum",
  "Victory Park",
  "Bishop Arts",
  "Oak Cliff",
  "Knox-Henderson",
  "Lower Greenville",
  "Design District",
  "Las Colinas",
  "Addison Circle",
  "Near Southside",
  "Clearfork",
  "Legacy West",
  "Frisco Square",
];

function deterministicExtractPreferences(
  text: string,
  detectedBudget: DetectedBudget,
  existing?: Partial<ExtractedSearchCriteria>,
  history?: ChatHistoryItem[],
  options?: { now?: Date }
): ExtractedSearchCriteria {
  const lower = text.toLowerCase();
  const provenance: CriteriaFieldProvenance = {
    ...cleanProvenanceMap(existing?.field_provenance),
  };

  const cities = new Set<string>(existing?.preferred_cities ?? []);
  const matchedCities: string[] = [];
  for (const city of DFW_CITIES) {
    const cityMatch = text.match(new RegExp(`\\b${city.toLowerCase()}\\b`, "i"));
    if (cityMatch) {
      cities.add(city);
      matchedCities.push(cityMatch[0]);
    }
  }
  if (matchedCities.length > 0) {
    setProvenance(provenance, "preferred_cities", {
      source_span: matchedCities.join(", "),
      confidence: 1,
      method: "literal",
    });
  }

  const neighborhoods = new Set<string>(existing?.preferred_neighborhoods ?? []);
  const matchedNeighborhoods: string[] = [];
  for (const n of DFW_NEIGHBORHOODS) {
    const idx = lower.indexOf(n.toLowerCase());
    if (idx !== -1) {
      neighborhoods.add(n);
      matchedNeighborhoods.push(text.slice(idx, idx + n.length));
    }
  }
  if (matchedNeighborhoods.length > 0) {
    setProvenance(provenance, "preferred_neighborhoods", {
      source_span: matchedNeighborhoods.join(", "),
      confidence: 1,
      method: "literal",
    });
  }

  // Budget extraction with T1 soft-budget rules (firm checked before soft)
  let budgetMin = existing?.budget_min ?? null;
  let budgetMax = existing?.budget_max ?? null;
  let budgetSoft = existing?.budget_soft ?? null;

  let budgetBasis = existing?.budget_basis ?? "unknown";
  const basisPhrase = Array.from(text.matchAll(
    /\b(?:(?:including|with|plus|before)\s+(?:required\s+)?(?:monthly\s+)?fees|all[- ]in|total\s+monthly|rent\s+only|base\s+rent)\b/gi
  )).at(-1)?.[0];
  if (basisPhrase) {
    budgetBasis = /^(?:rent|base|before)/i.test(basisPhrase) ? "base_rent" : "total_monthly";
    setProvenance(provenance, "budget_basis", {
      source_span: basisPhrase,
      confidence: 1,
      method: "literal",
    });
  }

  if (detectedBudget) {
    if (detectedBudget.kind === "range") {
      budgetMin = detectedBudget.budgetMin;
      budgetMax = detectedBudget.budgetMax;
      budgetSoft = null;
      setProvenance(provenance, "budget_min", {
        source_span: detectedBudget.span,
        confidence: 1,
        method: "literal",
      });
      setProvenance(provenance, "budget_max", {
        source_span: detectedBudget.span,
        confidence: 1,
        method: "literal",
      });
      delete provenance.budget_soft;
    } else if (detectedBudget.soft) {
      budgetMax = detectedBudget.budgetMax;
      budgetSoft = computeSoftBudget(budgetMax);
      setProvenance(provenance, "budget_max", {
        source_span: detectedBudget.span,
        confidence: 1,
        method: "literal",
      });
      setProvenance(provenance, "budget_soft", {
        source_span: detectedBudget.span,
        confidence: SOFT_BUDGET_INFERRED_CONFIDENCE,
        method: "inferred",
      });
    } else {
      budgetMax = detectedBudget.budgetMax;
      budgetSoft = null;
      setProvenance(provenance, "budget_max", {
        source_span: detectedBudget.span,
        confidence: 1,
        method: "literal",
      });
      delete provenance.budget_soft;
    }
  }

  // Bedrooms extraction (handles hyphenated forms like "1-bedroom", "2-br", etc.)
  let bedroomCount = existing?.bedroom_count ?? null;
  const studioMatch = text.match(/\bstudio\b/i);
  const oneBedMatch = text.match(
    /\b(?:one[-\s]?bed(?:room)?s?|1[-\s]*(?:br|bed|bd|bedroom)s?)\b/i
  );
  const twoBedMatch = text.match(
    /\b(?:two[-\s]?bed(?:room)?s?|2[-\s]*(?:br|bed|bd|bedroom)s?)\b/i
  );
  const threeBedMatch = text.match(
    /\b(?:three[-\s]?bed(?:room)?s?|3[-\s]*(?:br|bed|bd|bedroom)s?)\b/i
  );
  if (studioMatch) {
    bedroomCount = 0;
    setProvenance(provenance, "bedroom_count", {
      source_span: studioMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (oneBedMatch) {
    bedroomCount = 1;
    setProvenance(provenance, "bedroom_count", {
      source_span: oneBedMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (twoBedMatch) {
    bedroomCount = 2;
    setProvenance(provenance, "bedroom_count", {
      source_span: twoBedMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (threeBedMatch) {
    bedroomCount = 3;
    setProvenance(provenance, "bedroom_count", {
      source_span: threeBedMatch[0],
      confidence: 1,
      method: "literal",
    });
  }

  // Bathrooms extraction (handles hyphenated forms like "1.5-bath")
  let bathroomCount = existing?.bathroom_count ?? null;
  const bathMatch = text.match(/\b(\d(?:\.5)?)[-\s]*(?:ba|bath|bathroom)s?\b/i);
  const twoBathMatch = text.match(/\btwo[-\s]?bath/i);
  const oneBathMatch = text.match(/\bone[-\s]?bath/i);
  if (bathMatch) {
    bathroomCount = Number(bathMatch[1]);
    setProvenance(provenance, "bathroom_count", {
      source_span: bathMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (twoBathMatch) {
    bathroomCount = 2;
    setProvenance(provenance, "bathroom_count", {
      source_span: twoBathMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (oneBathMatch) {
    bathroomCount = 1;
    setProvenance(provenance, "bathroom_count", {
      source_span: oneBathMatch[0],
      confidence: 1,
      method: "literal",
    });
  }

  // Move-in date & window inference (America/Chicago; keeps free-text move_in_date intact)
  let moveInDate = existing?.move_in_date ?? null;
  let moveInMonth = existing?.move_in_month ?? null;
  let moveInYear = existing?.move_in_year ?? null;
  let moveInFlexible = Boolean(existing?.move_in_flexible);

  const inferredMoveIn = inferMoveInWindow(text, { now: options?.now });
  if (inferredMoveIn.moveInDateText) {
    moveInDate = inferredMoveIn.moveInDateText;
    setProvenance(provenance, "move_in_date", {
      source_span: inferredMoveIn.matchedSpan ?? inferredMoveIn.moveInDateText,
      confidence: 1,
      method: "literal",
    });
  }
  if (inferredMoveIn.month !== null && inferredMoveIn.monthProvenance) {
    moveInMonth = inferredMoveIn.month;
    setProvenance(provenance, "move_in_month", inferredMoveIn.monthProvenance);
    if (!inferredMoveIn.flexible) {
      moveInFlexible = false;
      setProvenance(provenance, "move_in_flexible", {
        source_span: inferredMoveIn.matchedSpan ?? inferredMoveIn.moveInDateText,
        confidence: 1,
        method: "inferred",
      });
    }
  }
  if (inferredMoveIn.year !== null && inferredMoveIn.yearProvenance) {
    moveInYear = inferredMoveIn.year;
    setProvenance(provenance, "move_in_year", inferredMoveIn.yearProvenance);
  }
  if (inferredMoveIn.flexible && inferredMoveIn.flexibleProvenance) {
    moveInFlexible = true;
    setProvenance(
      provenance,
      "move_in_flexible",
      inferredMoveIn.flexibleProvenance
    );
  }

  // Parking extraction
  let parking = existing?.parking_requirements ?? null;
  let parkingRequired = existing?.parking_required ?? null;
  const noParkingMatch = text.match(
    /\bno\s+parking(?:\s+needed)?\b|\bdon'?t\s+need\s+parking\b|\bno\s+car\b/i
  );
  const coveredMatch =
    text.match(/\bcovered\s+(?:parking|garage|carport|spot)\b/i) ??
    (/\bcovered\b/i.test(text) && /\bpark/i.test(text)
      ? text.match(/\bcovered\b/i)
      : null);
  const garageMatch = text.match(/\bgarage\b/i);
  const carportMatch = text.match(/\bcarport\b/i);
  const requireParkingMatch = text.match(
    /\b(?:need|needs|require|required|must\s+have)\s+(?:a\s+)?parking\b/i
  );
  if (noParkingMatch) {
    parking = "No preference";
    parkingRequired = false;
    setProvenance(provenance, "parking_requirements", {
      source_span: noParkingMatch[0],
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "parking_required", {
      source_span: noParkingMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (coveredMatch) {
    parking = "Covered";
    parkingRequired = true;
    setProvenance(provenance, "parking_requirements", {
      source_span: coveredMatch[0],
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "parking_required", {
      source_span: coveredMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (garageMatch) {
    parking = "Garage";
    parkingRequired = true;
    setProvenance(provenance, "parking_requirements", {
      source_span: garageMatch[0],
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "parking_required", {
      source_span: garageMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (carportMatch) {
    parking = "Carport";
    parkingRequired = true;
    setProvenance(provenance, "parking_requirements", {
      source_span: carportMatch[0],
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "parking_required", {
      source_span: carportMatch[0],
      confidence: 1,
      method: "literal",
    });
  } else if (requireParkingMatch) {
    parkingRequired = true;
    setProvenance(provenance, "parking_required", {
      source_span: requireParkingMatch[0],
      confidence: 1,
      method: "literal",
    });
  }

  // Amenities extraction
  const amenities = new Set<string>(existing?.amenities ?? []);
  const matchedAmenities: string[] = [];
  const amenityPatterns: Array<[RegExp, string]> = [
    [/\b(?:gym|fitness(?:\s+center)?|workout)\b/i, "Gym"],
    [/\bpool\b/i, "Pool"],
    [/\b(?:washer|dryer|w\/d|in-unit laundry)\b/i, "In-Unit Washer/Dryer"],
    [/\b(?:dog\s+park|dog\s+run|pet\s+wash)\b/i, "Dog Park"],
    [/\b(?:coworking|work\s+from\s+home|business\s+center)\b/i, "Coworking Lounge"],
    [/\b(?:ev\s+charg|electric\s+vehicle)\b/i, "EV Charging"],
    [/\bconcierge\b/i, "24/7 Concierge"],
    [/\b(?:trail|katy\s+trail)\b/i, "Trail Access"],
  ];
  for (const [regex, label] of amenityPatterns) {
    const match = text.match(regex);
    if (match) {
      amenities.add(label);
      matchedAmenities.push(match[0]);
    }
  }
  if (matchedAmenities.length > 0) {
    setProvenance(provenance, "amenities", {
      source_span: matchedAmenities.join(", "),
      confidence: 1,
      method: "literal",
    });
  }

  // Commute destination & max minutes
  let commuteDestination = existing?.commute_destination ?? null;
  const commuteMatch = text.match(
    /\b(?:work|working|commute|commuting|office|job)\s+(?:is\s+)?(?:in|near|at|to)?\s*(downtown(?:\s+dallas|\s+fort\s+worth)?|las\s+colinas|uptown|legacy\s+west|dfw\s+airport|medical\s+district|plano|frisco|irving|addison)\b/i
  );
  if (commuteMatch) {
    const rawDest = commuteMatch[1].trim();
    if (/^downtown$/i.test(rawDest)) {
      commuteDestination = cities.has("Fort Worth")
        ? "Downtown Fort Worth"
        : "Downtown Dallas";
    } else {
      commuteDestination = rawDest.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    setProvenance(provenance, "commute_destination", {
      source_span: commuteMatch[0],
      confidence: 1,
      method: "literal",
    });
  }

  let maxCommute = existing?.maximum_commute_minutes ?? null;
  const minMatch =
    text.match(/\b(\d{1,2})\s*(?:-|\s)?(?:min|minute)s?\s+commute\b/i) ||
    text.match(/\bwithin\s+(\d{1,2})\s*(?:min|minute)s?\b/i);
  if (minMatch) {
    maxCommute = Number(minMatch[1]);
    setProvenance(provenance, "maximum_commute_minutes", {
      source_span: minMatch[0],
      confidence: 1,
      method: "literal",
    });
  }

  // Pet extraction (strict word boundaries so words like "labeled" never match;
  // allergy guard runs before ownership match so "allergic to cats" never classifies as owning a cat)
  let petRequirements = existing?.pet_requirements ?? null;
  const existingConfirmedPet =
    existing?.pets_required &&
    existing.pets_required !== "unknown" &&
    existing.pets_required !== "none"
      ? existing.pets_required
      : null;
  let petsRequired: PetsRequired =
    existing?.pets_required && existing.pets_required !== "unknown"
      ? existing.pets_required
      : classifyPetsRequired(petRequirements);
  const allergyMatch = text.match(PET_ALLERGY_REGEX);
  const textWithoutAllergies = text.replace(PET_ALLERGY_GLOBAL_REGEX, " ");
  const textWithoutPolicyPhrases = textWithoutAllergies.replace(
    PET_POLICY_PHRASE_GLOBAL_REGEX,
    " "
  );
  const removalMatch = textWithoutPolicyPhrases.match(PET_REMOVAL_REGEX);
  const textForPetOwnership = textWithoutPolicyPhrases.replace(
    PET_REMOVAL_GLOBAL_REGEX,
    " "
  );
  const noPetMatch = textForPetOwnership.match(NO_PETS_REGEX);
  const ownedPetMatch = textForPetOwnership
    .replace(NO_PETS_GLOBAL_REGEX, " ")
    .match(
      /\b(?:\d+\s+)?(?:dogs?|cats?|pupp(?:y|ies)|golden retrievers?|labradors?|pets?)\b(?:\s*\([^)]+\)|\s+\d+\s*(?:lbs?|pounds?))?/i
    );
  if ((removalMatch || noPetMatch) && !ownedPetMatch) {
    const clearSpan =
      removalMatch?.[0] ?? noPetMatch?.[0] ?? allergyMatch?.[0] ?? null;
    petRequirements = allergyMatch
      ? formatPetAllergyRestriction(allergyMatch)
      : "No pets";
    petsRequired = "none";
    setProvenance(provenance, "pet_requirements", {
      source_span: allergyMatch ? allergyMatch[0] : clearSpan,
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "pets_required", {
      source_span: clearSpan,
      confidence: 1,
      method: "literal",
    });
  } else if (allergyMatch) {
    const allergyNote = formatPetAllergyRestriction(allergyMatch);
    if (ownedPetMatch) {
      const ownedText = ownedPetMatch[0].trim();
      petRequirements = `${ownedText} (${allergyNote})`.slice(0, 500);
      petsRequired = classifyPetsRequired(ownedText);
      setProvenance(provenance, "pet_requirements", {
        source_span: `${ownedText}; ${allergyMatch[0]}`,
        confidence: 1,
        method: "literal",
      });
      setProvenance(provenance, "pets_required", {
        source_span: ownedText,
        confidence: 1,
        method: "literal",
      });
    } else if (existingConfirmedPet !== null) {
      petsRequired = existingConfirmedPet;
      petRequirements =
        !petRequirements ||
        /^no\s+pets?$/i.test(petRequirements.trim()) ||
        petRequirements.trim().toLowerCase() ===
          allergyMatch[0].trim().toLowerCase()
          ? allergyNote
          : PET_ALLERGY_REGEX.test(petRequirements)
            ? petRequirements
            : `${petRequirements} (${allergyNote})`.slice(0, 500);
      setProvenance(provenance, "pet_requirements", {
        source_span: allergyMatch[0],
        confidence: 1,
        method: "literal",
      });
    } else {
      petRequirements = allergyNote;
      petsRequired = "none";
      setProvenance(provenance, "pet_requirements", {
        source_span: allergyMatch[0],
        confidence: 1,
        method: "literal",
      });
      setProvenance(provenance, "pets_required", {
        source_span: allergyMatch[0],
        confidence: 1,
        method: "literal",
      });
    }
  } else if (ownedPetMatch) {
    petRequirements = ownedPetMatch[0].trim();
    petsRequired = classifyPetsRequired(petRequirements);
    setProvenance(provenance, "pet_requirements", {
      source_span: petRequirements,
      confidence: 1,
      method: "literal",
    });
    setProvenance(provenance, "pets_required", {
      source_span: petRequirements,
      confidence: 1,
      method: "literal",
    });
  }

  // Context-aware short-reply parsing against the immediately preceding assistant question
  const lastAssistantMsg = history
    ? [...history].reverse().find((m) => m.role === "assistant")?.content
    : undefined;
  if (lastAssistantMsg) {
    const isShortNegative =
      /(?:^|[\s,;])(?:n|no|nope|nah|none|not really|neither|no pets?|don'?t have any)(?:\b|[.!?,]|$)/i.test(
        text.trim()
      );
    if (/\bpets?|dog|cat|breed\b/i.test(lastAssistantMsg) && isShortNegative && !petRequirements) {
      petRequirements = "No pets";
      petsRequired = "none";
      setProvenance(provenance, "pet_requirements", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
      setProvenance(provenance, "pets_required", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
    }
    if (/\bparking|garage|covered\b/i.test(lastAssistantMsg) && isShortNegative && !parking) {
      parking = "No preference";
      parkingRequired = false;
      setProvenance(provenance, "parking_requirements", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
      setProvenance(provenance, "parking_required", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
    }
    if (
      /\bmove[-\s]?in|when\b/i.test(lastAssistantMsg) &&
      /\b(?:flexible|anytime|not sure|open)\b/i.test(text) &&
      !moveInDate
    ) {
      moveInDate = "Flexible";
      moveInFlexible = true;
      moveInMonth = null;
      moveInYear = null;
      setProvenance(provenance, "move_in_date", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
      setProvenance(provenance, "move_in_flexible", {
        source_span: text.trim(),
        confidence: 1,
        method: "inferred",
      });
    }
    if (/\b(?:studio|bedroom|layout)\b/i.test(lastAssistantMsg) && bedroomCount === null) {
      const trimmed = text.trim().toLowerCase();
      if (trimmed === "1" || /\b1\b/.test(trimmed)) bedroomCount = 1;
      else if (trimmed === "2" || /\b2\b/.test(trimmed)) bedroomCount = 2;
      else if (trimmed === "3" || /\b3\b/.test(trimmed)) bedroomCount = 3;
      else if (trimmed === "0" || trimmed === "studio") bedroomCount = 0;
      if (bedroomCount !== null) {
        setProvenance(provenance, "bedroom_count", {
          source_span: text.trim(),
          confidence: 1,
          method: "inferred",
        });
      }
    }
    if (/\bwhich\s+year\b/i.test(lastAssistantMsg) && moveInYear === null) {
      const yearMatch = text.match(/\b(20[0-9]{2})\b/);
      if (yearMatch) {
        moveInYear = Number(yearMatch[1]);
        setProvenance(provenance, "move_in_year", {
          source_span: yearMatch[1],
          confidence: 1,
          method: "literal",
        });
      }
    }
  }

  if (conflictsWithMoveIn(moveInDate, moveInMonth, moveInYear)) {
    moveInDate = null;
    delete provenance.move_in_date;
  }

  return extractedPreferencesSchema.parse({
    preferred_cities: Array.from(cities),
    preferred_neighborhoods: deduplicateNeighborhoods(
      undefined,
      Array.from(neighborhoods)
    ),
    commute_destination: commuteDestination,
    maximum_commute_minutes: maxCommute,
    budget_min: budgetMin,
    budget_max: budgetMax,
    budget_soft: budgetSoft,
    budget_basis: budgetBasis,
    bedroom_count: bedroomCount,
    bathroom_count: bathroomCount,
    amenities: deduplicateAmenities(undefined, Array.from(amenities)),
    pet_requirements: petRequirements,
    pets_required: petsRequired,
    parking_requirements: parking,
    parking_required: parkingRequired,
    lifestyle_preferences: existing?.lifestyle_preferences ?? null,
    move_in_date: moveInDate,
    move_in_month: moveInMonth,
    move_in_year: moveInYear,
    move_in_flexible: moveInFlexible,
    additional_requirements: existing?.additional_requirements ?? null,
    field_provenance: provenance,
  });
}

// Validate both model citations and synthesized fallback spans against renter words.
function groundSourceSpans(
  preferences: ExtractedSearchCriteria,
  message: string,
  history?: ChatHistoryItem[],
  baseline?: ExtractedSearchCriteria
): void {
  const provenance = (preferences.field_provenance ??= {});
  const renterTexts = [
    message,
    ...(history ?? []).filter((item) => item.role === "renter").map((item) => item.content),
  ];
  function quote(span?: string | null): string | null {
    if (!span?.trim()) return null;
    for (const text of renterTexts) {
      const index = text.toLowerCase().indexOf(span.toLowerCase());
      if (index >= 0) return text.slice(index, index + span.length);
    }
    return null;
  }

  for (const [field, entry] of Object.entries(provenance)) {
    const key = field as keyof ExtractedSearchCriteria;
    const fallback = baseline && baseline[key] === preferences[key]
      ? baseline.field_provenance?.[field]?.source_span
      : null;
    entry.source_span = quote(entry.source_span) ?? quote(fallback);
  }

  const pets = preferences.pets_required;
  if (pets === "unknown") {
    setProvenance(provenance, "pets_required", {
      method: "default", confidence: 0, source_span: null,
    });
  } else if (pets && classifyPetsRequired(preferences.pet_requirements) === pets) {
    const span = provenance.pets_required?.source_span ??
      provenance.pet_requirements?.source_span ??
      quote(preferences.pet_requirements);
    if (span) {
      setProvenance(provenance, "pets_required", {
        method: "literal", confidence: 1, source_span: span,
      });
    }
  }
}

/**
 * 1. extractRenterPreferences
 * Transforms conversational renter input into schema-validated housing criteria.
 */
export async function extractRenterPreferences(
  conversationInput: string,
  existingCriteria?: Partial<ExtractedSearchCriteria>,
  history?: ChatHistoryItem[],
  options?: { now?: Date }
): Promise<{
  preferences: ExtractedSearchCriteria;
  provider: AiProviderMode;
}> {
  const incomeAmounts = new Set<number>();
  const budgetText = conversationInput.replace(INCOME_PHRASE, (phrase) => {
    for (const amount of phrase.matchAll(new RegExp(INCOME_AMOUNT, "gi"))) {
      const value = parseBudgetAmount(amount[0].replace("$", ""));
      if (value !== null) incomeAmounts.add(value);
    }
    return " ";
  });
  const detectedBudget = detectBudgetLanguage(budgetText);
  const baseline = deterministicExtractPreferences(
    conversationInput,
    detectedBudget,
    existingCriteria,
    history,
    options
  );
  removeRejectedCities(baseline, conversationInput);
  groundSourceSpans(baseline, conversationInput, history);
  const client = getOpenAiClient();

  if (!client) {
    return { preferences: baseline, provider: "deterministic-fallback" };
  }

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0,
      max_tokens: OPENAI_MAX_TOKENS.extractPreferences,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You extract structured Dallas–Fort Worth apartment search preferences into strict JSON matching these keys:
preferred_cities (string[]), preferred_neighborhoods (string[]), commute_destination (string|null), maximum_commute_minutes (int|null), budget_min (int|null), budget_max (int|null), budget_soft (number|null), budget_basis ("base_rent"|"total_monthly"|"unknown"), bedroom_count (number|null; 0 for studio), bathroom_count (number|null), amenities (string[]), pet_requirements (string|null), pets_required ("none"|"dog"|"cat"|"other"|"unknown"), parking_requirements (string|null), parking_required (boolean|null), lifestyle_preferences (string|null), move_in_date (string|null), move_in_month (int 1-12|null), move_in_year (int|null), move_in_flexible (boolean), additional_requirements (string|null), field_provenance (object keyed by field name with {source_span: string|null, confidence: 0..1, method: "literal"|"inferred"|"default"}).
Rules:
- Interpret short contextual replies (like "no", "yes", "1", "flexible") against the immediately preceding assistant question in recent_history (for example, "no" after a pets question -> pet_requirements: "No pets", pets_required: "none").
- Keep move_in_date as the free-text phrasing while extracting move_in_month, move_in_year, and move_in_flexible where stated.
- Preserve all already-confirmed values from existing_criteria unless the renter explicitly updates them.
- Exclude cities the renter explicitly rules out, even if previously preferred.
- Never treat earnings as rent or estimate a rent budget from income.
- Always return JSON arrays ([] when empty, never null) for preferred_cities, preferred_neighborhoods, and amenities, and plain numbers (not currency strings) for numeric fields.
- Set budget_basis to total_monthly for "including fees", "including required fees", "all-in", "with fees", "plus fees", or "total monthly". Use base_rent for "rent only", "base rent", or "before fees". Otherwise preserve an explicit previous basis or use unknown. Cite the exact phrase in field_provenance.budget_basis.
- Never expand budget_soft on firm budget language ("max", "under", "up to", "can't go over", "ceiling", or bare numbers); soft language only is expanded server-side.
- Return compact single-line JSON (no pretty-printing) and include field_provenance entries ONLY for fields explicitly stated or updated in renter_message.
- Copy source_span verbatim from renter text, including typos, or use null. Never cite a field name. For stated pets including no pets, cite the same phrase for pets_required with method literal and confidence 1.
- Use null (never 0) for omitted numeric fields: set bedroom_count to 0 ONLY when "studio" or "0 bed" is explicitly stated, set budget_min ONLY when an explicit range or minimum rent is stated, and set pets_required to "unknown" when pets are not mentioned in renter_message or existing_criteria.
- Fair Housing compliance: NEVER extract or infer protected characteristics (race, religion, national origin, sex, familial status, disability). Never invent requirements not stated by the renter.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            existing_criteria: existingCriteria ?? {},
            recent_history: history?.slice(-8) ?? [],
            renter_message: conversationInput,
          }),
        },
      ],
    });

    const content = completion.choices[0]?.message?.content;
    if (!content) {
      logOpenAiFallback("extractRenterPreferences", "Empty completion content");
      return { preferences: baseline, provider: "deterministic-fallback" };
    }
    const rawParsed = JSON.parse(content);
    if (budgetText !== conversationInput && rawParsed && typeof rawParsed === "object") {
      // Keep independently quoted rent (including amounts spelled out in words).
      // Otherwise fall back to the budget parsed without earnings, or the prior budget.
      for (const key of ["budget_min", "budget_max", "budget_soft"]) {
        const value = parseNullableInt(rawParsed[key]);
        const span = cleanNullableString(rawParsed.field_provenance?.[key]?.source_span);
        if (value !== null && !incomeAmounts.has(value) && span && budgetText.includes(span)) {
          continue;
        }
        delete rawParsed[key];
        delete rawParsed.field_provenance?.[key];
      }
    }
    const merged = normalizeAndMergeCriteria(rawParsed, baseline);
    if (!merged) {
      logOpenAiFallback("extractRenterPreferences", "Schema normalization failed");
      return { preferences: baseline, provider: "deterministic-fallback" };
    }

    // Deterministic soft-budget and budget_min guard: model output may never expand firm
    // language, invent a soft budget ceiling outside T1 rules, or default budget_min to 0.
    const guardProvenance: CriteriaFieldProvenance = {
      ...(merged.field_provenance ?? {}),
    };
    let guardedBudgetMin = merged.budget_min;
    const hasExplicitMinCue =
      /\b(?:at\s+least|min(?:imum)?(?:\s+(?:budget|rent))?|no\s+less\s+than|starting\s+at)\b/i.test(
        budgetText
      );
    if (
      (detectedBudget?.kind === "single" &&
        !hasExplicitMinCue &&
        (existingCriteria?.budget_min === null ||
          existingCriteria?.budget_min === undefined)) ||
      (guardedBudgetMin === 0 && existingCriteria?.budget_min !== 0)
    ) {
      guardedBudgetMin = null;
      delete guardProvenance.budget_min;
    }
    let guardedBudgetSoft: number | null;
    if (detectedBudget) {
      if (detectedBudget.soft && merged.budget_max !== null) {
        guardedBudgetSoft = computeSoftBudget(merged.budget_max);
        setProvenance(guardProvenance, "budget_soft", {
          source_span: detectedBudget.span,
          confidence: SOFT_BUDGET_INFERRED_CONFIDENCE,
          method: "inferred",
        });
      } else {
        guardedBudgetSoft = null;
        delete guardProvenance.budget_soft;
      }
    } else {
      guardedBudgetSoft = existingCriteria?.budget_soft ?? null;
      if (guardedBudgetSoft === null) {
        delete guardProvenance.budget_soft;
      }
    }

    // Deterministic move-in guard: enforce T3 America/Chicago year inference,
    // never invent a missing month, and leave seasons/vague windows null.
    const inferredMoveIn = inferMoveInWindow(conversationInput, {
      now: options?.now,
    });
    let guardedMoveInMonth = merged.move_in_month;
    let guardedMoveInYear = merged.move_in_year;
    let guardedMoveInFlexible = merged.move_in_flexible;
    if (inferredMoveIn.sawSeasonOrVague && inferredMoveIn.month === null) {
      guardedMoveInMonth = existingCriteria?.move_in_month ?? null;
      if (guardedMoveInMonth === null) {
        delete guardProvenance.move_in_month;
      }
      if (inferredMoveIn.year !== null && inferredMoveIn.yearProvenance) {
        guardedMoveInYear = inferredMoveIn.year;
        setProvenance(guardProvenance, "move_in_year", inferredMoveIn.yearProvenance);
      } else if (
        existingCriteria?.move_in_year === null ||
        existingCriteria?.move_in_year === undefined
      ) {
        guardedMoveInYear = null;
        delete guardProvenance.move_in_year;
      }
    } else if (inferredMoveIn.month !== null && inferredMoveIn.year !== null) {
      guardedMoveInMonth = inferredMoveIn.month;
      guardedMoveInYear = inferredMoveIn.year;
      if (inferredMoveIn.monthProvenance) {
        setProvenance(
          guardProvenance,
          "move_in_month",
          inferredMoveIn.monthProvenance
        );
      }
      if (inferredMoveIn.yearProvenance) {
        setProvenance(
          guardProvenance,
          "move_in_year",
          inferredMoveIn.yearProvenance
        );
      }
    } else if (
      existingCriteria?.move_in_month === null ||
      existingCriteria?.move_in_month === undefined
    ) {
      guardedMoveInMonth = null;
      delete guardProvenance.move_in_month;
      if (baseline.move_in_year !== null && baseline.field_provenance?.move_in_year) {
        guardedMoveInYear = baseline.move_in_year;
        setProvenance(
          guardProvenance,
          "move_in_year",
          baseline.field_provenance.move_in_year
        );
      } else if (
        existingCriteria?.move_in_year === null ||
        existingCriteria?.move_in_year === undefined
      ) {
        guardedMoveInYear = null;
        delete guardProvenance.move_in_year;
      }
    } else if (
      baseline.move_in_year !== null &&
      baseline.field_provenance?.move_in_year?.method === "literal" &&
      guardedMoveInYear === null
    ) {
      guardedMoveInYear = baseline.move_in_year;
      setProvenance(
        guardProvenance,
        "move_in_year",
        baseline.field_provenance.move_in_year
      );
    }

    if (inferredMoveIn.flexible) {
      guardedMoveInFlexible = true;
      if (inferredMoveIn.flexibleProvenance) {
        setProvenance(
          guardProvenance,
          "move_in_flexible",
          inferredMoveIn.flexibleProvenance
        );
      }
    } else if (
      inferredMoveIn.month !== null &&
      inferredMoveIn.year !== null &&
      inferredMoveIn.month !== existingCriteria?.move_in_month
    ) {
      guardedMoveInFlexible = false;
      setProvenance(guardProvenance, "move_in_flexible", {
        source_span: inferredMoveIn.matchedSpan ?? inferredMoveIn.moveInDateText,
        confidence: 1,
        method: "inferred",
      });
    }

    // Deterministic pet allergy, removal, and grounding guard:
    // 1. Explicit removal/no-pets without a newly owned pet clears pets_required to "none",
    //    even if existingCriteria had a confirmed pet.
    // 2. If the renter mentions a pet allergy with no adjacent pet ownership statement,
    //    preserve a confirmed existingCriteria pet as a floor (otherwise force "none"),
    //    and normalize/preserve the allergy restriction in pet_requirements.
    // 3. Any model-returned pet type ("dog" | "cat" | "other") not preserved from
    //    existingCriteria must be grounded by an actual mention of that animal outside
    //    allergy, pet-policy, removal, and no-pets clauses.
    let guardedPetsRequired: PetsRequired = merged.pets_required ?? "unknown";
    let guardedPetRequirements = merged.pet_requirements;
    const inputAllergyMatch = conversationInput.match(PET_ALLERGY_REGEX);
    const textWithoutAllergies = conversationInput.replace(
      PET_ALLERGY_GLOBAL_REGEX,
      " "
    );
    const textWithoutPolicyPhrases = textWithoutAllergies.replace(
      PET_POLICY_PHRASE_GLOBAL_REGEX,
      " "
    );
    const removalMatch = textWithoutPolicyPhrases.match(PET_REMOVAL_REGEX);
    const textWithoutRemovals = textWithoutPolicyPhrases.replace(
      PET_REMOVAL_GLOBAL_REGEX,
      " "
    );
    const explicitNoPetsMatch = textWithoutRemovals.match(NO_PETS_REGEX);
    const petGroundingText = textWithoutRemovals.replace(
      NO_PETS_GLOBAL_REGEX,
      " "
    );
    const existingConfirmedPet =
      existingCriteria?.pets_required &&
      existingCriteria.pets_required !== "unknown" &&
      existingCriteria.pets_required !== "none"
        ? existingCriteria.pets_required
        : null;
    const hasExplicitRemovalOrNoPets = Boolean(
      removalMatch || explicitNoPetsMatch
    );
    const hasOwnedPetOutsideAllergy =
      PET_OWNERSHIP_CUE_REGEX.test(petGroundingText);

    if (hasExplicitRemovalOrNoPets && !hasOwnedPetOutsideAllergy) {
      const clearSpan =
        removalMatch?.[0] ?? explicitNoPetsMatch?.[0] ?? null;
      guardedPetsRequired = "none";
      setProvenance(guardProvenance, "pets_required", {
        source_span: clearSpan,
        confidence: 1,
        method: "literal",
      });
      if (removalMatch) {
        guardedPetRequirements = inputAllergyMatch
          ? formatPetAllergyRestriction(inputAllergyMatch)
          : "No pets";
        setProvenance(guardProvenance, "pet_requirements", {
          source_span: inputAllergyMatch ? inputAllergyMatch[0] : clearSpan,
          confidence: 1,
          method: "literal",
        });
      }
    } else if (inputAllergyMatch) {
      const allergyNote = formatPetAllergyRestriction(inputAllergyMatch);

      if (!hasOwnedPetOutsideAllergy) {
        if (existingConfirmedPet !== null) {
          guardedPetsRequired = existingConfirmedPet;
        } else {
          guardedPetsRequired = "none";
          setProvenance(guardProvenance, "pets_required", {
            source_span: inputAllergyMatch[0],
            confidence: 1,
            method: "literal",
          });
        }
      }

      if (
        !guardedPetRequirements ||
        /^no\s+pets?$/i.test(guardedPetRequirements.trim()) ||
        (!hasOwnedPetOutsideAllergy &&
          existingConfirmedPet === null &&
          PET_ALLERGY_REGEX.test(guardedPetRequirements) &&
          !/-\s*no\s+(?:cats?|dogs?|pets?)\b/i.test(guardedPetRequirements)) ||
        guardedPetRequirements.trim().toLowerCase() ===
          inputAllergyMatch[0].trim().toLowerCase()
      ) {
        guardedPetRequirements = allergyNote;
        setProvenance(guardProvenance, "pet_requirements", {
          source_span: inputAllergyMatch[0],
          confidence: 1,
          method: "literal",
        });
      } else if (!PET_ALLERGY_REGEX.test(guardedPetRequirements)) {
        guardedPetRequirements = `${guardedPetRequirements} (${allergyNote})`.slice(
          0,
          500
        );
        setProvenance(guardProvenance, "pet_requirements", {
          source_span: guardedPetRequirements,
          confidence: 1,
          method: "literal",
        });
      }
    }

    const isPreservedFromExisting =
      existingConfirmedPet !== null &&
      guardedPetsRequired === existingConfirmedPet &&
      !hasExplicitRemovalOrNoPets;
    const baselinePetsRequired: PetsRequired =
      baseline.pets_required ?? "unknown";
    const isBaselinePetGrounded =
      baselinePetsRequired !== "unknown" &&
      baselinePetsRequired !== "none" &&
      petMention(baselinePetsRequired, petGroundingText) !== null &&
      (!(inputAllergyMatch || hasExplicitRemovalOrNoPets) ||
        hasOwnedPetOutsideAllergy);
    if (
      (guardedPetsRequired === "dog" ||
        guardedPetsRequired === "cat" ||
        guardedPetsRequired === "other") &&
      !isPreservedFromExisting &&
      !petMention(guardedPetsRequired, petGroundingText)
    ) {
      if (isBaselinePetGrounded) {
        guardedPetsRequired = baselinePetsRequired;
        if (baseline.field_provenance?.pets_required) {
          setProvenance(
            guardProvenance,
            "pets_required",
            baseline.field_provenance.pets_required
          );
        }
      } else if (hasExplicitRemovalOrNoPets) {
        guardedPetsRequired = "none";
        setProvenance(guardProvenance, "pets_required", {
          source_span:
            removalMatch?.[0] ?? explicitNoPetsMatch?.[0] ?? null,
          confidence: 1,
          method: "literal",
        });
      } else if (inputAllergyMatch) {
        guardedPetsRequired = existingConfirmedPet ?? "none";
        if (guardedPetsRequired === "none") {
          setProvenance(guardProvenance, "pets_required", {
            source_span: inputAllergyMatch[0],
            confidence: 1,
            method: "literal",
          });
        }
      } else if (baselinePetsRequired === "none") {
        guardedPetsRequired = "none";
        if (baseline.field_provenance?.pets_required) {
          setProvenance(
            guardProvenance,
            "pets_required",
            baseline.field_provenance.pets_required
          );
        }
      } else {
        guardedPetsRequired = existingCriteria?.pets_required ?? "unknown";
      }
    }

    // Breed names, misspellings and translations can ground a type even when
    // the model omitted pet_requirements provenance or normalized the wording.
    const mention = petMention(guardedPetsRequired, petGroundingText);
    const petSpan = guardProvenance.pets_required?.source_span;
    if (mention) {
      setProvenance(guardProvenance, "pets_required", {
        method: "literal",
        confidence: 1,
        source_span: petSpan && conversationInput.includes(petSpan) ? petSpan : mention,
      });
    }

    // An explicit basis in the renter's message takes precedence over model guesses.
    const basisEvidence = baseline.field_provenance?.budget_basis;
    if (basisEvidence) guardProvenance.budget_basis = basisEvidence;
    else delete guardProvenance.budget_basis;

    let guardedDate = merged.move_in_date;
    if (
      conflictsWithMoveIn(guardedDate, guardedMoveInMonth ?? null, guardedMoveInYear ?? null) ||
      (!guardedDate && inferredMoveIn.moveInDateText)
    ) {
      guardedDate = inferredMoveIn.moveInDateText;
      delete guardProvenance.move_in_date;
      if (guardedDate && baseline.field_provenance?.move_in_date) {
        guardProvenance.move_in_date = baseline.field_provenance.move_in_date;
      }
    }

    const guarded = extractedPreferencesSchema.parse({
      ...merged,
      move_in_date: guardedDate,
      budget_basis: baseline.budget_basis,
      budget_min: guardedBudgetMin,
      budget_soft: guardedBudgetSoft,
      move_in_month: guardedMoveInMonth,
      move_in_year: guardedMoveInYear,
      move_in_flexible: guardedMoveInFlexible,
      pets_required: guardedPetsRequired,
      pet_requirements: guardedPetRequirements,
      field_provenance: guardProvenance,
    });
    removeRejectedCities(guarded, conversationInput);
    groundSourceSpans(guarded, conversationInput, history, baseline);
    return { preferences: guarded, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("extractRenterPreferences", err);
    return { preferences: baseline, provider: "deterministic-fallback" };
  }
}

/**
 * 2. generateFollowUpQuestions
 * Returns at most 1 required question in T3 completeness order (hard fields before soft).
 * Complete intakes return no questions; missing required fields are never suppressed.
 */
export async function generateFollowUpQuestions(
  preferences: ExtractedSearchCriteria,
  history?: ChatHistoryItem[]
): Promise<{
  questions: string[];
  missing_critical_fields: string[];
  provider: AiProviderMode;
}> {
  const missingRequired = getMissingRequiredFields(preferences);
  if (missingRequired.length === 0) {
    return {
      questions: [],
      missing_critical_fields: [],
      provider: "deterministic-fallback",
    };
  }

  const nextField = missingRequired[0];
  const nextQuestion = getNextRequiredQuestion(missingRequired)!;
  const maxQuestions = 1;
  const alreadyAsked = detectTopicsAskedInHistory(history);

  const fallback = followUpQuestionsSchema.parse({
    questions: [nextQuestion],
    missing_critical_fields: [...missingRequired],
  });
  const recordFields = extractCriteriaRecordFields(preferences);

  const client = getOpenAiClient();
  if (!client) {
    warnFairHousingProse("follow_up_questions", fallback.questions, { recordFields });
    return { ...fallback, provider: "deterministic-fallback" };
  }

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.2,
      max_tokens: OPENAI_MAX_TOKENS.followUpQuestions,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are a friendly Dallas–Fort Worth apartment concierge assistant. Given current extracted preferences, topics_already_asked, and missing_critical_fields, return JSON {"questions": string[], "missing_critical_fields": string[]} with strictly 1 brief, conversational follow-up question asking ONLY about "${nextField}". Do NOT ask about soft preferences or fields already set in preferences. ${FAIR_HOUSING_PROSE_PROMPT_RULE}`,
        },
        {
          role: "user",
          content: JSON.stringify({
            preferences,
            topics_already_asked: Array.from(alreadyAsked),
            missing_critical_fields: missingRequired,
          }),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      logOpenAiFallback("generateFollowUpQuestions", "Empty completion content");
      warnFairHousingProse("follow_up_questions", fallback.questions, { recordFields });
      return { ...fallback, provider: "deterministic-fallback" };
    }
    const validated = followUpQuestionsSchema.safeParse(JSON.parse(raw));
    if (!validated.success) {
      logOpenAiFallback("generateFollowUpQuestions", validated.error.message);
      warnFairHousingProse("follow_up_questions", fallback.questions, { recordFields });
      return { ...fallback, provider: "deterministic-fallback" };
    }
    const singleQuestion = validated.data.questions.slice(0, maxQuestions);
    const finalQuestions =
      singleQuestion.length > 0 ? singleQuestion : fallback.questions;
    warnFairHousingProse("follow_up_questions", finalQuestions, { recordFields });
    return {
      questions: finalQuestions,
      missing_critical_fields: [...missingRequired],
      provider: "openai",
    };
  } catch (err) {
    logOpenAiFallback("generateFollowUpQuestions", err);
    warnFairHousingProse("follow_up_questions", fallback.questions, { recordFields });
    return { ...fallback, provider: "deterministic-fallback" };
  }
}

/**
 * 3. searchProperties
 * Retrieves real shared PostgreSQL property intelligence records (never fabricated).
 */
export async function searchProperties(
  criteria: ExtractedSearchCriteria,
  options?: { authUserId?: string; counts?: MatchCounts; now?: Date }
): Promise<PropertyWithIntelligence[]> {
  const now = options?.now ?? new Date();
  let properties: PropertyWithIntelligence[];
  let allowed: Record<string,string>;
  if (isSupabaseServerConfigured()) {
    const client=await createSupabaseServerClient();
    if (!client) return [];
    const {data,error}=await client.rpc("matchable_plans");
    if(error || !data) throw Error("Could not verify inventory");
    allowed=data;
    const propertyIds=[...new Set(Object.values(allowed))];
    if(!propertyIds.length) return [];
    properties=await hydratePropertiesFromSupabase(client,{propertyIds,onlyActive:true,includeLocatorNotes:Boolean(options?.authUserId)});
  } else {
    const load = async (tx: import("@/lib/db").SqlExecutor) => ({
      allowed:(await tx.query<{ids:Record<string,string>}>("select public.matchable_plans() ids")).rows[0].ids,
      properties:await hydratePropertiesFromExecutor(tx,{onlyActive:true,includeLocatorNotes:Boolean(options?.authUserId)}),
    });
    ({properties,allowed}=options?.authUserId ? await withTenantDb(options.authUserId,load) : await withAnonDb(load));
  }
  return properties.flatMap(p=>{
    const demo = p.is_demo_seed && Boolean(process.env.PAI_TEST_DB_URI);
    if (p.is_demo_seed && !demo) return [];
    const tier = classifyMatchTier(p, now);
    if (tier === null) return [];
    // Count eligible communities before budget filtering, scoring, and top-N slicing.
    const eligiblePlans = p.floor_plans.filter(f => (demo || allowed[f.id] === p.id) &&
      f.availability_status === "AVAILABLE" && f.pricing_min != null &&
      (criteria.bedroom_count == null || f.bedrooms === criteria.bedroom_count) &&
      (criteria.bathroom_count == null || f.bathrooms >= criteria.bathroom_count));
    const cost = (plan: (typeof eligiblePlans)[number]) =>
      effectiveMonthlyCost(p, plan, criteria.budget_basis, criteria).comparison;
    const inRequestedCity = !criteria.preferred_cities.length || criteria.preferred_cities.some(c => c.trim().toLowerCase() === p.city.toLowerCase());
    if (options?.counts && eligiblePlans.length && inRequestedCity) {
      const inBudget = criteria.budget_max != null && eligiblePlans.some(f => (cost(f) ?? Infinity) <= criteria.budget_max!);
      if (tier === "verified") {
        options.counts.verified_evaluated_count++;
        if (inBudget) options.counts.verified_in_budget_count++;
      } else {
        options.counts.unconfirmed_evaluated_count++;
        if (inBudget) options.counts.unconfirmed_in_budget_count++;
      }
      options.counts.evaluated_count++;
      if (inBudget) options.counts.in_budget_count++;
    }
    if (demo) return [p];
    // Keep cost, layout and availability on the same checked floor plan.
    const effectiveBudgetCap = criteria.budget_soft ?? criteria.budget_max;
    // Unknown monthly fees cannot pass a total_monthly cap; base_rent/unknown
    // keep base rent as a lower bound.
    const plans = eligiblePlans.filter((f) => {
      if (effectiveBudgetCap == null) return true;
      const compared = cost(f);
      if (criteria.budget_basis === "total_monthly") {
        return compared != null && compared <= effectiveBudgetCap;
      }
      return (compared ?? f.pricing_min!) <= effectiveBudgetCap;
    });
    if(!plans.length) return [];
    return [{...p,floor_plans:plans,min_rent:Math.min(...plans.map(f=>f.pricing_min!)),
      max_rent:Math.max(...plans.map(f=>f.pricing_max??f.pricing_min!)),
      pricing_records:[],active_special:null,verified_fee_notes:null}];
  });
}

/**
 * 5. explainPropertyMatch
 * Produces grounded match explanation strictly referencing verified database facts
 * and never hiding deterministic `mismatch_reasons`.
 */
export async function explainPropertyMatch(
  criteria: ExtractedSearchCriteria,
  match: ApartmentMatchResult
): Promise<{ explanation: string; provider: AiProviderMode }> {
  const recordFields = mergeRecordFields(
    extractPropertyRecordFields(match.property),
    extractCriteriaRecordFields(criteria)
  );
  const client = getOpenAiClient();
  if (!client) {
    warnFairHousingProse("match_explanation", match.match_explanation, {
      recordFields,
    });
    return {
      explanation: match.match_explanation,
      provider: "deterministic-fallback",
    };
  }

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.1,
      max_tokens: OPENAI_MAX_TOKENS.matchExplanation,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `Explain why this apartment property does or does not fit the renter's criteria in 2 concise sentences. Return JSON {"explanation": string}.
STRICT RULES:
- Use ONLY the provided database fields (floor plans, pricing_min/max, parking_information, amenities, verification_status).
- NEVER invent pricing, availability, or fees. Preserve complete monetary citations (recorded date or estimated) and dated VERIFIED labels from grounded_explanation.
- If mismatch_reasons is non-empty, you MUST explicitly state those trade-offs or hard mismatches.
- Mention the verification status (${match.verification_status}) if pricing needs confirmation or is outdated.
- ${FAIR_HOUSING_PROSE_PROMPT_RULE}`,
        },
        {
          role: "user",
          content: JSON.stringify({
            criteria,
            property: {
              name: match.property.property_name,
              city: match.property.city,
              neighborhood: match.property.neighborhood,
              verification_status: formatVerificationStatus(match.verification_status, getAuthoritativeVerificationDate(match.property.sources)),
              grounded_explanation: match.match_explanation,
              parking: match.property.parking_information,
              pet_policy: match.property.pet_policy,
              amenities: match.property.amenities,
              matching_floor_plans: match.matching_floor_plans.map((fp) => ({
                name: fp.floor_plan_name,
                beds: fp.bedrooms,
                baths: fp.bathrooms,
                min: fp.pricing_min,
                max: fp.pricing_max,
                availability: fp.availability_status,
              })),
            },
            mismatch_reasons: match.mismatch_reasons,
          }),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      logOpenAiFallback("explainPropertyMatch", "Empty completion content");
      warnFairHousingProse("match_explanation", match.match_explanation, {
        recordFields,
      });
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    const parsed = matchExplanationSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      logOpenAiFallback("explainPropertyMatch", parsed.error.message);
      warnFairHousingProse("match_explanation", match.match_explanation, {
        recordFields,
      });
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    if (!hasGroundedProse(parsed.data.explanation, [match.match_explanation, ...match.mismatch_reasons])) {
      warnFairHousingProse("match_explanation", match.match_explanation, {
        recordFields,
      });
      return { explanation: match.match_explanation, provider: "deterministic-fallback" };
    }
    warnFairHousingProse("match_explanation", parsed.data.explanation, {
      recordFields,
    });
    return { explanation: parsed.data.explanation, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("explainPropertyMatch", err);
    warnFairHousingProse("match_explanation", match.match_explanation, {
      recordFields,
    });
    return {
      explanation: match.match_explanation,
      provider: "deterministic-fallback",
    };
  }
}

/**
 * 4. matchApartments
 * Runs deterministic Fair-Housing-compliant scoring across candidate properties,
 * then enriches top results with grounded explanations.
 */
export async function matchApartments(
  criteria: ExtractedSearchCriteria,
  candidateProperties: PropertyWithIntelligence[],
  options?: { limit?: number; now?: Date }
): Promise<{
  matches: ApartmentMatchResult[];
  provider: AiProviderMode;
}> {
  const scored = evaluateDeterministicMatches(criteria, candidateProperties, {
    now: options?.now,
  });
  const passed = scored.filter(
    (m) => m.hard_requirement_passed && m.match_tier !== null
  );
  const top = passed.slice(0, options?.limit ?? 8);
  const rationalized = buildMatchRationales(criteria, top, {
    now: options?.now,
  });
  const ranked = assignRanksAndReasonChips(criteria, rationalized);

  return { matches: ranked, provider: "deterministic-fallback" };
}

/**
 * 6. generateComparisonReport
 * Synthesizes grounded pros, cons, and fee disclaimers for selected properties
 * without fabricating unverified move-in fees.
 */
export async function generateComparisonReport(
  criteria: Partial<ExtractedSearchCriteria> | null,
  properties: PropertyWithIntelligence[]
): Promise<{
  summary_note: string;
  items: Array<{
    property_id: string;
    pros: string[];
    cons: string[];
    estimated_monthly_note: string;
    verified_move_in_fees_note: string;
  }>;
  provider: AiProviderMode;
}> {
  const deterministicItems = properties.map((p) => {
    const authDate = getAuthoritativeVerificationDate(p.sources);
    const pros = buildStrengthsHighlights(p, criteria).map((item) =>
      groundRecordedProse(item.text, authDate)
    );
    const cons = buildPropertyCaveats(p, p.floor_plans, criteria, { limit: 4 }).map(
      (item) => item.text
    );

    const monthlyNote =
      p.min_rent !== null
        ? `Base rent: ${formatGroundedValue(p.min_rent, authDate, p.max_rent)} (non-guaranteed; excludes utilities unless verified).`
        : "Base rent not currently on file — request live quote from leasing office.";

    const moveInNote =
      p.effective_verification_status === "VERIFIED" && p.verified_fee_notes
        ? p.verified_fee_notes
        : "Verified fee schedule not confirmed for current window — do not treat estimates as confirmed move-in totals.";

    return {
      property_id: p.id,
      pros,
      cons,
      estimated_monthly_note: monthlyNote,
      verified_move_in_fees_note: groundRecordedProse(moveInNote, authDate),
    };
  });

  const fallback = comparisonSynthesisSchema.parse({
    summary_note: `Prepared comparison of ${properties.length} Dallas–Fort Worth apartment ${properties.length === 1 ? "community" : "communities"}. All pricing and availability are subject to leasing office confirmation as indicated by each property's verification badge.`,
    items: deterministicItems,
  });

  const lintComparison = (report: {
    summary_note: string;
    items: typeof deterministicItems;
  }) => {
    const criteriaFields = extractCriteriaRecordFields(criteria);
    const allFields = mergeRecordFields(
      criteriaFields,
      ...properties.map((p) => extractPropertyRecordFields(p))
    );
    warnFairHousingProse("comparison_report", report.summary_note, {
      recordFields: allFields,
    });
    for (const item of report.items) {
      const prop = properties.find((p) => p.id === item.property_id);
      const itemFields = prop
        ? mergeRecordFields(extractPropertyRecordFields(prop), criteriaFields)
        : allFields;
      warnFairHousingProse(
        "comparison_report",
        [
          ...item.pros,
          ...item.cons,
          item.estimated_monthly_note,
          item.verified_move_in_fees_note,
        ],
        { recordFields: itemFields }
      );
    }
  };

  const client = getOpenAiClient();
  if (!client) {
    lintComparison(fallback);
    return { ...fallback, provider: "deterministic-fallback" };
  }

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.1,
      max_tokens: OPENAI_MAX_TOKENS.comparisonReport,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `Synthesize an apartment comparison summary strictly from the provided database records. Keep pros strictly to recorded amenities and nearby facts (return [] if none are on file). Keep cons strictly to real record gaps (fee_schedule null, stale last_checked_at, unconfirmed availability, or missing policies/criteria). Preserve complete recorded-date/estimated monetary citations from fallback_baseline. Return JSON matching {"summary_note": string, "items": [{"property_id": string, "pros": string[], "cons": string[], "estimated_monthly_note": string, "verified_move_in_fees_note": string}]}. NEVER invent fees, deposits, or guaranteed totals. ${FAIR_HOUSING_PROSE_PROMPT_RULE}`,
        },
        {
          role: "user",
          content: JSON.stringify({ criteria, fallback_baseline: fallback }),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      logOpenAiFallback("generateComparisonReport", "Empty completion content");
      lintComparison(fallback);
      return { ...fallback, provider: "deterministic-fallback" };
    }
    const parsed = comparisonSynthesisSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      logOpenAiFallback("generateComparisonReport", parsed.error.message);
      lintComparison(fallback);
      return { ...fallback, provider: "deterministic-fallback" };
    }

    const requestedIds = new Set(fallback.items.map((item) => item.property_id));
    const modelByPropertyId = new Map<string, (typeof fallback.items)[number]>();
    for (const item of parsed.data.items) {
      if (!requestedIds.has(item.property_id)) {
        continue;
      }
      const baseline = fallback.items.find(i => i.property_id === item.property_id)!;
      if (!hasGroundedProse(JSON.stringify(item), [JSON.stringify(baseline)])) continue;
      if (!modelByPropertyId.has(item.property_id)) {
        modelByPropertyId.set(item.property_id, item);
      }
    }

    if (fallback.items.length > 0 && modelByPropertyId.size === 0) {
      logOpenAiFallback(
        "generateComparisonReport",
        "No requested property IDs matched"
      );
      lintComparison(fallback);
      return { ...fallback, provider: "deterministic-fallback" };
    }

    const reconciledItems = fallback.items.map(
      (fallbackItem) =>
        modelByPropertyId.get(fallbackItem.property_id) ?? fallbackItem
    );

    const finalReport = {
      summary_note: hasGroundedProse(parsed.data.summary_note, [fallback.summary_note]) ? parsed.data.summary_note : fallback.summary_note,
      items: reconciledItems,
    };
    lintComparison(finalReport);
    return {
      ...finalReport,
      provider: "openai",
    };
  } catch (err) {
    logOpenAiFallback("generateComparisonReport", err);
    lintComparison(fallback);
    return { ...fallback, provider: "deterministic-fallback" };
  }
}

/**
 * 7. summarizeClientConversation
 * Summarizes renter intake transcripts or CRM interaction history into a concise brief.
 */
export async function summarizeClientConversation(
  transcript: string,
  knownCriteria?: ExtractedSearchCriteria
): Promise<{ summary: string; provider: AiProviderMode }> {
  // Filter out AI Assistant lines so system greetings ("Dallas–Fort Worth", "Concierge")
  // are never misattributed as renter requirements.
  const renterOnlyText = transcript
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:AI\s*Assistant|Assistant)\s*:/i.test(line))
    .map((line) => line.replace(/^\s*Renter\s*:\s*/i, ""))
    .join("\n")
    .trim();

  const { preferences, provider } = knownCriteria
    ? { preferences: knownCriteria, provider: "deterministic-fallback" as AiProviderMode }
    : await extractRenterPreferences(renterOnlyText || transcript);
  const parts: string[] = [];
  if (preferences.preferred_cities.length > 0 || preferences.preferred_neighborhoods.length > 0) {
    parts.push(
      `Areas: ${[...preferences.preferred_neighborhoods, ...preferences.preferred_cities].join(", ")}`
    );
  }
  if (preferences.commute_destination) {
    parts.push(`Commute: ${preferences.commute_destination}`);
  }
  if (preferences.bedroom_count !== null) {
    parts.push(
      `Layout: ${preferences.bedroom_count === 0 ? "Studio" : `${preferences.bedroom_count}BR`}`
    );
  }
  if (preferences.budget_max !== null) {
    parts.push(`Max Budget: ${formatGroundedValue(preferences.budget_max)}`);
  }
  if (preferences.move_in_date) {
    parts.push(`Move-in: ${preferences.move_in_date}`);
  }
  if (preferences.parking_requirements) {
    parts.push(`Parking: ${preferences.parking_requirements}`);
  }
  if (preferences.amenities.length > 0) {
    parts.push(`Amenities: ${preferences.amenities.join(", ")}`);
  }
  if (preferences.pet_requirements) {
    parts.push(`Pets: ${preferences.pet_requirements}`);
  }

  const summary =
    parts.length > 0
      ? `Renter Brief — ${parts.join(" | ")}.`
      : `Conversation logged (${transcript.slice(0, 140)}).`;

  const groundedSummary = groundRecordedProse(summary);
  warnFairHousingProse("conversation_summary", groundedSummary, {
    recordFields: extractCriteriaRecordFields(preferences),
  });

  return { summary: groundedSummary, provider };
}

function parseCurrencyNumber(rawDigits: string, kSuffix?: string): number {
  if (
    rawDigits.includes(",") &&
    !/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(rawDigits)
  ) {
    return Number.NaN;
  }
  const parsed = Number(rawDigits.replace(/,/g, ""));
  if (!Number.isFinite(parsed)) return Number.NaN;
  const scaled = kSuffix ? parsed * 1000 : parsed;
  return Math.round(scaled * 100) / 100;
}

function extractDollarAmounts(text: string): number[] {
  const amounts: number[] = [];
  // Matches $1,500, $1500, $1,500.00, $1.5k, and tight hyphen/en-dash ranges like $1,400–1,600
  const dollarRegex =
    /\$\s*(\d[\d,]*(?:\.\d+)?)\s*([kK]\b)?(?:[-–](\d[\d,]*(?:\.\d+)?)\s*([kK]\b)?)?/g;
  for (const match of text.matchAll(dollarRegex)) {
    amounts.push(parseCurrencyNumber(match[1], match[2]));
    if (match[3]) {
      amounts.push(parseCurrencyNumber(match[3], match[4]));
    }
  }
  const usdRegex = /\bUSD\s*(\d[\d,]*(?:\.\d+)?)\s*([kK]\b)?/gi;
  for (const match of text.matchAll(usdRegex)) {
    amounts.push(parseCurrencyNumber(match[1], match[2]));
  }
  const wordsRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*([kK])?\s*dollars?\b/gi;
  for (const match of text.matchAll(wordsRegex)) {
    amounts.push(parseCurrencyNumber(match[1], match[2]));
  }
  return amounts;
}

function collectAllowedDollarAmounts(
  promptClient: FollowUpClientContext,
  topMatches: readonly FollowUpMatchRecord[]
): Set<number> {
  const allowed = new Set<number>();
  const addNum = (n: number | null | undefined) => {
    if (typeof n === "number" && Number.isFinite(n)) {
      allowed.add(Math.round(n * 100) / 100);
    }
  };
  addNum(promptClient.budget_min);
  addNum(promptClient.budget_max);
  addNum(promptClient.budget_soft);

  const textFields: Array<string | null | undefined> = [
    promptClient.full_name,
    promptClient.move_in_date,
    ...topMatches.flatMap((m) => [
      m.property_name,
      m.city,
      m.neighborhood,
      m.verification_status,
      m.verified_fee_notes,
      m.active_special,
      ...(m.price_records ?? []).map((pr) => pr.special_offer),
    ]),
  ];
  for (const field of textFields) {
    if (!field) continue;
    for (const amount of extractDollarAmounts(field)) {
      if (Number.isFinite(amount)) {
        allowed.add(amount);
      }
    }
  }
  for (const m of topMatches) {
    addNum(m.min_rent);
    addNum(m.max_rent);
    for (const pr of m.price_records ?? []) {
      addNum(pr.minimum_price);
      addNum(pr.maximum_price);
    }
    for (const fee of m.fee_entries ?? []) {
      addNum(fee.amount);
    }
    if (m.fee_schedule && typeof m.fee_schedule === "object") {
      for (const value of Object.values(m.fee_schedule)) {
        if (typeof value === "number") addNum(value);
      }
      if (Array.isArray(m.fee_schedule.other_fees)) {
        for (const item of m.fee_schedule.other_fees) {
          addNum(item?.amount);
        }
      }
    }
  }
  return allowed;
}

function hasOnlyGroundedDollarAmounts(
  text: string,
  allowed: Set<number>
): boolean {
  return extractDollarAmounts(text).every(
    (amount) => Number.isFinite(amount) && allowed.has(amount)
  );
}

/**
 * 8. draftClientFollowUp
 * Drafts an editable, unsent agent follow-up SMS or Email referencing grounded
 * property matches, price/fee records with authoritative verification dates,
 * field citations, pre-render number linting, and SMS segment metrics.
 */
export async function draftClientFollowUp(
  clientRecord: FollowUpClientContext,
  topMatches: FollowUpMatchRecord[],
  channel: "sms" | "email" = "sms",
  options?: { agentName?: string | null }
): Promise<{
  draft: string;
  provider: AiProviderMode;
  citations: DraftFieldCitation[];
  lint: DraftNumberLintResult;
  metrics: DraftChannelMetrics;
}> {
  const baseline = buildChannelFollowUpDraft(
    clientRecord,
    topMatches,
    channel,
    options
  );

  const client = getOpenAiClient();
  if (!client) {
    return {
      draft: baseline.draft,
      provider: "deterministic-fallback",
      citations: baseline.citations,
      lint: baseline.lint,
      metrics: baseline.metrics,
    };
  }

  const promptClient: FollowUpClientContext = {
    full_name: clientRecord.full_name,
    move_in_date: clientRecord.move_in_date,
    budget_min: clientRecord.budget_min ?? null,
    budget_max: clientRecord.budget_max,
    budget_soft: clientRecord.budget_soft ?? null,
    bedroom_count: clientRecord.bedroom_count ?? null,
    move_in_month: clientRecord.move_in_month ?? null,
    move_in_year: clientRecord.move_in_year ?? null,
  };

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.3,
      max_tokens:
        channel === "sms"
          ? OPENAI_MAX_TOKENS.followUpDraftSms
          : OPENAI_MAX_TOKENS.followUpDraftEmail,
      messages: [
        {
          role: "system",
          content:
            channel === "email"
              ? `Draft a concise, warm, professional EMAIL follow-up from an independent Dallas–Fort Worth apartment locator to their client with 3 distinct sections separated by blank lines: greeting, body (citing recorded/estimated prices and fees with their verification dates and source fields from grounded_baseline), and signoff. Reference ONLY provided matched property records and note that rates are subject to leasing office confirmation. Never invent prices, fees, or unrecorded numbers. ${FAIR_HOUSING_PROSE_PROMPT_RULE}`
              : `Draft a short, warm, single-paragraph SMS follow-up strictly under 320 characters from an independent Dallas–Fort Worth apartment locator to their client. Reference ONLY provided matched property records, preserve complete recorded-date/estimated monetary citations and field citations from grounded_baseline, and note that rates are subject to leasing office confirmation. Never invent prices, fees, or unrecorded numbers. ${FAIR_HOUSING_PROSE_PROMPT_RULE}`,
        },
        {
          role: "user",
          content: JSON.stringify({
            channel,
            client: promptClient,
            matched_properties: topMatches,
            citations: baseline.citations,
            grounded_baseline: baseline.draft,
            grounded_budget: formatGroundedValue(clientRecord.budget_max),
          }),
        },
      ],
    });
    const rawContent = completion.choices[0]?.message?.content;
    const validated = getFollowUpDraftSchema(channel).safeParse(rawContent);
    if (!validated.success) {
      logOpenAiFallback("draftClientFollowUp", validated.error.message);
      return {
        draft: baseline.draft,
        provider: "deterministic-fallback",
        citations: baseline.citations,
        lint: baseline.lint,
        metrics: baseline.metrics,
      };
    }
    const allowedAmounts = collectAllowedDollarAmounts(promptClient, topMatches);
    const lint = lintDraftNumbers(validated.data, promptClient, topMatches);
    const groundedInputs = [
      baseline.draft,
      formatGroundedValue(clientRecord.budget_max),
      ...baseline.citations.map((c) => c.formatted_value),
    ];
    if (
      !hasOnlyGroundedDollarAmounts(validated.data, allowedAmounts) ||
      !hasGroundedProse(validated.data, groundedInputs) ||
      !lint.clean
    ) {
      logOpenAiFallback(
        "draftClientFollowUp",
        "Ungrounded dollar amount or number in draft"
      );
      return {
        draft: baseline.draft,
        provider: "deterministic-fallback",
        citations: baseline.citations,
        lint: baseline.lint,
        metrics: baseline.metrics,
      };
    }
    warnFairHousingProse("follow_up_draft", validated.data, {
      recordFields: extractFollowUpRecordFields(promptClient, topMatches),
    });
    return {
      draft: validated.data,
      provider: "openai",
      citations: baseline.citations,
      lint,
      metrics: calculateSmsSegments(validated.data),
    };
  } catch (err) {
    logOpenAiFallback("draftClientFollowUp", err);
    return {
      draft: baseline.draft,
      provider: "deterministic-fallback",
      citations: baseline.citations,
      lint: baseline.lint,
      metrics: baseline.metrics,
    };
  }
}

function buildDeterministicConciergeReply(input: {
  agent: { full_name: string; business_name?: string | null; market_focus: string };
  message: string;
  history: ChatHistoryItem[];
  previousCriteria?: Partial<ExtractedSearchCriteria>;
  criteria: ExtractedSearchCriteria;
  matches: ApartmentMatchResult[];
  followUpQuestions: string[];
}): string {
  const prev = input.previousCriteria;
  const curr = input.criteria;
  const newlyCaptured: string[] = [];

  if (
    curr.bedroom_count !== null &&
    curr.bedroom_count !== (prev?.bedroom_count ?? null)
  ) {
    newlyCaptured.push(
      curr.bedroom_count === 0 ? "Studio layout" : `${curr.bedroom_count}-bedroom`
    );
  }
  if (curr.budget_max && curr.budget_max !== (prev?.budget_max ?? null)) {
    newlyCaptured.push(`under ${formatGroundedValue(curr.budget_max)}`);
  }
  if (
    curr.pet_requirements &&
    curr.pet_requirements !== (prev?.pet_requirements ?? null)
  ) {
    newlyCaptured.push(curr.pet_requirements.toLowerCase());
  }
  if (
    curr.parking_requirements &&
    curr.parking_requirements !== (prev?.parking_requirements ?? null)
  ) {
    newlyCaptured.push(`${curr.parking_requirements.toLowerCase()} parking`);
  }
  if (curr.move_in_date && curr.move_in_date !== (prev?.move_in_date ?? null)) {
    newlyCaptured.push(`${curr.move_in_date} move-in`);
  }
  if (
    curr.commute_destination &&
    curr.commute_destination !== (prev?.commute_destination ?? null)
  ) {
    newlyCaptured.push(`commute near ${curr.commute_destination}`);
  }
  const prevAreas = new Set([
    ...(prev?.preferred_cities ?? []),
    ...(prev?.preferred_neighborhoods ?? []),
  ]);
  const newAreas = [
    ...curr.preferred_neighborhoods,
    ...curr.preferred_cities,
  ].filter((a) => !prevAreas.has(a));
  if (newAreas.length > 0) {
    newlyCaptured.push(newAreas.join(", "));
  }
  const prevAmenities = new Set(prev?.amenities ?? []);
  const newAmenities = curr.amenities.filter((a) => !prevAmenities.has(a));
  if (newAmenities.length > 0) {
    newlyCaptured.push(newAmenities.join(", "));
  }

  const priorAssistantMatchTurns = input.history.filter(
    (m, idx) =>
      m.role === "assistant" &&
      (idx > 0 || m.content.includes("?")) &&
      !/couldn't process|network/i.test(m.content)
  ).length;

  const lowerMsg = input.message.toLowerCase();
  const topMatches = input.matches.slice(0, 3);
  const strongMatches = input.matches.filter((m) => m.hard_requirement_passed);

  // Check if renter is asking a specific follow-up question about properties / specials / parking / pets
  const mentionedMatch = input.matches.find((m) =>
    lowerMsg.includes(m.property.property_name.toLowerCase())
  );
  const asksSpecials = /\b(special|deal|concession|free\s+rent|move-in\s+cost)\b/i.test(
    input.message
  );
  const asksParking = /\b(parking|garage|carport|covered)\b/i.test(input.message);
  const asksPets = /\b(pet|dog|cat|breed|weight)\b/i.test(input.message);

  const paragraphs: string[] = [];

  if (mentionedMatch && (asksSpecials || asksParking || asksPets || /\?/.test(input.message))) {
    const p = mentionedMatch.property;
    const minRent =
      mentionedMatch.matching_floor_plans[0]?.pricing_min ?? p.min_rent;
    const rentPart = minRent ? `starting at ${formatGroundedValue(minRent, getAuthoritativeVerificationDate(p.sources))}` : "pricing on request";
    const details: string[] = [];
    if (p.parking_information) details.push(groundRecordedProse(`Parking: ${p.parking_information}`, getAuthoritativeVerificationDate(p.sources)));
    if (p.pet_policy) details.push(groundRecordedProse(`Pets: ${p.pet_policy}`, getAuthoritativeVerificationDate(p.sources)));
    if (p.active_special) details.push(groundRecordedProse(`Special: ${p.active_special}`, getAuthoritativeVerificationDate(p.sources)));
    paragraphs.push(
      `Here is what we have on file for ${p.property_name} (${p.neighborhood || p.city}, ${rentPart}, status: ${formatVerificationStatus(mentionedMatch.verification_status, getAuthoritativeVerificationDate(p.sources))}): ${details.join(" · ") || p.amenities.slice(0, 4).join(", ")}.`
    );
  } else if ((asksSpecials || asksParking) && newlyCaptured.length === 0 && topMatches.length > 0) {
    const breakdown = topMatches
      .map((m) => {
        const p = m.property;
        const bits: string[] = [];
        if (asksParking && p.parking_information) {
          bits.push(groundRecordedProse(`Parking: ${p.parking_information}`, getAuthoritativeVerificationDate(p.sources)));
        }
        if (asksSpecials) {
          bits.push(
            p.active_special
              ? groundRecordedProse(`Special: ${p.active_special}`, getAuthoritativeVerificationDate(p.sources))
              : "No active concession currently recorded"
          );
        }
        return `• ${p.property_name} (${p.neighborhood || p.city}): ${bits.join(" · ")}`;
      })
      .join("\n");
    paragraphs.push(
      `Here is how your top matches compare from our verified database records:\n${breakdown}`
    );
  } else if (priorAssistantMatchTurns === 0) {
    const highlights = topMatches
      .map((m) => {
        const rent =
          m.matching_floor_plans[0]?.pricing_min ?? m.property.min_rent;
        const rentStr = rent ? `from ${formatGroundedValue(rent, getAuthoritativeVerificationDate(m.property.sources))}` : "pricing on request";
        return `${m.property.property_name} (${m.property.neighborhood || m.property.city}, ${rentStr})`;
      })
      .join("; ");
    const leadLine =
      strongMatches.length > 0
        ? `I found ${strongMatches.length} DFW ${strongMatches.length === 1 ? "community" : "communities"} fitting your search — top options include ${highlights}.`
        : `Here are ${topMatches.length} closest DFW options to compare based on what you shared: ${highlights}.`;
    paragraphs.push(leadLine);
    paragraphs.push(
      "Note: listed rents reflect recorded snapshots (with recorded dates or estimate labels below) and are confirmed live with each leasing desk before you apply."
    );
  } else if (newlyCaptured.length > 0) {
    const topPick = topMatches[0];
    const topStr = topPick
      ? ` ${strongMatches.length} ${strongMatches.length === 1 ? "community" : "communities"} fit best right now, led by ${topPick.property.property_name} (${topPick.property.neighborhood || topPick.property.city}${(topPick.matching_floor_plans[0]?.pricing_min ?? topPick.property.min_rent) ? `, from ${formatGroundedValue(topPick.matching_floor_plans[0]?.pricing_min ?? topPick.property.min_rent, getAuthoritativeVerificationDate(topPick.property.sources))}` : ""}).`
      : "";
    paragraphs.push(`Got it — updated your search with ${newlyCaptured.join(", ")}.${topStr}`);
  } else {
    const topPick = topMatches[0];
    paragraphs.push(
      topPick
        ? `Your shortlist is dialed in with ${strongMatches.length || topMatches.length} DFW options below, led by ${topPick.property.property_name}. Feel free to ask about parking, specials, or neighborhood trade-offs for any property.`
        : "Your search summary is up to date. Share any other priorities (commute time, amenities, or target move-in date) and I'll refine the list."
    );
  }

  if (input.followUpQuestions.length > 0) {
    paragraphs.push(`One quick question: ${input.followUpQuestions[0]}`);
  } else {
    paragraphs.push(
      `Check "Compare" on any favorites below or share your info on the right so ${input.agent.full_name} can verify today's specials and set up tours.`
    );
  }

  return groundRecordedProse(paragraphs.join("\n\n"));
}

/**
 * 9. generateConciergeReply
 * Generates a natural, non-repetitive conversational reply grounded strictly in
 * verified property records and current multi-turn history.
 */
export async function generateConciergeReply(input: {
  agent: { full_name: string; business_name?: string | null; market_focus: string };
  message: string;
  history: ChatHistoryItem[];
  previousCriteria?: Partial<ExtractedSearchCriteria>;
  criteria: ExtractedSearchCriteria;
  matches: ApartmentMatchResult[];
  followUpQuestions: string[];
  gated?: boolean;
  noResultsMessage?: string;
}): Promise<{ reply: string; provider: AiProviderMode }> {
  const recordFields = mergeRecordFields(
    extractCriteriaRecordFields(input.criteria),
    ...input.matches.map((m) => extractPropertyRecordFields(m.property))
  );
  if (input.gated) {
    const acknowledged: string[] = [];
    const prev = input.previousCriteria;
    const curr = input.criteria;
    if (curr.bedroom_count !== null && curr.bedroom_count !== prev?.bedroom_count) {
      acknowledged.push(
        curr.bedroom_count === 0 ? "studio" : `${curr.bedroom_count}-bedroom`
      );
    }
    if (curr.budget_max !== null && curr.budget_max !== prev?.budget_max) {
      acknowledged.push(`${formatGroundedValue(curr.budget_max)} budget`);
    }
    if (curr.move_in_date && curr.move_in_date !== prev?.move_in_date) {
      acknowledged.push(`${curr.move_in_date} move-in`);
    }
    if (
      curr.pet_requirements &&
      curr.pet_requirements !== prev?.pet_requirements
    ) {
      acknowledged.push(curr.pet_requirements.toLowerCase());
    }
    const lead =
      acknowledged.length > 0
        ? `Got it — noted ${acknowledged.join(", ")}. `
        : "";
    const next =
      input.followUpQuestions[0] ??
      "Before I pull up matching communities, could you share a few missing details?";
    const gatedReply = groundRecordedProse(`${lead}${next}`);
    warnFairHousingProse("concierge_reply", gatedReply, { recordFields });
    return {
      reply: gatedReply,
      provider: "deterministic-fallback",
    };
  }
  if (input.matches.length === 0) {
    const next = input.followUpQuestions[0] ??
      `You can share your contact information so ${input.agent.full_name} can check with leasing offices.`;
    const emptyLead =
      input.noResultsMessage ||
      "I don’t have any real apartment listings to recommend for this search yet.";
    const emptyReply = `${emptyLead} ${next}`;
    warnFairHousingProse("concierge_reply", emptyReply, { recordFields });
    return {
      reply: emptyReply,
      provider: "deterministic-fallback",
    };
  }
  const deterministicReply = buildDeterministicConciergeReply(input);
  const client = getOpenAiClient();
  if (!client) {
    warnFairHousingProse("concierge_reply", deterministicReply, { recordFields });
    return { reply: deterministicReply, provider: "deterministic-fallback" };
  }

  const priorAssistantTurns = getPriorAssistantMessages(input.history).length;
  const compactMatches = input.matches.slice(0, 4).map((m) => ({
    property_name: m.property.property_name,
    neighborhood: m.property.neighborhood,
    city: m.property.city,
    starting_rent:
      m.matching_floor_plans[0]?.pricing_min ?? m.property.min_rent,
    max_rent:
      m.matching_floor_plans[0]?.pricing_max ?? m.property.max_rent,
    verification_status: formatVerificationStatus(m.verification_status, getAuthoritativeVerificationDate(m.property.sources)),
    grounded_rent: formatGroundedValue(m.matching_floor_plans[0]?.pricing_min ?? m.property.min_rent, getAuthoritativeVerificationDate(m.property.sources)),
    active_special: m.property.active_special,
    parking_information: m.property.parking_information,
    pet_policy: m.property.pet_policy,
    amenities: m.property.amenities.slice(0, 6),
    hard_requirement_passed: m.hard_requirement_passed,
    mismatch_reasons: m.mismatch_reasons,
  }));

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.35,
      max_tokens: OPENAI_MAX_TOKENS.conciergeReply,
      messages: [
        {
          role: "system",
          content: `You are the warm, helpful AI Apartment Concierge assisting licensed locator ${input.agent.full_name} (${input.agent.business_name || "independent DFW locator"}) in ${input.agent.market_focus}.
STRICT RULES:
- Respond directly and naturally to the renter's latest message while building on recent_history. NEVER repeat your previous message structure or opening sentence verbatim.
- Preserve the complete recorded-date/estimated monetary citations and dated verification labels from grounded_matches and grounded_baseline.
- Ground every property name, rent range, special, parking detail, and pet policy STRICTLY in grounded_matches. NEVER fabricate prices, availability, concessions, or fees.
- On the first results turn (prior_assistant_turns === 0) or if a top match is NEEDS_CONFIRMATION or OUTDATED, briefly mention in one natural sentence that listed prices are database snapshots subject to leasing-office confirmation. Do NOT paste a long repetitive disclaimer on subsequent turns.
- Highlight 2-3 specific communities from grounded_matches by name with starting rent and key fit/trade-off when relevant.
- Ask at most ONE brief follow-up question ONLY if suggested_follow_ups is non-empty; otherwise invite the renter to ask about specific communities, compare favorites below, or submit their contact info on the right for live rate checks and tours.
- Fair Housing compliant. ${FAIR_HOUSING_PROSE_PROMPT_RULE} Keep response crisp and mobile-friendly (under 115 words).`,
        },
        {
          role: "user",
          content: JSON.stringify({
            prior_assistant_turns: priorAssistantTurns,
            recent_history: input.history.slice(-8),
            latest_renter_message: input.message,
            current_criteria: input.criteria,
            grounded_matches: compactMatches,
            grounded_baseline: deterministicReply,
            suggested_follow_ups: input.followUpQuestions.slice(0, 1),
          }),
        },
      ],
    });

    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) {
      logOpenAiFallback("generateConciergeReply", "Empty completion content");
      warnFairHousingProse("concierge_reply", deterministicReply, { recordFields });
      return { reply: deterministicReply, provider: "deterministic-fallback" };
    }
    if (!hasGroundedProse(text, [deterministicReply, ...compactMatches.flatMap(m => [m.grounded_rent, m.verification_status])])) {
      warnFairHousingProse("concierge_reply", deterministicReply, { recordFields });
      return { reply: deterministicReply, provider: "deterministic-fallback" };
    }
    warnFairHousingProse("concierge_reply", text, { recordFields });
    return { reply: text, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("generateConciergeReply", err);
    warnFairHousingProse("concierge_reply", deterministicReply, { recordFields });
    return { reply: deterministicReply, provider: "deterministic-fallback" };
  }
}

/**
 * Persists a search + its grounded apartment match results under the authenticated agent's RLS scope.
 */
export async function executeAndPersistAgentSearch(
  authUserId: string,
  agentId: string,
  input: {
    clientId?: string | null;
    searchName?: string;
    rawConversation?: string | null;
    criteriaOverrides?: Partial<ExtractedSearchCriteria>;
    forceMatch?: boolean;
    now?: Date;
  }
): Promise<{
  search: SearchRecord | null;
  matchCounts: MatchCounts;
  criteria: ExtractedSearchCriteria;
  followUpQuestions: string[];
  matches: ApartmentMatchResult[];
  gated: boolean;
  provisional: boolean;
  missingRequiredFields: RequiredMatchField[];
  provider: AiProviderMode;
}> {
  const extracted = input.rawConversation
    ? await extractRenterPreferences(
        input.rawConversation,
        input.criteriaOverrides,
        undefined,
        { now: input.now }
      )
    : {
        preferences: extractedPreferencesSchema.parse(
          input.criteriaOverrides ?? {}
        ),
        provider: "deterministic-fallback" as AiProviderMode,
      };

  const locatorOverrodeBudgetMax =
    input.criteriaOverrides?.budget_max !== undefined &&
    input.criteriaOverrides?.budget_soft === undefined &&
    input.criteriaOverrides.budget_max !== extracted.preferences.budget_max;

  const baseMerged = extractedPreferencesSchema.parse({
    ...extracted.preferences,
    ...Object.fromEntries(
      Object.entries(input.criteriaOverrides ?? {}).filter(
        ([, v]) => v !== undefined
      )
    ),
    // The form sends its previous basis even when the conversation just changed it.
    budget_basis: extracted.preferences.budget_basis,
    ...(locatorOverrodeBudgetMax ? { budget_soft: null } : {}),
  });

  const normalizedProvenance: CriteriaFieldProvenance = {
    ...(baseMerged.field_provenance ?? {}),
  };
  const basisEvidence = extracted.preferences.field_provenance?.budget_basis;
  if (basisEvidence) normalizedProvenance.budget_basis = basisEvidence;
  let normalizedMoveInMonth = baseMerged.move_in_month;
  let normalizedMoveInYear = baseMerged.move_in_year;
  let normalizedMoveInFlexible = baseMerged.move_in_flexible;
  if (
    baseMerged.move_in_date &&
    (normalizedMoveInMonth === null || normalizedMoveInYear === null)
  ) {
    const inferred = inferMoveInWindow(baseMerged.move_in_date, {
      now: input.now,
    });
    if (normalizedMoveInMonth === null && inferred.month !== null) {
      normalizedMoveInMonth = inferred.month;
      if (inferred.monthProvenance) {
        setProvenance(
          normalizedProvenance,
          "move_in_month",
          inferred.monthProvenance
        );
      }
    }
    if (normalizedMoveInYear === null && inferred.year !== null) {
      normalizedMoveInYear = inferred.year;
      if (inferred.yearProvenance) {
        setProvenance(
          normalizedProvenance,
          "move_in_year",
          inferred.yearProvenance
        );
      }
    }
    if (inferred.flexible) {
      normalizedMoveInFlexible = true;
      if (inferred.flexibleProvenance) {
        setProvenance(
          normalizedProvenance,
          "move_in_flexible",
          inferred.flexibleProvenance
        );
      }
    }
  }

  let normalizedPetsRequired = baseMerged.pets_required;
  if (normalizedPetsRequired === "unknown" && baseMerged.pet_requirements) {
    normalizedPetsRequired = classifyPetsRequired(baseMerged.pet_requirements);
  }

  const mergedCriteria = extractedPreferencesSchema.parse({
    ...baseMerged,
    move_in_month: normalizedMoveInMonth,
    move_in_year: normalizedMoveInYear,
    move_in_flexible: normalizedMoveInFlexible,
    pets_required: normalizedPetsRequired,
    field_provenance: normalizedProvenance,
  });

  const missingRequiredFields = getMissingRequiredFields(mergedCriteria);
  const followUps = await generateFollowUpQuestions(mergedCriteria);
  const allowMatchWithGaps =
    Boolean(input.forceMatch) || Boolean(input.clientId);

  if (missingRequiredFields.length > 0 && !allowMatchWithGaps) {
    return {
      search: null,
      matchCounts: emptyMatchCounts(),
      criteria: mergedCriteria,
      followUpQuestions: followUps.questions,
      matches: [],
      gated: true,
      provisional: false,
      missingRequiredFields,
      provider: extracted.provider,
    };
  }

  const provisional = missingRequiredFields.length > 0;
  const matchCounts: MatchCounts = emptyMatchCounts();
  const candidates = await searchProperties(mergedCriteria, {
    authUserId,
    counts: matchCounts,
    now: input.now,
  });
  const matched = await matchApartments(mergedCriteria, candidates, {
    limit: 8,
    now: input.now,
  });

  const autoTitleParts: string[] = [];
  if (mergedCriteria.bedroom_count !== null) {
    autoTitleParts.push(
      mergedCriteria.bedroom_count === 0
        ? "Studio"
        : `${mergedCriteria.bedroom_count}BR`
    );
  }
  if (
    mergedCriteria.preferred_neighborhoods.length > 0 ||
    mergedCriteria.preferred_cities.length > 0
  ) {
    autoTitleParts.push(
      [
        ...mergedCriteria.preferred_neighborhoods,
        ...mergedCriteria.preferred_cities,
      ]
        .slice(0, 2)
        .join(" / ")
    );
  } else if (mergedCriteria.commute_destination) {
    autoTitleParts.push(`Near ${mergedCriteria.commute_destination}`);
  }
  if (mergedCriteria.budget_max) {
    autoTitleParts.push(`Under ${formatGroundedValue(mergedCriteria.budget_max)}`);
  }

  const finalSearchName =
    input.searchName?.trim() ||
    (autoTitleParts.length > 0
      ? `${autoTitleParts.join(" · ")} Search`
      : "DFW Apartment Search");

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data: savedSearch, error } = await supabase
      .from("searches")
      .insert({
        agent_id: agentId,
        client_id: input.clientId || null,
        search_name: finalSearchName,
        raw_conversation: input.rawConversation || null,
        search_criteria: mergedCriteria,
        follow_up_questions: followUps.questions,
        status: "ACTIVE",
      })
      .select("*")
      .single();

    if (error || !savedSearch) {
      throw new Error(error?.message || "Failed to save search.");
    }

    if (matched.matches.length > 0) {
      await supabase.from("matches").insert(
        matched.matches.map((m) => ({
          search_id: savedSearch.id,
          property_id: m.property_id,
          match_rank: m.rank,
          reason_chips: m.reason_chips,
          match_score: m.match_score,
          match_explanation: m.match_explanation,
          match_rationale: m.rationale,
          mismatch_reasons: m.mismatch_reasons,
          score_breakdown: m.score_breakdown,
          verification_status: m.verification_status,
        }))
      );
    }

    if (input.clientId) {
      await supabase
        .from("clients")
        .update({ status: "Searching" })
        .eq("id", input.clientId)
        .in("status", ["New Lead", "Contacted"]);
    }

    return {
      search: savedSearch as SearchRecord,
      matchCounts,
      criteria: mergedCriteria,
      followUpQuestions: followUps.questions,
      matches: matched.matches,
      gated: false,
      provisional,
      missingRequiredFields,
      provider:
        extracted.provider === "openai" || matched.provider === "openai"
          ? "openai"
          : "deterministic-fallback",
    };
  }

  const search = await withTenantDb(authUserId, async (tx) => {
    const sRes = await tx.query<SearchRecord>(
      `INSERT INTO public.searches (
         agent_id, client_id, search_name, raw_conversation,
         search_criteria, follow_up_questions, status
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'ACTIVE')
       RETURNING *`,
      [
        agentId,
        input.clientId || null,
        finalSearchName,
        input.rawConversation || null,
        JSON.stringify(mergedCriteria),
        JSON.stringify(followUps.questions),
      ]
    );
    const savedSearch = sRes.rows[0];

    for (const m of matched.matches) {
      await tx.query(
        `INSERT INTO public.matches (
           search_id, property_id, match_rank, reason_chips, match_score, match_explanation,
           match_rationale, mismatch_reasons, score_breakdown, verification_status
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9::jsonb, $10)`,
        [
          savedSearch.id,
          m.property_id,
          m.rank,
          JSON.stringify(m.reason_chips),
          m.match_score,
          m.match_explanation,
          JSON.stringify(m.rationale),
          m.mismatch_reasons,
          JSON.stringify(m.score_breakdown),
          m.verification_status,
        ]
      );
    }

    if (input.clientId) {
      await tx.query(
        `UPDATE public.clients
         SET status = CASE WHEN status IN ('New Lead', 'Contacted') THEN 'Searching' ELSE status END
         WHERE id = $1`,
        [input.clientId]
      );
    }

    return savedSearch;
  });

  return {
    search,
    matchCounts,
    criteria: mergedCriteria,
    followUpQuestions: followUps.questions,
    matches: matched.matches,
    gated: false,
    provisional,
    missingRequiredFields,
    provider:
      extracted.provider === "openai" || matched.provider === "openai"
        ? "openai"
        : "deterministic-fallback",
  };
}

export async function listAgentSearches(
  authUserId: string
): Promise<SearchRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("searches")
      .select("*, clients(full_name)")
      .order("created_at", { ascending: false })
      .limit(15);

    return (data ?? []).map((r: Record<string, unknown>) => {
      const c = r.clients as { full_name?: string } | null;
      return {
        ...(r as unknown as SearchRecord),
        client_name: c?.full_name ?? null,
      };
    });
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<SearchRecord>(
      `SELECT s.*, c.full_name AS client_name
       FROM public.searches s
       LEFT JOIN public.clients c ON c.id = s.client_id
       ORDER BY s.created_at DESC
       LIMIT 15`
    );
    return res.rows;
  });
}
