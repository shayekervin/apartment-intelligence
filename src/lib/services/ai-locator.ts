import OpenAI from "openai";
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
import type {
  ApartmentMatchResult,
  ClientRecord,
  ExtractedSearchCriteria,
  PropertyWithIntelligence,
  SearchRecord,
} from "@/types/domain";
import { evaluateDeterministicMatches } from "./matching";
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

function cleanNullableString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAndMergeCriteria(
  raw: unknown,
  existing?: Partial<ExtractedSearchCriteria>
): ExtractedSearchCriteria | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  const rawMaxCommute = parseNullableInt(r.maximum_commute_minutes);
  const candidate = {
    preferred_cities: unionStringLists(
      existing?.preferred_cities,
      normalizeStringList(r.preferred_cities)
    ),
    preferred_neighborhoods: unionStringLists(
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
    amenities: unionStringLists(existing?.amenities, normalizeStringList(r.amenities)),
    pet_requirements:
      cleanNullableString(r.pet_requirements) ??
      existing?.pet_requirements ??
      null,
    parking_requirements:
      cleanNullableString(r.parking_requirements) ??
      existing?.parking_requirements ??
      null,
    lifestyle_preferences:
      cleanNullableString(r.lifestyle_preferences) ??
      existing?.lifestyle_preferences ??
      null,
    move_in_date:
      cleanNullableString(r.move_in_date) ?? existing?.move_in_date ?? null,
    additional_requirements:
      cleanNullableString(r.additional_requirements) ??
      existing?.additional_requirements ??
      null,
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
  existing?: Partial<ExtractedSearchCriteria>,
  history?: ChatHistoryItem[]
): ExtractedSearchCriteria {
  const lower = text.toLowerCase();

  const cities = new Set<string>(existing?.preferred_cities ?? []);
  for (const city of DFW_CITIES) {
    if (new RegExp(`\\b${city.toLowerCase()}\\b`, "i").test(text)) {
      cities.add(city);
    }
  }

  const neighborhoods = new Set<string>(existing?.preferred_neighborhoods ?? []);
  for (const n of DFW_NEIGHBORHOODS) {
    if (lower.includes(n.toLowerCase())) {
      neighborhoods.add(n);
    }
  }

  // Budget extraction (supports 3-5 digits e.g. $950, $1500, $1,500)
  let budgetMin = existing?.budget_min ?? null;
  let budgetMax = existing?.budget_max ?? null;

  const rangeMatch = text.match(
    /(?:between|from)\s*\$?\s*(\d{1,2},?\d{3}|\d{3,5})\s*(?:and|to|-)\s*\$?\s*(\d{1,2},?\d{3}|\d{3,5})/i
  );
  if (rangeMatch) {
    budgetMin = Number(rangeMatch[1].replace(/,/g, ""));
    budgetMax = Number(rangeMatch[2].replace(/,/g, ""));
  } else {
    const maxMatch =
      text.match(
        /(?:under|below|max(?:imum)?|up to|at most|less than|budget(?:\s+is|\s+of)?)\s*\$?\s*(\d{1,2},?\d{3}|\d{3,5})/i
      ) || text.match(/\$\s*(\d{1,2},?\d{3}|\d{3,5})\s*(?:max|or less|\/mo|per month|a month)?/i);
    if (maxMatch) {
      budgetMax = Number(maxMatch[1].replace(/,/g, ""));
    }
  }

  // Bedrooms extraction (handles hyphenated forms like "1-bedroom", "2-br", etc.)
  let bedroomCount = existing?.bedroom_count ?? null;
  if (/\bstudio\b/i.test(text)) {
    bedroomCount = 0;
  } else if (/\b(?:one[-\s]?bed(?:room)?s?|1[-\s]*(?:br|bed|bd|bedroom)s?)\b/i.test(text)) {
    bedroomCount = 1;
  } else if (/\b(?:two[-\s]?bed(?:room)?s?|2[-\s]*(?:br|bed|bd|bedroom)s?)\b/i.test(text)) {
    bedroomCount = 2;
  } else if (/\b(?:three[-\s]?bed(?:room)?s?|3[-\s]*(?:br|bed|bd|bedroom)s?)\b/i.test(text)) {
    bedroomCount = 3;
  }

  // Bathrooms extraction (handles hyphenated forms like "1.5-bath")
  let bathroomCount = existing?.bathroom_count ?? null;
  const bathMatch = text.match(/\b(\d(?:\.5)?)[-\s]*(?:ba|bath|bathroom)s?\b/i);
  if (bathMatch) {
    bathroomCount = Number(bathMatch[1]);
  } else if (/\btwo[-\s]?bath/i.test(text)) {
    bathroomCount = 2;
  } else if (/\bone[-\s]?bath/i.test(text)) {
    bathroomCount = 1;
  }

  // Move-in date extraction
  let moveInDate = existing?.move_in_date ?? null;
  const monthMatch = text.match(
    /\b((?:early|mid|late)\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{1,2})?(?:,?\s+20\d{2})?\b/i
  );
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    moveInDate = isoMatch[1];
  } else if (monthMatch) {
    moveInDate = monthMatch[0].trim();
  } else if (/\b(?:asap|immediately|right away)\b/i.test(text)) {
    moveInDate = "Immediate / ASAP";
  }

  // Parking extraction
  let parking = existing?.parking_requirements ?? null;
  if (/\bcovered\s+(?:parking|garage|carport|spot)\b/i.test(text) || (/\bcovered\b/i.test(text) && /\bpark/i.test(text))) {
    parking = "Covered";
  } else if (/\bgarage\b/i.test(text)) {
    parking = "Garage";
  } else if (/\bcarport\b/i.test(text)) {
    parking = "Carport";
  }

  // Amenities extraction
  const amenities = new Set<string>(existing?.amenities ?? []);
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
    if (regex.test(text)) {
      amenities.add(label);
    }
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
  }

  let maxCommute = existing?.maximum_commute_minutes ?? null;
  const minMatch = text.match(/\b(\d{1,2})\s*(?:-|\s)?(?:min|minute)s?\s+commute\b/i) ||
    text.match(/\bwithin\s+(\d{1,2})\s*(?:min|minute)s?\b/i);
  if (minMatch) {
    maxCommute = Number(minMatch[1]);
  }

  // Pet extraction (strict word boundaries so words like "labeled" never match)
  let petRequirements = existing?.pet_requirements ?? null;
  if (/\bno\s+pets?\b/i.test(text) || /\bdon'?t have (?:any )?pets?\b/i.test(text)) {
    petRequirements = "No pets";
  } else {
    const petMatch = text.match(
      /\b(?:\d+\s+)?(?:dogs?|cats?|pupp(?:y|ies)|golden retrievers?|labradors?|pets?)\b(?:\s*\([^)]+\)|\s+\d+\s*(?:lbs?|pounds?))?/i
    );
    if (petMatch) {
      petRequirements = petMatch[0].trim();
    }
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
    }
    if (/\bparking|garage|covered\b/i.test(lastAssistantMsg) && isShortNegative && !parking) {
      parking = "No preference";
    }
    if (
      /\bmove[-\s]?in|when\b/i.test(lastAssistantMsg) &&
      /\b(?:flexible|anytime|not sure|open)\b/i.test(text) &&
      !moveInDate
    ) {
      moveInDate = "Flexible";
    }
    if (/\b(?:studio|bedroom|layout)\b/i.test(lastAssistantMsg) && bedroomCount === null) {
      const trimmed = text.trim().toLowerCase();
      if (trimmed === "1" || /\b1\b/.test(trimmed)) bedroomCount = 1;
      else if (trimmed === "2" || /\b2\b/.test(trimmed)) bedroomCount = 2;
      else if (trimmed === "3" || /\b3\b/.test(trimmed)) bedroomCount = 3;
      else if (trimmed === "0" || trimmed === "studio") bedroomCount = 0;
    }
  }

  return extractedPreferencesSchema.parse({
    preferred_cities: Array.from(cities),
    preferred_neighborhoods: Array.from(neighborhoods),
    commute_destination: commuteDestination,
    maximum_commute_minutes: maxCommute,
    budget_min: budgetMin,
    budget_max: budgetMax,
    bedroom_count: bedroomCount,
    bathroom_count: bathroomCount,
    amenities: Array.from(amenities),
    pet_requirements: petRequirements,
    parking_requirements: parking,
    lifestyle_preferences: existing?.lifestyle_preferences ?? null,
    move_in_date: moveInDate,
    additional_requirements: existing?.additional_requirements ?? null,
  });
}

