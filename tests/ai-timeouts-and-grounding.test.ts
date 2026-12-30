import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAgentAccount } from "@/lib/auth/service";
import { resetPgDatabaseForTests } from "@/lib/db";
import {
  OPENAI_MAX_RETRIES,
  OPENAI_MAX_TOKENS,
  OPENAI_TIMEOUT_MS,
  draftClientFollowUp,
  explainPropertyMatch,
  extractRenterPreferences,
  generateComparisonReport,
  generateConciergeReply,
  generateFollowUpQuestions,
  getOpenAiClient,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import { createComparisonReportRecord } from "@/lib/services/comparisons";
import {
  FOLLOW_UP_DRAFT_MAX_LENGTH,
  extractedPreferencesSchema,
} from "@/lib/validations/schemas";
import type { ApartmentMatchResult, PropertyWithIntelligence } from "@/types/domain";
import { seedSharedProperty } from "./helpers/system-fixtures";

function mockChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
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

function stubClientFetch(
  apiKey: string,
  impl: (url: unknown, init?: RequestInit) => Promise<Response>
) {
  process.env.OPENAI_API_KEY = apiKey;
  resetOpenAiClientForTests();
  const client = getOpenAiClient();
  if (!client) throw new Error("Expected OpenAI client to be created");
  const spy = vi.fn(impl);
  vi.spyOn(client as unknown as { fetch: typeof fetch }, "fetch").mockImplementation(
    spy as unknown as typeof fetch
  );
  return spy;
}

function makeMatch(property: PropertyWithIntelligence): ApartmentMatchResult {
  return {
    property_id: property.id,
    property,
    matching_floor_plans: [],
    rank: 1,
    reason_chips: [
      {
        label: `${property.city} location`,
        source_field: "properties.city",
        kind: "record",
      },
    ],
    match_score: 88,
    match_explanation: "Matches target area and layout based on recorded facts.",
    rationale: {
      criterion_results: [
        {
          field: "city",
          required: "Dallas",
          actual: property.city,
          pass: true,
          source_field: "properties.city",
        },
      ],
      differentiators: [
        {
          text: `${property.neighborhood || property.city} location`,
          source_field: "properties.neighborhood",
        },
      ],
      caveats: [],
    },
    mismatch_reasons: [],
    hard_requirement_passed: true,
    score_breakdown: {
      budget: 20,
      geography: 18,
      bedrooms: 20,
      bathrooms: 10,
      amenities: 8,
      parking: 4,
      pets: 4,
      moveIn: 4,
    },
    verification_status: property.effective_verification_status,
    match_tier:
      property.effective_verification_status === "VERIFIED"
        ? "verified"
        : property.effective_verification_status === "NEEDS_CONFIRMATION"
          ? "unconfirmed"
          : null,
  };
}

describe("M4 OpenAI timeouts and output validation", () => {
  const originalOpenAiKey = process.env.OPENAI_API_KEY;
  let authUserId = "";
  let profileId = "";
  let prop1!: PropertyWithIntelligence;
  let prop2!: PropertyWithIntelligence;

  const baseClient = {
    full_name: "Jordan Taylor",
    move_in_date: "2027-03-01",
    budget_max: 1800,
  };

  const baseTopMatches = [
    {
      property_name: "Uptown Test Court",
      city: "Dallas",
      verification_status: "VERIFIED",
      verification_date: "2026-12-28T12:00:00Z",
    },
  ];

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await resetPgDatabaseForTests();

    const agent = await registerAgentAccount(
      {
        fullName: "M4 Test Agent",
        email: "m4-ai@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    authUserId = agent.authUserId;
    profileId = agent.profile.id;

    prop1 = await seedSharedProperty(authUserId, {
      property_name: "Uptown Test Court",
      address: "101 Test Ave",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      neighborhood: "Uptown",
      amenities: ["Pool", "Gym"],
    });
    prop2 = await seedSharedProperty(authUserId, {
      property_name: "Deep Ellum Test Flats",
      address: "202 Test Blvd",
      city: "Dallas",
      state: "TX",
      postal_code: "75226",
      neighborhood: "Deep Ellum",
      amenities: ["Covered Parking", "Dog Park"],
    });
  });

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    resetOpenAiClientForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetOpenAiClientForTests();
    if (originalOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalOpenAiKey;
    }
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  describe("Shared OpenAI client configuration", () => {
    it("returns null when OPENAI_API_KEY is unset and clears cached client", () => {
      process.env.OPENAI_API_KEY = "sk-test-key-one";
      expect(getOpenAiClient()).not.toBeNull();

      delete process.env.OPENAI_API_KEY;
      expect(getOpenAiClient()).toBeNull();
    });

    it("reuses one client instance per API key with 10s timeout and zero retries", () => {
      process.env.OPENAI_API_KEY = "sk-test-shared-key";
      const first = getOpenAiClient();
      const second = getOpenAiClient();
      expect(first).not.toBeNull();
      expect(first).toBe(second);
      expect((first as unknown as { timeout: number }).timeout).toBe(
        OPENAI_TIMEOUT_MS
      );
      expect(OPENAI_TIMEOUT_MS).toBe(10_000);
      expect((first as unknown as { maxRetries: number }).maxRetries).toBe(
        OPENAI_MAX_RETRIES
      );
      expect(OPENAI_MAX_RETRIES).toBe(0);

      process.env.OPENAI_API_KEY = "sk-test-different-key";
      const third = getOpenAiClient();
      expect(third).not.toBeNull();
      expect(third).not.toBe(first);
    });
  });

  describe("Explicit max_tokens on every OpenAI call", () => {
    it("sends the configured max_tokens value on all 6 completion call sites", async () => {
      const captured: Array<{ max_tokens?: number }> = [];
      let queue: string[] = [];

      stubClientFetch("sk-test-max-tokens", async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          max_tokens?: number;
        };
        captured.push(body);
        const next = queue.shift() ?? "{}";
        return mockChatCompletionResponse(next);
      });

      const criteria = extractedPreferencesSchema.parse({
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
      });
      const match = makeMatch(prop1);

      queue = [
        JSON.stringify({ preferred_cities: ["Dallas"], bedroom_count: 1 }),
        JSON.stringify({
          questions: ["What monthly budget works best for you?"],
          missing_critical_fields: ["budget_max"],
        }),
        JSON.stringify({
          explanation:
            "Uptown Test Court is in Dallas and requires current leasing office confirmation.",
        }),
        JSON.stringify({
          summary_note: "Grounded summary of one Dallas community.",
          items: [
            {
              property_id: prop1.id,
              pros: ["Uptown location"],
              cons: ["Confirm current rates"],
              estimated_monthly_note: "Request live quote.",
              verified_move_in_fees_note: "Confirm fees.",
            },
          ],
        }),
        "Hi Jordan! I pulled Uptown Test Court for your search. Rates require leasing confirmation.",
        "Hi Jordan, I put together Uptown Test Court for your review. Rates require leasing office confirmation.",
        "Here is Uptown Test Court in Dallas; listed rates are snapshots subject to leasing confirmation.",
      ];

      await extractRenterPreferences("1 bed in Dallas");
      await generateFollowUpQuestions(criteria);
      await explainPropertyMatch(criteria, match);
      await generateComparisonReport(criteria, [prop1]);
      await draftClientFollowUp(baseClient, baseTopMatches, "sms");
      await draftClientFollowUp(baseClient, baseTopMatches, "email");
      await generateConciergeReply({
        agent: { full_name: "M4 Test Agent", market_focus: "Dallas-Fort Worth" },
        message: "Show me Uptown",
        history: [],
        criteria,
        matches: [match],
        followUpQuestions: [],
      });

      expect(captured.map((c) => c.max_tokens)).toEqual([
        OPENAI_MAX_TOKENS.extractPreferences,
        OPENAI_MAX_TOKENS.followUpQuestions,
        OPENAI_MAX_TOKENS.matchExplanation,
        OPENAI_MAX_TOKENS.comparisonReport,
        OPENAI_MAX_TOKENS.followUpDraftSms,
        OPENAI_MAX_TOKENS.followUpDraftEmail,
        OPENAI_MAX_TOKENS.conciergeReply,
      ]);
      expect(OPENAI_MAX_TOKENS).toEqual({
        extractPreferences: 500,
        followUpQuestions: 250,
        matchExplanation: 300,
        comparisonReport: 2000,
        followUpDraftSms: 200,
        followUpDraftEmail: 450,
        conciergeReply: 300,
      });
    });
  });

  describe("Timeout fallback behavior", () => {
    it("aborts after 10s, does not retry, and returns deterministic fallback", async () => {
      vi.useFakeTimers();
      try {
        let fetchCalls = 0;
        stubClientFetch("sk-test-timeout", (_url: unknown, init?: RequestInit) => {
          fetchCalls++;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("The operation was aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        });

        const promise = draftClientFollowUp(baseClient, baseTopMatches, "sms");
        await vi.advanceTimersByTimeAsync(OPENAI_TIMEOUT_MS);
        const result = await promise;

        expect(fetchCalls).toBe(1);
        expect(result.provider).toBe("deterministic-fallback");
        expect(result.draft).toContain("Hi Jordan!");
        expect(result.draft).toContain("Uptown Test Court");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("draftClientFollowUp Zod validation and dollar grounding", () => {
    it.each([
      ["bare known budget", "Uptown Test Court fits your $1,800/mo budget."],
      ["undated verification", "Uptown Test Court (VERIFIED) is ready to tour."],
      ["invented rent", "Uptown Test Court starts at $1,450/mo; rates need confirmation."],
      ["k shorthand", "Uptown Test Court has units around $1.4k/mo; confirm live rates."],
      ["tight range", "Uptown Test Court is around $1,800–2,200/mo; confirm live rates."],
      ["USD prefix", "Uptown Test Court starts near USD 1500; confirm with leasing desk."],
      ["words suffix", "Uptown Test Court is around 1,500 dollars per month."],
    ])("falls back to template on ungrounded dollar amount (%s)", async (_label, draftText) => {
      stubClientFetch("sk-test-grounding", async () => mockChatCompletionResponse(draftText));

      const result = await draftClientFollowUp(baseClient, baseTopMatches, "sms");
      expect(result.provider).toBe("deterministic-fallback");
      expect(result.draft).toContain("Hi Jordan!");
      expect(result.draft).not.toBe(draftText);
    });

    it("falls back when client budget_max is null and draft mentions any dollar figure", async () => {
      stubClientFetch("sk-test-null-budget", async () =>
        mockChatCompletionResponse(
          "Uptown Test Court looks great around $1,500/mo; confirm live pricing."
        )
      );

      const result = await draftClientFollowUp(
        { ...baseClient, budget_max: null },
        baseTopMatches,
        "sms"
      );
      expect(result.provider).toBe("deterministic-fallback");
      expect(result.draft).not.toContain("$1,500");
    });

    it("falls back on too-short or oversized SMS/email drafts", async () => {
      let reply = "Hi!";
      stubClientFetch("sk-test-length", async () => mockChatCompletionResponse(reply));

      const tooShort = await draftClientFollowUp(baseClient, baseTopMatches, "sms");
      expect(tooShort.provider).toBe("deterministic-fallback");

      reply = "A".repeat(FOLLOW_UP_DRAFT_MAX_LENGTH.sms + 1);
      const smsTooLong = await draftClientFollowUp(baseClient, baseTopMatches, "sms");
      expect(smsTooLong.provider).toBe("deterministic-fallback");

      reply = "B".repeat(FOLLOW_UP_DRAFT_MAX_LENGTH.email + 1);
      const emailTooLong = await draftClientFollowUp(baseClient, baseTopMatches, "email");
      expect(emailTooLong.provider).toBe("deterministic-fallback");
    });

    it("accepts grounded drafts referencing budget_max, year punctuation, or no dollar amounts", async () => {
      const validDrafts = [
        "Hi Jordan, Uptown Test Court fits under $1,800/mo (estimated) - 2027 move-in. Rates require leasing confirmation.",
        "Hi Jordan, Uptown Test Court fits your $1,800/mo (estimated) target. Confirm daily rates with the leasing desk.",
        "Hi Jordan, I pulled Uptown Test Court for your tour list. Rates are subject to leasing office confirmation.",
      ];
      let idx = 0;
      stubClientFetch("sk-test-valid-drafts", async () =>
        mockChatCompletionResponse(`  ${validDrafts[idx++]}  `)
      );

      for (const expected of validDrafts) {
        const result = await draftClientFollowUp(baseClient, baseTopMatches, "sms");
        expect(result.provider).toBe("openai");
        expect(result.draft).toBe(expected);
      }
    });
  });

  describe("T4 model provenance enforcement", () => {
    it.each(["explanation", "comparison", "concierge"])(
      "rejects a bare price and undated verification in %s output", async (surface) => {
        const unsafe = "The community starts at $1,800/mo (VERIFIED).";
        const payload = surface === "explanation"
          ? JSON.stringify({ explanation: unsafe })
          : surface === "comparison"
            ? JSON.stringify({ summary_note: unsafe, items: [{
                property_id: prop1.id, pros: [unsafe], cons: [],
                estimated_monthly_note: unsafe, verified_move_in_fees_note: "Confirm fees.",
              }] })
            : unsafe;
        stubClientFetch("sk-test-provenance", async () => mockChatCompletionResponse(payload));
        const criteria = extractedPreferencesSchema.parse({ budget_max: 1800 });
        const match = makeMatch(prop1);
        const result = surface === "explanation"
          ? await explainPropertyMatch(criteria, match)
          : surface === "comparison"
            ? await generateComparisonReport(criteria, [prop1])
            : await generateConciergeReply({
                agent: { full_name: "Demo locator", market_focus: "DFW" },
                message: "Show my matches", history: [], criteria,
                matches: [match], followUpQuestions: [],
              });
        expect(result.provider).toBe("deterministic-fallback");
        expect(JSON.stringify(result)).not.toContain(unsafe);
      }
    );
  });

  describe("generateComparisonReport property ID reconciliation and persistence", () => {
    it("repairs a missing requested property with its deterministic fallback and persists both properties", async () => {
      const modelResponse = JSON.stringify({
        summary_note: "Model summary for requested communities.",
        items: [
          {
            property_id: prop1.id,
            pros: ["Model pro for Uptown"],
            cons: ["Model con for Uptown"],
            estimated_monthly_note: "Confirm current base rent with Uptown office.",
            verified_move_in_fees_note: "Confirm Uptown move-in fees.",
          },
        ],
      });

      stubClientFetch("sk-test-compare-repair", async () =>
        mockChatCompletionResponse(modelResponse)
      );

      const report = await generateComparisonReport(null, [prop1, prop2]);
      expect(report.provider).toBe("openai");
      expect(report.items.map((item) => item.property_id)).toEqual([
        prop1.id,
        prop2.id,
      ]);
      expect(report.items[0].pros).toEqual(["Model pro for Uptown"]);
      expect(report.items[1].pros.join(" ")).toContain("Deep Ellum");
      expect(report.items[1].estimated_monthly_note).toBeTruthy();
      expect(report.items[1].verified_move_in_fees_note).toBeTruthy();

      const saved = await createComparisonReportRecord(authUserId, profileId, {
        title: "M4 Repaired Comparison",
        status: "DRAFT",
        properties: [{ property_id: prop1.id }, { property_id: prop2.id }],
      });
      expect(saved.items.map((item) => item.property_id)).toEqual([
        prop1.id,
        prop2.id,
      ]);
      const savedProp2 = saved.items.find((item) => item.property_id === prop2.id);
      expect(savedProp2?.estimated_monthly_note).toBeTruthy();
      expect(savedProp2?.verified_move_in_fees_note).toBeTruthy();
    });

    it("drops unknown UUID and non-UUID property IDs while keeping valid items", async () => {
      const unknownUuid = "99999999-9999-4999-8999-999999999999";
      const modelResponse = JSON.stringify({
        summary_note: "Comparison with extra hallucinated entries.",
        items: [
          {
            property_id: prop1.id,
            pros: ["Kept P1"],
            cons: ["Confirm rates"],
            estimated_monthly_note: "Check live pricing.",
            verified_move_in_fees_note: "Check fees.",
          },
          {
            property_id: unknownUuid,
            pros: ["Hallucinated"],
            cons: ["Drop me"],
            estimated_monthly_note: "Invalid.",
            verified_move_in_fees_note: "Invalid.",
          },
          {
            property_id: prop2.id,
            pros: ["Kept P2"],
            cons: ["Confirm rates"],
            estimated_monthly_note: "Check live pricing.",
            verified_move_in_fees_note: "Check fees.",
          },
          {
            property_id: "hallucinated-non-uuid",
            pros: ["Also hallucinated"],
            cons: ["Drop me too"],
            estimated_monthly_note: "Invalid.",
            verified_move_in_fees_note: "Invalid.",
          },
        ],
      });

      stubClientFetch("sk-test-compare-drop", async () =>
        mockChatCompletionResponse(modelResponse)
      );

      const report = await generateComparisonReport(null, [prop1, prop2]);
      expect(report.provider).toBe("openai");
      expect(report.items.map((item) => item.property_id)).toEqual([
        prop1.id,
        prop2.id,
      ]);
      expect(report.items[0].pros).toEqual(["Kept P1"]);
      expect(report.items[1].pros).toEqual(["Kept P2"]);
    });

    it("falls back completely when zero requested property IDs match", async () => {
      const modelResponse = JSON.stringify({
        summary_note: "Hallucinated summary.",
        items: [
          {
            property_id: "88888888-8888-4888-8888-888888888888",
            pros: ["Wrong property"],
            cons: ["Wrong property"],
            estimated_monthly_note: "Wrong.",
            verified_move_in_fees_note: "Wrong.",
          },
        ],
      });

      stubClientFetch("sk-test-compare-none", async () =>
        mockChatCompletionResponse(modelResponse)
      );

      const report = await generateComparisonReport(null, [prop1, prop2]);
      expect(report.provider).toBe("deterministic-fallback");
      expect(report.summary_note).toContain("Prepared comparison of 2");
      expect(report.items.map((item) => item.property_id)).toEqual([
        prop1.id,
        prop2.id,
      ]);
    });
  });

  describe("Deterministic fallback with T4 provenance when OPENAI_API_KEY is unset", () => {
    it("returns deterministic outputs without calling fetch", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      delete process.env.OPENAI_API_KEY;
      resetOpenAiClientForTests();

      const sms = await draftClientFollowUp(baseClient, baseTopMatches, "sms");
      expect(sms.provider).toBe("deterministic-fallback");
      expect(sms.draft).toBe(
        "Hi Jordan! I pulled your top DFW apartment matches (Uptown Test Court (Dallas — VERIFIED · Dec 28, 2026)). Rates are subject to daily leasing confirmation — want me to lock in tour times for your favorites this week?"
      );

      const email = await draftClientFollowUp(baseClient, baseTopMatches, "email");
      expect(email.provider).toBe("deterministic-fallback");
      expect(email.draft).toContain("your $1,800/mo (estimated) budget and 2027-03-01 move-in target");
      expect(email.draft).toContain("Uptown Test Court (Dallas — VERIFIED · Dec 28, 2026)");

      const report = await generateComparisonReport(null, [prop1, prop2]);
      expect(report.provider).toBe("deterministic-fallback");
      expect(report.summary_note).toContain("Prepared comparison of 2");
      expect(report.items.map((item) => item.property_id)).toEqual([
        prop1.id,
        prop2.id,
      ]);

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
