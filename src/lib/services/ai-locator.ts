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

function getOpenAiClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  return new OpenAI({ apiKey });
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
  existing?: Partial<ExtractedSearchCriteria>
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

  // Budget extraction
  let budgetMin = existing?.budget_min ?? null;
  let budgetMax = existing?.budget_max ?? null;

  const rangeMatch = text.match(
    /(?:between|from)\s*\$?\s*(\d{1,2},?\d{3})\s*(?:and|to|-)\s*\$?\s*(\d{1,2},?\d{3})/i
  );
  if (rangeMatch) {
    budgetMin = Number(rangeMatch[1].replace(/,/g, ""));
    budgetMax = Number(rangeMatch[2].replace(/,/g, ""));
  } else {
    const maxMatch =
      text.match(
        /(?:under|below|max(?:imum)?|up to|at most|less than|budget(?:\s+is|\s+of)?)\s*\$?\s*(\d{1,2},?\d{3})/i
      ) || text.match(/\$\s*(\d{1,2},?\d{3})\s*(?:max|or less|\/mo|per month|a month)?/i);
    if (maxMatch) {
      budgetMax = Number(maxMatch[1].replace(/,/g, ""));
    }
  }

  // Bedrooms extraction
  let bedroomCount = existing?.bedroom_count ?? null;
  if (/\bstudio\b/i.test(text)) {
    bedroomCount = 0;
  } else if (/\b(?:one[-\s]?bed(?:room)?|1\s*(?:br|bed|bd|bedroom))\b/i.test(text)) {
    bedroomCount = 1;
  } else if (/\b(?:two[-\s]?bed(?:room)?|2\s*(?:br|bed|bd|bedroom))\b/i.test(text)) {
    bedroomCount = 2;
  } else if (/\b(?:three[-\s]?bed(?:room)?|3\s*(?:br|bed|bd|bedroom))\b/i.test(text)) {
    bedroomCount = 3;
  }

  // Bathrooms extraction
  let bathroomCount = existing?.bathroom_count ?? null;
  const bathMatch = text.match(/\b(\d(?:\.5)?)\s*(?:ba|bath|bathroom)s?\b/i);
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
  if (/\bcovered\s+(?:parking|garage|carport|spot)\b/i.test(text) || /\bcovered\b/i.test(text) && /\bpark/i.test(text)) {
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
  if (/\bno\s+pets?\b/i.test(text)) {
    petRequirements = "No pets";
  } else {
    const petMatch = text.match(
      /\b(?:\d+\s+)?(?:dogs?|cats?|pupp(?:y|ies)|golden retrievers?|labradors?|pets?)\b(?:\s*\([^)]+\)|\s+\d+\s*(?:lbs?|pounds?))?/i
    );
    if (petMatch) {
      petRequirements = petMatch[0].trim();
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
  existingCriteria?: Partial<ExtractedSearchCriteria>
): Promise<{
  preferences: ExtractedSearchCriteria;
  provider: AiProviderMode;
}> {
  const baseline = deterministicExtractPreferences(
    conversationInput,
    existingCriteria
  );
  const client = getOpenAiClient();

  if (!client) {
    return { preferences: baseline, provider: "deterministic-fallback" };
  }

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You extract structured Dallas–Fort Worth apartment search preferences into strict JSON matching these keys:
preferred_cities (string[]), preferred_neighborhoods (string[]), commute_destination (string|null), maximum_commute_minutes (int|null), budget_min (int|null), budget_max (int|null), bedroom_count (number|null; 0 for studio), bathroom_count (number|null), amenities (string[]), pet_requirements (string|null), parking_requirements (string|null), lifestyle_preferences (string|null), move_in_date (string|null), additional_requirements (string|null).
Fair Housing compliance: NEVER extract or infer protected characteristics (race, religion, national origin, sex, familial status, disability). Never invent requirements not stated by the renter.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            existing_criteria: existingCriteria ?? {},
            renter_message: conversationInput,
          }),
        },
      ],
    });

    const content = completion.choices[0]?.message?.content;
    if (!content) {
      return { preferences: baseline, provider: "deterministic-fallback" };
    }
    const parsed = extractedPreferencesSchema.safeParse(JSON.parse(content));
    if (!parsed.success) {
      return { preferences: baseline, provider: "deterministic-fallback" };
    }
    return { preferences: parsed.data, provider: "openai" };
  } catch {
    return { preferences: baseline, provider: "deterministic-fallback" };
  }
}