/**
 * 1. extractRenterPreferences
 * Transforms conversational renter input into schema-validated housing criteria.
 */
export async function extractRenterPreferences(
  conversationInput: string,
  existingCriteria?: Partial<ExtractedSearchCriteria>,
  history?: ChatHistoryItem[]
): Promise<{
  preferences: ExtractedSearchCriteria;
  provider: AiProviderMode;
}> {
  const baseline = deterministicExtractPreferences(
    conversationInput,
    existingCriteria,
    history
  );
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
preferred_cities (string[]), preferred_neighborhoods (string[]), commute_destination (string|null), maximum_commute_minutes (int|null), budget_min (int|null), budget_max (int|null), bedroom_count (number|null; 0 for studio), bathroom_count (number|null), amenities (string[]), pet_requirements (string|null), parking_requirements (string|null), lifestyle_preferences (string|null), move_in_date (string|null), additional_requirements (string|null).
Rules:
- Interpret short contextual replies (like "no", "yes", "1", "flexible") against the immediately preceding assistant question in recent_history (for example, "no" after a pets question -> pet_requirements: "No pets").
- Preserve all already-confirmed values from existing_criteria unless the renter explicitly updates them.
- Always return JSON arrays ([] when empty, never null) for preferred_cities, preferred_neighborhoods, and amenities, and plain numbers (not currency strings) for numeric fields.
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
    const merged = normalizeAndMergeCriteria(rawParsed, baseline);
    if (!merged) {
      logOpenAiFallback("extractRenterPreferences", "Schema normalization failed");
      return { preferences: baseline, provider: "deterministic-fallback" };
    }
    return { preferences: merged, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("extractRenterPreferences", err);
    return { preferences: baseline, provider: "deterministic-fallback" };
  }
}

