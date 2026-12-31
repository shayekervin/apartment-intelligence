import { afterEach, describe, expect, it, vi } from "vitest";
import { computeSoftBudget } from "@/lib/config/budget";
import {
  fuzzyLookupMonthName,
  inferMoveInWindow,
  MOVE_IN_INFERRED_CONFIDENCE,
} from "@/lib/config/move-in";
import {
  classifyPetsRequired,
  deduplicateAmenities,
  deduplicateNeighborhoods,
  extractRenterPreferences,
  getOpenAiClient,
  normalizeAndMergeCriteria,
  parseMoveInDateText,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";

const FIXED_DEC_2026 = new Date("2026-12-15T18:00:00Z");

function mockChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-intake-fix-test",
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "gpt-4o-mini",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    }
  );
}

function stubOpenAiResponse(content: Record<string, unknown>) {
  vi.stubEnv("OPENAI_API_KEY", "sk-test-intake-fixes");
  resetOpenAiClientForTests();
  const client = getOpenAiClient();
  if (!client) throw new Error("Expected OpenAI client to initialize");
  return vi
    .spyOn(client as unknown as { fetch: typeof fetch }, "fetch")
    .mockResolvedValueOnce(mockChatCompletionResponse(JSON.stringify(content)));
}

describe("intake extraction fixes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  describe("extraction provenance", () => {
    it.each([
      ["no petz", "No pets", "none"],
      ["no pets", "No pets", "none"],
      ["dog", "Dog", "dog"],
    ])("quotes stated pets in %s despite default model metadata", async (phrase, text, value) => {
      stubOpenAiResponse({
        pet_requirements: text,
        pets_required: value,
        field_provenance: {
          pet_requirements: { method: "literal", confidence: 1, source_span: phrase },
          pets_required: { method: "default", confidence: 0, source_span: null },
        },
      });
      const { preferences, provider } = await extractRenterPreferences("In Dallas, " + phrase);
      expect(provider).toBe("openai");
      expect(preferences.pets_required).toBe(value);
      expect(preferences.field_provenance?.pets_required).toEqual({
        method: "literal", confidence: 1, source_span: phrase,
      });
    });

    it.each([
      ["golden retrever", "Have a golden retriever"],
      ["perro", "Dog"],
    ])("grounds a normalized dog in %s", async (phrase, text) => {
      stubOpenAiResponse({
        pet_requirements: text,
        pets_required: "dog",
        field_provenance: {
          pets_required: { method: "default", confidence: 0, source_span: null },
        },
      });
      const { preferences, provider } = await extractRenterPreferences("Plano, " + phrase);
      expect(provider).toBe("openai");
      expect(preferences.pets_required).toBe("dog");
      expect(preferences.field_provenance?.pets_required).toEqual({
        method: "literal", confidence: 1, source_span: phrase,
      });
    });

    it("reserves default for an unknown pet requirement", async () => {
      vi.stubEnv("OPENAI_API_KEY", "");
      const { preferences } = await extractRenterPreferences("Studio in Dallas");
      expect(preferences.pets_required).toBe("unknown");
      expect(preferences.field_provenance?.pets_required).toEqual({
        method: "default", confidence: 0, source_span: null,
      });
    });

    it("replaces placeholder citations with a renter quote or null", async () => {
      const message = "Wait, let's bring the rent down to around $1,700 instead.";
      stubOpenAiResponse({
        budget_max: 1700,
        field_provenance: {
          budget_max: { method: "literal", confidence: 1, source_span: "renter_message" },
          bedroom_count: { method: "literal", confidence: 1, source_span: "existing_criteria" },
        },
      });
      const { provider, preferences } = await extractRenterPreferences(message, {
        bedroom_count: 2, budget_max: 2200,
      });
      expect(provider).toBe("openai");
      expect(preferences.budget_max).toBe(1700);
      expect(preferences.field_provenance?.budget_max.source_span).toBe("around $1,700");
      expect(preferences.field_provenance?.bedroom_count.source_span).toBeNull();
      for (const entry of Object.values(preferences.field_provenance ?? {})) {
        if (entry.source_span !== null) expect(message).toContain(entry.source_span);
      }
    });
  });

  describe("FIX 1: fuzzy month fallback", () => {
    it.each([
      ["Febuary 2027", 2, 2027, false],
      ["Agust 2027", 8, 2027, false],
      ["Septmber 2027", 9, 2027, false],
      ["mid Novmber 2027", 11, 2027, true],
      ["Decmber 2027", 12, 2027, false],
      ["Octber 2027", 10, 2027, false],
      ["Janury 2027", 1, 2027, false],
    ])(
      "parses misspelled month %j in parseMoveInDateText and inferMoveInWindow",
      (input, expectedMonth, expectedYear, expectedInferFlexible) => {
        expect(parseMoveInDateText(input)).toEqual({
          month: expectedMonth,
          year: expectedYear,
          flexible: false,
        });

        const inferred = inferMoveInWindow(input, { now: FIXED_DEC_2026 });
        expect(inferred.month).toBe(expectedMonth);
        expect(inferred.year).toBe(expectedYear);
        expect(inferred.flexible).toBe(expectedInferFlexible);
        expect(inferred.monthProvenance?.method).toBe("inferred");
        expect(inferred.monthProvenance?.confidence).toBe(
          MOVE_IN_INFERRED_CONFIDENCE
        );
      }
    );

    it.each([
      "maybe 2027",
      "Show me matches",
      "market",
      "decided",
      "separate",
      "spring",
      "sometime this summer",
      "Fe 2027",
      "Ju 2027",
    ])("does not invent a month for %j", (input) => {
      expect(parseMoveInDateText(input).month).toBeNull();
      expect(inferMoveInWindow(input, { now: FIXED_DEC_2026 }).month).toBeNull();
    });

    it("returns null for short or non-matching fuzzy tokens", () => {
      expect(fuzzyLookupMonthName("fe")).toBeNull();
      expect(fuzzyLookupMonthName("ju")).toBeNull();
      expect(fuzzyLookupMonthName("maybe")).toBeNull();
      expect(fuzzyLookupMonthName("market")).toBeNull();
      expect(fuzzyLookupMonthName("junes")).toBeNull();
    });

    it("keeps OpenAI guard from inventing a missing month", async () => {
      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_max: 1500,
        move_in_date: "spring",
        move_in_month: 5,
        move_in_year: 2027,
        pets_required: "none",
      });

      const res = await extractRenterPreferences(
        "1br in Dallas under $1,500, moving in spring, no pets",
        undefined,
        undefined,
        { now: FIXED_DEC_2026 }
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.move_in_month).toBeNull();
      expect(res.preferences.move_in_year).toBeNull();
    });
  });

  describe("FIX 2: Spanish month names", () => {
    it.each([
      ["ene 2027", 1, 2027],
      ["enero 2027", 1, 2027],
      ["feb 2027", 2, 2027],
      ["febrero 2027", 2, 2027],
      ["mar 2027", 3, 2027],
      ["marzo 2027", 3, 2027],
      ["abr 2027", 4, 2027],
      ["abril 2027", 4, 2027],
      ["may 2027", 5, 2027],
      ["mayo 2027", 5, 2027],
      ["jun 2027", 6, 2027],
      ["junio 2027", 6, 2027],
      ["jul 2027", 7, 2027],
      ["julio 2027", 7, 2027],
      ["ago 2027", 8, 2027],
      ["ago 15", 8, null],
      ["agosto 2027", 8, 2027],
      ["sep 2027", 9, 2027],
      ["sept 2027", 9, 2027],
      ["septiembre 2027", 9, 2027],
      ["setiembre 2027", 9, 2027],
      ["oct 2027", 10, 2027],
      ["octubre 2027", 10, 2027],
      ["nov 2027", 11, 2027],
      ["noviembre 2027", 11, 2027],
      ["dic 2027", 12, 2027],
      ["diciembre 2027", 12, 2027],
    ])("recognizes Spanish alias %j", (input, expectedMonth, expectedYear) => {
      const parsed = parseMoveInDateText(input);
      expect(parsed.month).toBe(expectedMonth);
      expect(parsed.year).toBe(expectedYear);

      const inferred = inferMoveInWindow(input, { now: FIXED_DEC_2026 });
      expect(inferred.month).toBe(expectedMonth);
      if (expectedYear !== null) {
        expect(inferred.year).toBe(expectedYear);
      }
    });

    it.each([
      "2 weeks ago",
      "a month ago",
      "ago",
      "I may need parking",
    ])("guards ambiguous English words in %j", (input) => {
      expect(parseMoveInDateText(input).month).toBeNull();
      expect(inferMoveInWindow(input, { now: FIXED_DEC_2026 }).month).toBeNull();
    });
  });

  describe("FIX 3: renter move-in correction precedence (April -> June)", () => {
    const existingApril = {
      move_in_date: "April 2027",
      move_in_month: 4,
      move_in_year: 2027,
      move_in_flexible: false,
      field_provenance: {
        move_in_month: {
          source_span: "April 2027",
          confidence: 1,
          method: "literal" as const,
        },
        move_in_year: {
          source_span: "April 2027",
          confidence: 1,
          method: "literal" as const,
        },
        move_in_flexible: {
          source_span: "April 2027",
          confidence: 1,
          method: "literal" as const,
        },
      },
    };

    it("clears stale text and its citation on a year-only correction", () => {
      const merged = normalizeAndMergeCriteria({ move_in_year: 2028 }, {
        ...existingApril,
        field_provenance: { move_in_date: existingApril.field_provenance.move_in_year },
      });
      expect(merged?.move_in_year).toBe(2028);
      expect(merged?.move_in_date).toBeNull();
      expect(merged?.field_provenance?.move_in_date).toBeUndefined();
    });

    it("overrides existing April with current June when provenance is literal", () => {
      const merged = normalizeAndMergeCriteria(
        {
          move_in_date: "June 2027",
          move_in_month: 6,
          move_in_year: 2027,
          move_in_flexible: true,
          field_provenance: {
            move_in_month: {
              source_span: "June 2027",
              confidence: 1,
              method: "literal",
            },
            move_in_year: {
              source_span: "June 2027",
              confidence: 1,
              method: "literal",
            },
            move_in_flexible: {
              source_span: "around",
              confidence: 1,
              method: "literal",
            },
          },
        },
        existingApril
      );
      expect(merged?.move_in_month).toBe(6);
      expect(merged?.move_in_year).toBe(2027);
      expect(merged?.move_in_flexible).toBe(true);
    });

    it("overrides existing April with current June when provenance is inferred", () => {
      const merged = normalizeAndMergeCriteria(
        {
          move_in_month: 6,
          move_in_year: 2027,
          move_in_flexible: true,
          field_provenance: {
            move_in_month: {
              source_span: "in two months",
              confidence: 0.7,
              method: "inferred",
            },
            move_in_year: {
              source_span: "in two months",
              confidence: 0.7,
              method: "inferred",
            },
            move_in_flexible: {
              source_span: "in two months",
              confidence: 0.7,
              method: "inferred",
            },
          },
        },
        existingApril
      );
      expect(merged?.move_in_month).toBe(6);
      expect(merged?.move_in_year).toBe(2027);
      expect(merged?.move_in_flexible).toBe(true);
    });

    it("preserves existing April when current values carry default provenance", () => {
      const merged = normalizeAndMergeCriteria(
        {
          move_in_month: 6,
          move_in_year: 2028,
          move_in_flexible: true,
          field_provenance: {
            move_in_month: {
              source_span: null,
              confidence: 0,
              method: "default",
            },
            move_in_year: {
              source_span: null,
              confidence: 0,
              method: "default",
            },
            move_in_flexible: {
              source_span: null,
              confidence: 0,
              method: "default",
            },
          },
        },
        existingApril
      );
      expect(merged?.move_in_month).toBe(4);
      expect(merged?.move_in_year).toBe(2027);
      expect(merged?.move_in_flexible).toBe(false);
    });

    it("falls back to existing April when current message omits move-in fields", () => {
      const merged = normalizeAndMergeCriteria(
        { budget_max: 1600 },
        existingApril
      );
      expect(merged?.move_in_month).toBe(4);
      expect(merged?.move_in_year).toBe(2027);
      expect(merged?.move_in_flexible).toBe(false);
    });

    it("parses and overrides when current message sets move_in_date without move_in_month", () => {
      const merged = normalizeAndMergeCriteria(
        { move_in_date: "June 2027", move_in_month: null },
        existingApril
      );
      expect(merged?.move_in_month).toBe(6);
      expect(merged?.move_in_year).toBe(2027);
    });

    it("resolves fixture 18 April -> June correction in deterministic fallback and OpenAI modes", async () => {
      const utterance =
        "Studio in Dallas up to $1,450, moving April 2027 — sorry, just checked my lease and it ends June 2027 instead. I have a cat.";

      const fallbackRes = await extractRenterPreferences(
        utterance,
        undefined,
        undefined,
        { now: FIXED_DEC_2026 }
      );
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.move_in_date).toBe("June 2027");
      expect(fallbackRes.preferences.move_in_month).toBe(6);
      expect(fallbackRes.preferences.move_in_year).toBe(2027);

      // Even if OpenAI returns stale April 2027, deterministic guard uses latest June 2027
      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 0,
        budget_max: 1450,
        move_in_date: "April 2027",
        move_in_month: 4,
        move_in_year: 2027,
        pets_required: "cat",
      });
      const openAiRes = await extractRenterPreferences(
        utterance,
        undefined,
        undefined,
        { now: FIXED_DEC_2026 }
      );
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.move_in_date).toBe("June 2027");
      expect(openAiRes.preferences.field_provenance?.move_in_date.source_span).toBe("June 2027");
      expect(openAiRes.preferences.move_in_month).toBe(6);
      expect(openAiRes.preferences.move_in_year).toBe(2027);
    });

    it("resolves multi-turn April -> June correction in deterministic fallback and OpenAI modes", async () => {
      const fallbackRes = await extractRenterPreferences(
        "Actually June 2027 instead",
        existingApril,
        undefined,
        { now: FIXED_DEC_2026 }
      );
      expect(fallbackRes.preferences.move_in_month).toBe(6);
      expect(fallbackRes.preferences.move_in_year).toBe(2027);

      stubOpenAiResponse({
        move_in_date: "June 2027",
        move_in_month: 6,
        move_in_year: 2027,
        move_in_flexible: false,
        field_provenance: {
          move_in_month: {
            source_span: "June 2027",
            confidence: 1,
            method: "literal",
          },
          move_in_year: {
            source_span: "June 2027",
            confidence: 1,
            method: "literal",
          },
        },
      });
      const openAiRes = await extractRenterPreferences(
        "Actually June 2027 instead",
        existingApril,
        undefined,
        { now: FIXED_DEC_2026 }
      );
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.move_in_month).toBe(6);
      expect(openAiRes.preferences.move_in_year).toBe(2027);
    });
  });

  describe("income and rent", () => {
    it.each([
      "I make $4,000 a month before taxes. What would I qualify for if I'm looking for a 1BR in Arlington?",
      "I earn about 4k per month.",
      "I make between $3,500 and $4,000 depending on shifts.",
      "My monthly income is $4,000.",
      "My income: 4000 a month.",
      "My salary is around $4,000 a month.",
      "I take home $4,000.",
      "My take-home pay is $4,000.",
      "I have a $4,000 monthly salary.",
    ])("ignores income even if the model calls it rent: %s", async (message) => {
      vi.stubEnv("OPENAI_API_KEY", "");
      const fallback = await extractRenterPreferences(message);
      stubOpenAiResponse({
        budget_max: 4000,
        budget_soft: 4200,
        field_provenance: {
          budget_max: { source_span: "$4,000", method: "literal", confidence: 1 },
        },
      });
      const model = await extractRenterPreferences(message);
      expect(model.provider).toBe("openai");
      for (const { preferences } of [fallback, model]) {
        expect(preferences.budget_max).toBeNull();
        expect(preferences.budget_min).toBeNull();
        expect(preferences.budget_soft).toBeNull();
        expect(preferences.field_provenance?.budget_max).toBeUndefined();
      }
    });

    it("keeps separately quoted rent expressed in words by the renter", async () => {
      const rent = "rent cap is two grand";
      stubOpenAiResponse({
        budget_max: 2000,
        field_provenance: {
          budget_max: { source_span: rent, method: "literal", confidence: 1 },
        },
      });
      const { preferences, provider } = await extractRenterPreferences(
        `I make $4,000 and my ${rent}.`
      );
      expect(provider).toBe("openai");
      expect(preferences.budget_max).toBe(2000);
      expect(preferences.field_provenance?.budget_max.source_span).toBe(rent);
    });

    it.each([
      ["I make $4,000 a month.", 1500, computeSoftBudget(1500)],
      ["I earn $4,000 and can spend $1,700 on rent.", 1700, null],
      ["Around $1,600 for rent. My income is $4,000.", 1600, computeSoftBudget(1600)],
    ] as const)("keeps the independent rent budget: %s", async (message, max, soft) => {
      const existing = { budget_max: 1500, budget_soft: computeSoftBudget(1500) };
      vi.stubEnv("OPENAI_API_KEY", "");
      const fallback = await extractRenterPreferences(message, existing);
      stubOpenAiResponse({ budget_max: 4000, budget_min: 4000 });
      const model = await extractRenterPreferences(message, existing);
      expect(model.provider).toBe("openai");
      for (const { preferences } of [fallback, model]) {
        expect(preferences.budget_max).toBe(max);
        expect(preferences.budget_min).toBeNull();
        expect(preferences.budget_soft).toBe(soft);
      }
    });
  });

  describe("city exclusions", () => {
    it.each([
      ["Plano, not Dallas", "Dallas"],
      ["Anywhere but Dallas. Plano works.", "Dallas"],
      ["Dallas is out. Let's try Plano.", "Dallas"],
      ["I had Dallas and Plano on my list, but I've ruled out Dallas. Please only show me places in Plano.", "Dallas"],
      ["Not in Fort Worth, just Plano.", "Fort Worth"],
      ["I've ruled out Denton. Let's stick to Plano.", "Denton"],
    ])("removes rejected cities from saved and model preferences: %s", async (message, city) => {
      const existing = { preferred_cities: [city.toLowerCase()] };
      vi.stubEnv("OPENAI_API_KEY", "");
      const fallback = await extractRenterPreferences(message, existing);
      stubOpenAiResponse({
        preferred_cities: [city, "Plano"],
        field_provenance: {
          preferred_cities: { source_span: city, method: "literal", confidence: 1 },
        },
      });
      const model = await extractRenterPreferences(message, existing);
      expect(model.provider).toBe("openai");
      for (const { preferences } of [fallback, model]) {
        expect(preferences.preferred_cities).toEqual(["Plano"]);
        expect(preferences.field_provenance?.preferred_cities.source_span).toBe("Plano");
      }
    });

    it("clears the last rejected city without treating unrelated negation as rejection", async () => {
      vi.stubEnv("OPENAI_API_KEY", "");
      const { preferences } = await extractRenterPreferences("Dallas is out.");
      expect(preferences.preferred_cities).toEqual([]);
      expect(preferences.field_provenance?.preferred_cities).toBeUndefined();
      const kept = await extractRenterPreferences("I haven't ruled out Dallas. Don't exclude Plano either.");
      expect(kept.preferences.preferred_cities).toEqual(["Dallas", "Plano"]);
    });
  });

  describe("FIX 4: shorthand budgets", () => {
    it.each([
      ["1br in Dallas around 1.5k", 1500, computeSoftBudget(1500)],
      ["1br in Irving roughly 18 hundred a month", 1800, computeSoftBudget(1800)],
      ["1br in Dallas about 15 hundo", 1500, computeSoftBudget(1500)],
      ["2br in Plano ideally 2 thousand", 2000, computeSoftBudget(2000)],
      ["1br in Dallas somewhere near 1.6k", 1600, computeSoftBudget(1600)],
    ])(
      "expands soft shorthand budget %j in deterministic fallback and OpenAI modes",
      async (utterance, expectedMax, expectedSoft) => {
        const fallbackRes = await extractRenterPreferences(utterance);
        expect(fallbackRes.preferences.budget_max).toBe(expectedMax);
        expect(fallbackRes.preferences.budget_soft).toBe(expectedSoft);

        stubOpenAiResponse({
          preferred_cities: ["Dallas"],
          budget_max: expectedMax,
          budget_soft: null,
        });
        const openAiRes = await extractRenterPreferences(utterance);
        expect(openAiRes.provider).toBe("openai");
        expect(openAiRes.preferences.budget_max).toBe(expectedMax);
        expect(openAiRes.preferences.budget_soft).toBe(expectedSoft);
      }
    );

    it.each([
      ["1br in Dallas, 15 hundo max", null, 1500],
      ["2br in Frisco, 2.2k/mo ceiling", null, 2200],
      ["2br in Frisco, up to 2.1k max", null, 2100],
      ["1br in Dallas under 1.5k", null, 1500],
      ["1br in Dallas ideally under 1.5k", null, 1500],
      ["Studio in Fort Worth, 1.3k to 1.6k per month", 1300, 1600],
      ["1br in Dallas 1.5k", null, 1500],
    ])(
      "keeps firm or bare shorthand budget %j unexpanded",
      async (utterance, expectedMin, expectedMax) => {
        const fallbackRes = await extractRenterPreferences(utterance);
        expect(fallbackRes.preferences.budget_min).toBe(expectedMin);
        expect(fallbackRes.preferences.budget_max).toBe(expectedMax);
        expect(fallbackRes.preferences.budget_soft).toBeNull();
      }
    );
  });

  describe("FIX 5: pet allergy guard", () => {
    it.each([
      ["allergic to cats", "none"],
      ["allergy to dogs", "none"],
      ["can't be around cats", "none"],
      ["cannot be around pets", "none"],
      ["allergic to cats - no cats", "none"],
      ["Allergic to cats, but bringing my 45 lb golden retriever", "dog"],
    ] as const)("classifies %j as %j", (text, expected) => {
      expect(classifyPetsRequired(text)).toBe(expected);
    });

    it("handles fixture 38 (allergic to cats, no pets) in fallback and OpenAI modes", async () => {
      const utterance =
        "2br in Plano, $1,900 max, moving August 2027. I'm severely allergic to cats and don't own any animals.";

      const fallbackRes = await extractRenterPreferences(utterance);
      expect(fallbackRes.preferences.pets_required).toBe("none");
      expect(fallbackRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );

      stubOpenAiResponse({
        preferred_cities: ["Plano"],
        bedroom_count: 2,
        budget_max: 1900,
        move_in_date: "August 2027",
        move_in_month: 8,
        move_in_year: 2027,
        pet_requirements: "No pets",
        pets_required: "cat",
      });
      const openAiRes = await extractRenterPreferences(utterance);
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.pets_required).toBe("none");
      expect(openAiRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );
    });

    it("handles fixture 39 (allergic to cats, owns a dog) in fallback and OpenAI modes", async () => {
      const utterance =
        "1br in Frisco around $1,700 for July 2027. Allergic to cats, but bringing my 45 lb golden retriever.";

      const fallbackRes = await extractRenterPreferences(utterance);
      expect(fallbackRes.preferences.pets_required).toBe("dog");
      expect(fallbackRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );

      stubOpenAiResponse({
        preferred_cities: ["Frisco"],
        bedroom_count: 1,
        budget_max: 1700,
        move_in_date: "July 2027",
        move_in_month: 7,
        move_in_year: 2027,
        pet_requirements: "45 lb golden retriever",
        pets_required: "dog",
      });
      const openAiRes = await extractRenterPreferences(utterance);
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.pets_required).toBe("dog");
      expect(openAiRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );
    });
  });

  describe("budget_min guard", () => {
    it("clears hallucinated budget_min of 0 or duplicated budget_max on single-amount utterances while preserving ranges", async () => {
      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_min: 0,
        budget_max: 1500,
        budget_soft: null,
        move_in_date: "June 2027",
        move_in_month: 6,
        move_in_year: 2027,
        pets_required: "none",
      });
      const zeroMinRes = await extractRenterPreferences(
        "1br in Dallas, 15 hundo max, moving June 2027, no pets"
      );
      expect(zeroMinRes.provider).toBe("openai");
      expect(zeroMinRes.preferences.budget_min).toBeNull();
      expect(zeroMinRes.preferences.budget_max).toBe(1500);

      stubOpenAiResponse({
        preferred_cities: ["McKinney"],
        bedroom_count: 2,
        budget_min: 1750,
        budget_max: 1750,
        budget_soft: null,
        move_in_date: "06/01/2027",
        move_in_month: 6,
        move_in_year: 2027,
        pets_required: "dog",
      });
      const duplicatedMinRes = await extractRenterPreferences(
        "2br in McKinney, $1,750/mo, moving 06/01/2027, 1 dog"
      );
      expect(duplicatedMinRes.provider).toBe("openai");
      expect(duplicatedMinRes.preferences.budget_min).toBeNull();
      expect(duplicatedMinRes.preferences.budget_max).toBe(1750);

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_min: 1400,
        budget_max: 1750,
        budget_soft: null,
        move_in_date: "May 2027",
        move_in_month: 5,
        move_in_year: 2027,
        pets_required: "none",
      });
      const rangeRes = await extractRenterPreferences(
        "Looking for a 1br in Dallas between $1,400 and $1,750, moving May 2027, no pets"
      );
      expect(rangeRes.provider).toBe("openai");
      expect(rangeRes.preferences.budget_min).toBe(1400);
      expect(rangeRes.preferences.budget_max).toBe(1750);
    });
  });

  describe("FIX A: strengthened pet allergy and grounding guard", () => {
    it.each(["dog", "cat", "other", "unknown"] as const)(
      "forces pets_required to 'none' on fixture 38 even when OpenAI returns %j",
      async (modelPet) => {
        const utterance =
          "2br in Plano, $1,900 max, moving August 2027. I'm severely allergic to cats and don't own any animals.";

        stubOpenAiResponse({
          preferred_cities: ["Plano"],
          bedroom_count: 2,
          budget_max: 1900,
          move_in_date: "August 2027",
          move_in_month: 8,
          move_in_year: 2027,
          pet_requirements: "allergic to cats",
          pets_required: modelPet,
        });

        const res = await extractRenterPreferences(utterance);
        expect(res.provider).toBe("openai");
        expect(res.preferences.pets_required).toBe("none");
        expect(res.preferences.pet_requirements).toContain(
          "allergic to cats - no cats"
        );
      }
    );

    it("keeps 'dog' on fixture 39 and falls back to 'dog' if OpenAI hallucinates 'cat'", async () => {
      const utterance =
        "1br in Frisco around $1,700 for July 2027. Allergic to cats, but bringing my 45 lb golden retriever.";

      stubOpenAiResponse({
        preferred_cities: ["Frisco"],
        bedroom_count: 1,
        budget_max: 1700,
        move_in_date: "July 2027",
        move_in_month: 7,
        move_in_year: 2027,
        pet_requirements: "45 lb golden retriever",
        pets_required: "dog",
      });
      const validRes = await extractRenterPreferences(utterance);
      expect(validRes.provider).toBe("openai");
      expect(validRes.preferences.pets_required).toBe("dog");
      expect(validRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );

      stubOpenAiResponse({
        preferred_cities: ["Frisco"],
        bedroom_count: 1,
        budget_max: 1700,
        move_in_date: "July 2027",
        move_in_month: 7,
        move_in_year: 2027,
        pet_requirements: "45 lb golden retriever",
        pets_required: "cat",
      });
      const hallucinatedCatRes = await extractRenterPreferences(utterance);
      expect(hallucinatedCatRes.provider).toBe("openai");
      expect(hallucinatedCatRes.preferences.pets_required).toBe("dog");
      expect(hallucinatedCatRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );
    });

    it("rejects ungrounded pet types when no pet is mentioned and respects explicit no-pets statements", async () => {
      stubOpenAiResponse({
        preferred_cities: ["Fort Worth"],
        bedroom_count: 1,
        budget_max: 1550,
        move_in_date: "March 2027",
        move_in_month: 3,
        move_in_year: 2027,
        pets_required: "dog",
      });
      const unmentionedRes = await extractRenterPreferences(
        "1br in Fort Worth under $1,550, moving in March 2027, work in Downtown Fort Worth within 20 minutes"
      );
      expect(unmentionedRes.provider).toBe("openai");
      expect(unmentionedRes.preferences.pets_required).toBe("unknown");

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_max: 1500,
        move_in_date: "June 2027",
        move_in_month: 6,
        move_in_year: 2027,
        pets_required: "dog",
      });
      const noAnimalsRes = await extractRenterPreferences(
        "1br in Dallas under $1,500, moving June 2027, don't own any animals"
      );
      expect(noAnimalsRes.provider).toBe("openai");
      expect(noAnimalsRes.preferences.pets_required).toBe("none");
    });

    it("preserves a previously confirmed pet across multi-turn follow-ups", async () => {
      stubOpenAiResponse({
        budget_max: 1700,
        pets_required: "dog",
      });
      const followUpRes = await extractRenterPreferences(
        "Wait, let's bring the rent down to around $1,700 instead.",
        {
          preferred_cities: ["Plano"],
          bedroom_count: 2,
          budget_max: 2200,
          move_in_month: 8,
          move_in_year: 2027,
          pets_required: "dog",
        }
      );
      expect(followUpRes.provider).toBe("openai");
      expect(followUpRes.preferences.pets_required).toBe("dog");
    });
  });

  describe("FIX B: amenity deduplication", () => {
    it("deduplicates amenities across casing, whitespace, hyphens, and slashes keeping first-seen casing", () => {
      expect(
        deduplicateAmenities(
          ["In-Unit Washer/Dryer"],
          ["in unit washer dryer"]
        )
      ).toEqual(["In-Unit Washer/Dryer"]);
      expect(
        deduplicateAmenities(
          ["In-Unit Washer/Dryer"],
          ["in-unit washer dryer"]
        )
      ).toEqual(["In-Unit Washer/Dryer"]);
      expect(
        deduplicateAmenities(
          ["In-Unit Washer/Dryer", "Pool"],
          ["in unit washer/dryer", "pool"]
        )
      ).toEqual(["In-Unit Washer/Dryer", "Pool"]);
    });

    it("deduplicates fixture 04 amenities through normalizeAndMergeCriteria and extractRenterPreferences", async () => {
      const merged = normalizeAndMergeCriteria(
        { amenities: ["in unit washer dryer"] },
        { amenities: ["In-Unit Washer/Dryer"] }
      );
      expect(merged?.amenities).toEqual(["In-Unit Washer/Dryer"]);

      stubOpenAiResponse({
        preferred_cities: ["Fort Worth"],
        bedroom_count: 3,
        bathroom_count: 2,
        budget_max: 2400,
        move_in_date: "September 2027",
        move_in_month: 9,
        move_in_year: 2027,
        pets_required: "none",
        amenities: ["in unit washer dryer"],
      });
      const res = await extractRenterPreferences(
        "3 bedrom 2 bth in Fort Wroth up to $2,400, Septmber 2027, no pets, in unit wsher dryer"
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.amenities).toEqual(["In-Unit Washer/Dryer"]);
    });
  });

  describe("FIX C: neighborhood deduplication", () => {
    it("keeps the shorter canonical neighborhood when one entry is a superset of another", () => {
      expect(deduplicateNeighborhoods(["Uptown"], ["Uptown Dallas"])).toEqual([
        "Uptown",
      ]);
      expect(deduplicateNeighborhoods(["Uptown Dallas"], ["Uptown"])).toEqual([
        "Uptown",
      ]);
      expect(
        deduplicateNeighborhoods(["Legacy West"], ["Legacy West Plano"])
      ).toEqual(["Legacy West"]);
      expect(deduplicateNeighborhoods(["Uptown"], ["Deep Ellum"])).toEqual([
        "Uptown",
        "Deep Ellum",
      ]);
    });

    it("deduplicates fixture 24 neighborhoods through normalizeAndMergeCriteria and extractRenterPreferences", async () => {
      const merged = normalizeAndMergeCriteria(
        { preferred_neighborhoods: ["Uptown Dallas"] },
        { preferred_neighborhoods: ["Uptown"] }
      );
      expect(merged?.preferred_neighborhoods).toEqual(["Uptown"]);

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        preferred_neighborhoods: ["Uptown Dallas"],
        bedroom_count: 2,
        move_in_date: "June 2027",
        move_in_month: 6,
        move_in_year: 2027,
        pets_required: "dog",
        amenities: ["Pool"],
      });
      const res = await extractRenterPreferences(
        "Need a 2br in Uptown Dallas moving June 2027, I have a small dog and want a pool"
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.preferred_neighborhoods).toEqual(["Uptown"]);
    });

    it("anchors word boundaries and preserves non-city-qualified and generic city-qualified neighborhoods", () => {
      expect(deduplicateNeighborhoods(["Oak Lawn"], ["Oak"])).toEqual([
        "Oak Lawn",
        "Oak",
      ]);
      expect(
        deduplicateNeighborhoods(["Downtown Fort Worth"], ["Downtown"])
      ).toEqual(["Downtown Fort Worth", "Downtown"]);
    });
  });

  describe("tightened pet grounding, policy exclusions, and removal guards", () => {
    it("treats '1br with a pool, pet-friendly building, allergic to cats' as pets_required 'none'", async () => {
      const utterance =
        "1br with a pool, pet-friendly building, allergic to cats";

      const fallbackRes = await extractRenterPreferences(utterance);
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.pets_required).toBe("none");
      expect(fallbackRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );

      for (const modelPet of ["other", "cat", "dog"] as const) {
        stubOpenAiResponse({
          bedroom_count: 1,
          amenities: ["Pool"],
          pet_requirements: "pet-friendly building, allergic to cats",
          pets_required: modelPet,
        });
        const openAiRes = await extractRenterPreferences(utterance);
        expect(openAiRes.provider).toBe("openai");
        expect(openAiRes.preferences.pets_required).toBe("none");
        expect(openAiRes.preferences.pet_requirements).toContain(
          "allergic to cats - no cats"
        );
      }
    });

    it("excludes 'pets allowed' and 'pet policy' from grounding pets_required 'other'", async () => {
      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 2,
        pets_required: "other",
      });
      const res = await extractRenterPreferences(
        "2br in Dallas, pets allowed, pet policy"
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.pets_required).toBe("unknown");
      expect(classifyPetsRequired("pet-friendly, pets allowed, pet policy")).toBe(
        "unknown"
      );
    });

    it("does not treat bare 'none' in 'none of the places have laundry' as pets_required 'none'", async () => {
      stubOpenAiResponse({
        pets_required: "dog",
      });
      const res = await extractRenterPreferences(
        "none of the places have laundry"
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.pets_required).not.toBe("none");
      expect(res.preferences.pets_required).toBe("unknown");
    });

    it("keeps confirmed existing pets_required 'dog' on allergy-only turns even if model returns 'cat'", async () => {
      const existing = { pets_required: "dog" as const };

      const fallbackRes = await extractRenterPreferences(
        "allergic to cats",
        existing
      );
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.pets_required).toBe("dog");
      expect(fallbackRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );

      stubOpenAiResponse({
        pets_required: "cat",
        pet_requirements: "allergic to cats",
      });
      const openAiRes = await extractRenterPreferences(
        "allergic to cats",
        existing
      );
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.pets_required).toBe("dog");
      expect(openAiRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );
    });

    it.each(["we rehomed the dog", "no longer have a dog"])(
      "clears confirmed existing pets_required 'dog' to 'none' on %j",
      async (utterance) => {
        const existing = {
          pets_required: "dog" as const,
          pet_requirements: "1 dog",
        };

        const fallbackRes = await extractRenterPreferences(utterance, existing);
        expect(fallbackRes.provider).toBe("deterministic-fallback");
        expect(fallbackRes.preferences.pets_required).toBe("none");

        stubOpenAiResponse({
          pets_required: "dog",
          pet_requirements: "1 dog",
        });
        const openAiRes = await extractRenterPreferences(utterance, existing);
        expect(openAiRes.provider).toBe("openai");
        expect(openAiRes.preferences.pets_required).toBe("none");
      }
    );

    it("resolves 'we rehomed the dog but we have a cat' to 'cat' even if model returns 'dog'", async () => {
      const utterance = "we rehomed the dog but we have a cat";

      const fallbackRes = await extractRenterPreferences(utterance);
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.pets_required).toBe("cat");

      stubOpenAiResponse({
        pets_required: "dog",
        pet_requirements: "dog",
      });
      const openAiRes = await extractRenterPreferences(utterance);
      expect(openAiRes.provider).toBe("openai");
      expect(openAiRes.preferences.pets_required).toBe("cat");

      stubOpenAiResponse({
        pets_required: "dog",
        pet_requirements: "1 dog",
      });
      const openAiWithExisting = await extractRenterPreferences(utterance, {
        pets_required: "dog",
        pet_requirements: "1 dog",
      });
      expect(openAiWithExisting.provider).toBe("openai");
      expect(openAiWithExisting.preferences.pets_required).toBe("cat");
    });

    it("excludes 'dog-friendly' and 'cat-friendly' from ownership and grounding", async () => {
      expect(classifyPetsRequired("dog-friendly, cat-friendly")).toBe("unknown");

      const fallbackRes = await extractRenterPreferences(
        "2br in Dallas, dog-friendly, cat-friendly"
      );
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.pets_required).toBe("unknown");

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 2,
        pets_required: "dog",
      });
      const dogFriendlyRes = await extractRenterPreferences(
        "2br in Dallas, dog-friendly building"
      );
      expect(dogFriendlyRes.provider).toBe("openai");
      expect(dogFriendlyRes.preferences.pets_required).toBe("unknown");

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 2,
        pets_required: "cat",
      });
      const catFriendlyRes = await extractRenterPreferences(
        "2br in Dallas, cat-friendly community"
      );
      expect(catFriendlyRes.provider).toBe("openai");
      expect(catFriendlyRes.preferences.pets_required).toBe("unknown");
    });

    it("excludes 'dog park', 'dog run', and 'cat cafe' from ownership and grounding", async () => {
      expect(classifyPetsRequired("dog park, dog run, cat cafe")).toBe(
        "unknown"
      );

      const allergyUtterance = "1br with a dog park, allergic to cats";
      const fallbackRes = await extractRenterPreferences(allergyUtterance);
      expect(fallbackRes.provider).toBe("deterministic-fallback");
      expect(fallbackRes.preferences.pets_required).toBe("none");
      expect(fallbackRes.preferences.pet_requirements).toContain(
        "allergic to cats - no cats"
      );
      expect(fallbackRes.preferences.amenities).toContain("Dog Park");

      for (const modelPet of ["dog", "cat"] as const) {
        stubOpenAiResponse({
          bedroom_count: 1,
          amenities: ["Dog Park"],
          pet_requirements: "allergic to cats",
          pets_required: modelPet,
        });
        const openAiRes = await extractRenterPreferences(allergyUtterance);
        expect(openAiRes.provider).toBe("openai");
        expect(openAiRes.preferences.pets_required).toBe("none");
        expect(openAiRes.preferences.pet_requirements).toContain(
          "allergic to cats - no cats"
        );
      }

      stubOpenAiResponse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        pets_required: "dog",
      });
      const dogRunRes = await extractRenterPreferences(
        "1br with a dog run in Dallas"
      );
      expect(dogRunRes.provider).toBe("openai");
      expect(dogRunRes.preferences.pets_required).toBe("unknown");

      for (const utterance of [
        "1br near a cat cafe in Dallas",
        "1br near a cat café in Dallas",
      ]) {
        stubOpenAiResponse({
          preferred_cities: ["Dallas"],
          bedroom_count: 1,
          pets_required: "cat",
        });
        const catCafeRes = await extractRenterPreferences(utterance);
        expect(catCafeRes.provider).toBe("openai");
        expect(catCafeRes.preferences.pets_required).toBe("unknown");
      }
    });
  });
});