/**
 * 2. generateFollowUpQuestions
 * Generates at most 2-3 concise follow-up questions for missing high-value criteria.
 */
export async function generateFollowUpQuestions(
  preferences: ExtractedSearchCriteria
): Promise<{
  questions: string[];
  missing_critical_fields: string[];
  provider: AiProviderMode;
}> {
  const missing: string[] = [];
  const deterministicQuestions: string[] = [];

  if (preferences.budget_max === null) {
    missing.push("budget_max");
    deterministicQuestions.push(
      "What monthly base-rent ceiling would you like to stay under?"
    );
  }
  if (preferences.bedroom_count === null) {
    missing.push("bedroom_count");
    deterministicQuestions.push(
      "Are you looking for a studio, 1-bedroom, or 2+ bedroom layout?"
    );
  }
  if (
    preferences.preferred_cities.length === 0 &&
    preferences.preferred_neighborhoods.length === 0 &&
    !preferences.commute_destination
  ) {
    missing.push("location");
    deterministicQuestions.push(
      "Which part of Dallas–Fort Worth or work commute hub do you want to be near?"
    );
  }
  if (!preferences.move_in_date && deterministicQuestions.length < 3) {
    missing.push("move_in_date");
    deterministicQuestions.push("When are you planning to move in?");
  }
  if (!preferences.pet_requirements && deterministicQuestions.length < 2) {
    missing.push("pet_requirements");
    deterministicQuestions.push(
      "Will you be moving with any pets so we can check breed and weight policies?"
    );
  }

  const fallback = followUpQuestionsSchema.parse({
    questions: deterministicQuestions.slice(0, 2),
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
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            'You are a friendly Dallas–Fort Worth apartment concierge assistant. Given current extracted preferences and missing fields, return JSON {"questions": string[], "missing_critical_fields": string[]} with at most 2 brief, conversational follow-up questions. Never overwhelm the renter.',
        },
        {
          role: "user",
          content: JSON.stringify({
            preferences,
            missing_critical_fields: missing,
          }),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) return { ...fallback, provider: "deterministic-fallback" };
    const validated = followUpQuestionsSchema.safeParse(JSON.parse(raw));
    if (!validated.success) {
      return { ...fallback, provider: "deterministic-fallback" };
    }
    return { ...validated.data, provider: "openai" };
  } catch {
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

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    properties = supabase
      ? await hydratePropertiesFromSupabase(supabase, {
          onlyActive: true,
          includeLocatorNotes: Boolean(options?.authUserId),
        })
      : [];
  } else {
    properties = options?.authUserId
      ? await withTenantDb(options.authUserId, (tx) =>
          hydratePropertiesFromExecutor(tx, {
            onlyActive: true,
            includeLocatorNotes: true,
          })
        )
      : await withAnonDb((tx) =>
          hydratePropertiesFromExecutor(tx, { onlyActive: true })
        );
  }

  if (criteria.preferred_cities.length === 0) {
    return properties;
  }

  return properties;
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
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    const parsed = matchExplanationSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return {
        explanation: match.match_explanation,
        provider: "deterministic-fallback",
      };
    }
    return { explanation: parsed.data.explanation, provider: "openai" };
  } catch {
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
    if (!raw) return { ...fallback, provider: "deterministic-fallback" };
    const parsed = comparisonSynthesisSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return { ...fallback, provider: "deterministic-fallback" };
    }
    return { ...parsed.data, provider: "openai" };
  } catch {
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

  try {
    const completion = await client.chat.completions.create({
      model: getModelName(),
      temperature: 0.3,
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
            client: clientRecord,
            matched_properties: topMatches,
          }),
        },
      ],
    });
    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) {
      return { draft: deterministicDraft, provider: "deterministic-fallback" };
    }
    return { draft: text, provider: "openai" };
  } catch {
    return { draft: deterministicDraft, provider: "deterministic-fallback" };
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