/**
 * 2. generateFollowUpQuestions
 * Generates at most 1-2 concise, non-repetitive follow-up questions for missing high-value criteria.
 */
export async function generateFollowUpQuestions(
  preferences: ExtractedSearchCriteria,
  history?: ChatHistoryItem[]
): Promise<{
  questions: string[];
  missing_critical_fields: string[];
  provider: AiProviderMode;
}> {
  const alreadyAsked = detectTopicsAskedInHistory(history);
  const missing: string[] = [];
  const deterministicQuestions: string[] = [];

  if (preferences.budget_max === null && !alreadyAsked.has("budget_max")) {
    missing.push("budget_max");
    deterministicQuestions.push(
      "What monthly base-rent ceiling would you like to stay under?"
    );
  }
  if (preferences.bedroom_count === null && !alreadyAsked.has("bedroom_count")) {
    missing.push("bedroom_count");
    deterministicQuestions.push(
      "Are you looking for a studio, 1-bedroom, or 2+ bedroom layout?"
    );
  }
  if (
    preferences.preferred_cities.length === 0 &&
    preferences.preferred_neighborhoods.length === 0 &&
    !preferences.commute_destination &&
    !alreadyAsked.has("location")
  ) {
    missing.push("location");
    deterministicQuestions.push(
      "Which part of Dallas–Fort Worth or work commute hub do you want to be near?"
    );
  }
  if (!preferences.move_in_date && !alreadyAsked.has("move_in_date")) {
    missing.push("move_in_date");
    deterministicQuestions.push("When are you planning to move in?");
  }
  if (!preferences.pet_requirements && !alreadyAsked.has("pet_requirements")) {
    missing.push("pet_requirements");
    deterministicQuestions.push(
      "Will you be moving with any pets so we can check breed and weight policies?"
    );
  }

  const knownCoreCount = [
    preferences.budget_max !== null,
    preferences.bedroom_count !== null,
    preferences.preferred_cities.length > 0 ||
      preferences.preferred_neighborhoods.length > 0 ||
      Boolean(preferences.commute_destination),
    Boolean(preferences.move_in_date),
    Boolean(preferences.pet_requirements),
  ].filter(Boolean).length;

  const maxQuestions = knownCoreCount >= 3 ? 1 : 2;

  const fallback = followUpQuestionsSchema.parse({
    questions: deterministicQuestions.slice(0, maxQuestions),
    missing_critical_fields: missing,
  });

  const client = getOpenAiClient();
  if (!client || fallback.questions.length === 0) {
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
          content: `You are a friendly Dallas–Fort Worth apartment concierge assistant. Given current extracted preferences, topics_already_asked, and missing_critical_fields, return JSON {"questions": string[], "missing_critical_fields": string[]} with at most ${maxQuestions} brief, conversational follow-up question(s). NEVER repeat any topic in topics_already_asked or ask about criteria already set in preferences.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            preferences,
            topics_already_asked: Array.from(alreadyAsked),
            missing_critical_fields: missing,
          }),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      logOpenAiFallback("generateFollowUpQuestions", "Empty completion content");
      return { ...fallback, provider: "deterministic-fallback" };
    }
    const validated = followUpQuestionsSchema.safeParse(JSON.parse(raw));
    if (!validated.success) {
      logOpenAiFallback("generateFollowUpQuestions", validated.error.message);
      return { ...fallback, provider: "deterministic-fallback" };
    }
    return {
      questions: validated.data.questions.slice(0, maxQuestions),
      missing_critical_fields: validated.data.missing_critical_fields,
      provider: "openai",
    };
  } catch (err) {
    logOpenAiFallback("generateFollowUpQuestions", err);
    return { ...fallback, provider: "deterministic-fallback" };
  }
}

/**
 * 3. searchProperties
 * Retrieves real shared PostgreSQL property intelligence records (never fabricated).
 */
export async function searchProperties(
  criteria: ExtractedSearchCriteria,
  options?: { authUserId?: string }
): Promise<PropertyWithIntelligence[]> {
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
    if(p.is_demo_seed) return process.env.PAI_TEST_DB_URI ? [p] : [];
    // Keep cost, layout and availability on the same checked floor plan.
    const plans=p.floor_plans.filter(f=>allowed[f.id]===p.id &&
      f.availability_status==="AVAILABLE" && f.pricing_min!=null &&
      (criteria.bedroom_count==null || f.bedrooms===criteria.bedroom_count) &&
      (criteria.bathroom_count==null || f.bathrooms>=criteria.bathroom_count) &&
      (criteria.budget_max==null || f.pricing_min<=criteria.budget_max));
    if(!plans.length || p.effective_verification_status!=="VERIFIED") return [];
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
  const client = getOpenAiClient();
  if (!client) {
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
- NEVER invent pricing, availability, or fees.
- If mismatch_reasons is non-empty, you MUST explicitly state those trade-offs or hard mismatches.
- Mention the verification status (${match.verification_status}) if pricing needs confirmation or is outdated.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            criteria,
            property: {
              name: match.property.property_name,
              city: match.property.city,
              neighborhood: match.property.neighborhood,
              verification_status: match.verification_status,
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
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    const parsed = matchExplanationSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      logOpenAiFallback("explainPropertyMatch", parsed.error.message);
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    return { explanation: parsed.data.explanation, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("explainPropertyMatch", err);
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
  options?: { limit?: number }
): Promise<{
  matches: ApartmentMatchResult[];
  provider: AiProviderMode;
}> {
  const scored = evaluateDeterministicMatches(criteria, candidateProperties);
  const top = scored.slice(0, options?.limit ?? 8);

  const client = getOpenAiClient();
  if (!client) {
    return { matches: top, provider: "deterministic-fallback" };
  }

  const enriched = await Promise.all(
    top.map(async (m, idx) => {
      if (idx > 3) return m;
      const explained = await explainPropertyMatch(criteria, m);
      return {
        ...m,
        match_explanation: explained.explanation,
        ai_provider: explained.provider,
      };
    })
  );

  return {
    matches: enriched,
    provider: enriched.some((m) => m.ai_provider === "openai")
      ? "openai"
      : "deterministic-fallback",
  };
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
    const pros: string[] = [];
    const cons: string[] = [];

    if (p.neighborhood) {
      pros.push(`${p.neighborhood} (${p.city}) location`);
    }
    if (p.amenities.length > 0) {
      pros.push(`Highlights: ${p.amenities.slice(0, 4).join(", ")}`);
    }
    if (p.active_special) {
      pros.push(`Recorded special: ${p.active_special}`);
    }

    if (p.effective_verification_status === "OUTDATED") {
      cons.push(
        `Pricing is OUTDATED (${p.days_since_verified ?? "30+"} days since check) — must re-verify before touring`
      );
    } else if (p.effective_verification_status === "NEEDS_CONFIRMATION") {
      cons.push("Rate & availability require current leasing desk confirmation");
    }

    if (
      criteria?.budget_max &&
      p.min_rent !== null &&
      p.min_rent > criteria.budget_max
    ) {
      cons.push(
        `Starting base rent ($${p.min_rent.toLocaleString()}/mo) is above $${criteria.budget_max.toLocaleString()}/mo target`
      );
    }

    if (cons.length === 0) {
      cons.push("Standard subject-to-change daily pricing; lock rate upon application");
    }

    const monthlyNote =
      p.min_rent !== null
        ? `Estimated base rent range: $${p.min_rent.toLocaleString()}–$${(p.max_rent ?? p.min_rent).toLocaleString()}/mo (non-guaranteed; excludes utilities unless verified).`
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
      verified_move_in_fees_note: moveInNote,
    };
  });

  const fallback = comparisonSynthesisSchema.parse({
    summary_note: `Prepared comparison of ${properties.length} Dallas–Fort Worth apartment ${properties.length === 1 ? "community" : "communities"}. All pricing and availability are subject to leasing office confirmation as indicated by each property's verification badge.`,
    items: deterministicItems,
  });

  const client = getOpenAiClient();
  if (!client) {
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
          content:
            'Synthesize an apartment comparison summary strictly from the provided database records. Return JSON matching {"summary_note": string, "items": [{"property_id": string, "pros": string[], "cons": string[], "estimated_monthly_note": string, "verified_move_in_fees_note": string}]}. NEVER invent fees, deposits, or guaranteed totals.',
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
      return { ...fallback, provider: "deterministic-fallback" };
    }
    const parsed = comparisonSynthesisSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      logOpenAiFallback("generateComparisonReport", parsed.error.message);
      return { ...fallback, provider: "deterministic-fallback" };
    }

    const requestedIds = new Set(fallback.items.map((item) => item.property_id));
    const modelByPropertyId = new Map<string, (typeof fallback.items)[number]>();
    for (const item of parsed.data.items) {
      if (!requestedIds.has(item.property_id)) {
        continue;
      }
      if (!modelByPropertyId.has(item.property_id)) {
        modelByPropertyId.set(item.property_id, item);
      }
    }

    if (fallback.items.length > 0 && modelByPropertyId.size === 0) {
      logOpenAiFallback(
        "generateComparisonReport",
        "No requested property IDs matched"
      );
      return { ...fallback, provider: "deterministic-fallback" };
    }

    const reconciledItems = fallback.items.map(
      (fallbackItem) =>
        modelByPropertyId.get(fallbackItem.property_id) ?? fallbackItem
    );

    return {
      summary_note: parsed.data.summary_note,
      items: reconciledItems,
      provider: "openai",
    };
  } catch (err) {
    logOpenAiFallback("generateComparisonReport", err);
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
    parts.push(`Max Budget: $${preferences.budget_max.toLocaleString()}/mo`);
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

  return { summary, provider };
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
  promptClient: Pick<ClientRecord, "full_name" | "move_in_date" | "budget_max">,
  topMatches: Array<{
    property_name: string;
    city: string;
    verification_status: string;
  }>
): Set<number> {
  const allowed = new Set<number>();
  if (
    typeof promptClient.budget_max === "number" &&
    Number.isFinite(promptClient.budget_max)
  ) {
    allowed.add(Math.round(promptClient.budget_max * 100) / 100);
  }
  const textFields: Array<string | null | undefined> = [
    promptClient.full_name,
    promptClient.move_in_date,
    ...topMatches.flatMap((m) => [
      m.property_name,
      m.city,
      m.verification_status,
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
 * Drafts an agent follow-up SMS or Email referencing grounded property matches
 * with clear verification caveats.
 */
export async function draftClientFollowUp(
  clientRecord: Pick<ClientRecord, "full_name" | "move_in_date" | "budget_max">,
  topMatches: Array<{
    property_name: string;
    city: string;
    verification_status: string;
  }>,
  channel: "sms" | "email" = "sms"
): Promise<{ draft: string; provider: AiProviderMode }> {
  const firstName = clientRecord.full_name.split(" ")[0] || "there";
  const propList =
    topMatches.length > 0
      ? topMatches
          .slice(0, 3)
          .map(
            (m) =>
              `${m.property_name} (${m.city} — ${m.verification_status.replace("_", " ")})`
          )
          .join(", ")
      : "several Dallas–Fort Worth options matching your criteria";

  const deterministicDraft =
    channel === "email"
      ? `Hi ${firstName},\n\nI put together your DFW apartment shortlist based on${clientRecord.budget_max ? ` your $${clientRecord.budget_max.toLocaleString()}/mo budget` : " your housing preferences"}${clientRecord.move_in_date ? ` and ${clientRecord.move_in_date} move-in target` : ""}. Top communities to review include: ${propList}.\n\nPlease note that apartment rates and specials update daily and any non-verified items will be confirmed directly with the leasing desk before we tour. Which days work best to schedule tours?\n\nBest,`
      : `Hi ${firstName}! I pulled your top DFW apartment matches (${propList}). Rates are subject to daily leasing confirmation — want me to lock in tour times for your favorites this week?`;

  const client = getOpenAiClient();
  if (!client) {
    return { draft: deterministicDraft, provider: "deterministic-fallback" };
  }

  const promptClient = {
    full_name: clientRecord.full_name,
    move_in_date: clientRecord.move_in_date,
    budget_max: clientRecord.budget_max,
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
            "Draft a concise, warm, professional follow-up from an independent Dallas–Fort Worth apartment locator to their client. Reference ONLY the provided matched property names and note that rates are subject to leasing office confirmation. Never invent prices.",
        },
        {
          role: "user",
          content: JSON.stringify({
            channel,
            client: promptClient,
            matched_properties: topMatches,
          }),
        },
      ],
    });
    const rawContent = completion.choices[0]?.message?.content;
    const validated = getFollowUpDraftSchema(channel).safeParse(rawContent);
    if (!validated.success) {
      logOpenAiFallback("draftClientFollowUp", validated.error.message);
      return { draft: deterministicDraft, provider: "deterministic-fallback" };
    }
    const allowedAmounts = collectAllowedDollarAmounts(promptClient, topMatches);
    if (!hasOnlyGroundedDollarAmounts(validated.data, allowedAmounts)) {
      logOpenAiFallback(
        "draftClientFollowUp",
        "Ungrounded dollar amount in draft"
      );
      return { draft: deterministicDraft, provider: "deterministic-fallback" };
    }
    return { draft: validated.data, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("draftClientFollowUp", err);
    return { draft: deterministicDraft, provider: "deterministic-fallback" };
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
    newlyCaptured.push(`under $${curr.budget_max.toLocaleString()}/mo`);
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
    const rentPart = minRent ? `starting around $${minRent.toLocaleString()}/mo` : "pricing on request";
    const details: string[] = [];
    if (p.parking_information) details.push(`Parking: ${p.parking_information}`);
    if (p.pet_policy) details.push(`Pets: ${p.pet_policy}`);
    if (p.active_special) details.push(`Special: ${p.active_special}`);
    paragraphs.push(
      `Here is what we have on file for ${p.property_name} (${p.neighborhood || p.city}, ${rentPart}, status: ${mentionedMatch.verification_status.replace("_", " ")}): ${details.join(" · ") || p.amenities.slice(0, 4).join(", ")}.`
    );
  } else if ((asksSpecials || asksParking) && newlyCaptured.length === 0 && topMatches.length > 0) {
    const breakdown = topMatches
      .map((m) => {
        const p = m.property;
        const bits: string[] = [];
        if (asksParking && p.parking_information) {
          bits.push(`Parking: ${p.parking_information}`);
        }
        if (asksSpecials) {
          bits.push(
            p.active_special
              ? `Special: ${p.active_special}`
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
        const rentStr = rent ? `est. from $${rent.toLocaleString()}/mo` : "pricing on request";
        return `${m.property.property_name} (${m.property.neighborhood || m.property.city}, ${rentStr})`;
      })
      .join("; ");
    const leadLine =
      strongMatches.length > 0
        ? `I found ${strongMatches.length} DFW ${strongMatches.length === 1 ? "community" : "communities"} fitting your search — top options include ${highlights}.`
        : `Here are ${topMatches.length} closest DFW options to compare based on what you shared: ${highlights}.`;
    paragraphs.push(leadLine);
    paragraphs.push(
      "Note: listed rents reflect recorded snapshots (marked VERIFIED, NEEDS CONFIRMATION, or OUTDATED below) and are confirmed live with each leasing desk before you apply."
    );
  } else if (newlyCaptured.length > 0) {
    const topPick = topMatches[0];
    const topStr = topPick
      ? ` ${strongMatches.length} ${strongMatches.length === 1 ? "community" : "communities"} fit best right now, led by ${topPick.property.property_name} (${topPick.property.neighborhood || topPick.property.city}${(topPick.matching_floor_plans[0]?.pricing_min ?? topPick.property.min_rent) ? `, est. from $${(topPick.matching_floor_plans[0]?.pricing_min ?? topPick.property.min_rent)!.toLocaleString()}/mo` : ""}).`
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

  return paragraphs.join("\n\n");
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
}): Promise<{ reply: string; provider: AiProviderMode }> {
  if (input.matches.length === 0) {
    const next = input.followUpQuestions[0] ??
      `You can share your contact information so ${input.agent.full_name} can check with leasing offices.`;
    return {
      reply: `I don’t have any real apartment listings to recommend for this search yet. ${next}`,
      provider: "deterministic-fallback",
    };
  }
  const deterministicReply = buildDeterministicConciergeReply(input);
  const client = getOpenAiClient();
  if (!client) {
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
    verification_status: m.verification_status,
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
- Ground every property name, rent range, special, parking detail, and pet policy STRICTLY in grounded_matches. NEVER fabricate prices, availability, concessions, or fees.
- On the first results turn (prior_assistant_turns === 0) or if a top match is NEEDS_CONFIRMATION or OUTDATED, briefly mention in one natural sentence that listed prices are database snapshots subject to leasing-office confirmation. Do NOT paste a long repetitive disclaimer on subsequent turns.
- Highlight 2-3 specific communities from grounded_matches by name with starting rent and key fit/trade-off when relevant.
- Ask at most ONE brief follow-up question ONLY if suggested_follow_ups is non-empty; otherwise invite the renter to ask about specific communities, compare favorites below, or submit their contact info on the right for live rate checks and tours.
- Fair Housing compliant. Keep response crisp and mobile-friendly (under 115 words).`,
        },
        {
          role: "user",
          content: JSON.stringify({
            prior_assistant_turns: priorAssistantTurns,
            recent_history: input.history.slice(-8),
            latest_renter_message: input.message,
            current_criteria: input.criteria,
            grounded_matches: compactMatches,
            suggested_follow_ups: input.followUpQuestions.slice(0, 1),
          }),
        },
      ],
    });

    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) {
      logOpenAiFallback("generateConciergeReply", "Empty completion content");
      return { reply: deterministicReply, provider: "deterministic-fallback" };
    }
    return { reply: text, provider: "openai" };
  } catch (err) {
    logOpenAiFallback("generateConciergeReply", err);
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
  }
): Promise<{
  search: SearchRecord;
  criteria: ExtractedSearchCriteria;
  followUpQuestions: string[];
  matches: ApartmentMatchResult[];
  provider: AiProviderMode;
}> {
  const extracted = input.rawConversation
    ? await extractRenterPreferences(
        input.rawConversation,
        input.criteriaOverrides
      )
    : {
        preferences: extractedPreferencesSchema.parse(
          input.criteriaOverrides ?? {}
        ),
        provider: "deterministic-fallback" as AiProviderMode,
      };

  const mergedCriteria = extractedPreferencesSchema.parse({
    ...extracted.preferences,
    ...Object.fromEntries(
      Object.entries(input.criteriaOverrides ?? {}).filter(
        ([, v]) => v !== undefined
      )
    ),
  });

  const followUps = await generateFollowUpQuestions(mergedCriteria);
  const candidates = await searchProperties(mergedCriteria, { authUserId });
  const matched = await matchApartments(mergedCriteria, candidates, {
    limit: 8,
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
    autoTitleParts.push(`Under $${mergedCriteria.budget_max}`);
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
          match_score: m.match_score,
          match_explanation: m.match_explanation,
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
      criteria: mergedCriteria,
      followUpQuestions: followUps.questions,
      matches: matched.matches,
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
           search_id, property_id, match_score, match_explanation,
           mismatch_reasons, score_breakdown, verification_status
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          savedSearch.id,
          m.property_id,
          m.match_score,
          m.match_explanation,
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
    criteria: mergedCriteria,
    followUpQuestions: followUps.questions,
    matches: matched.matches,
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
