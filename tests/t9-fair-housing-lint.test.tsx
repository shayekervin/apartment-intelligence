import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runFairHousingAudit } from "../scripts/lint-fair-housing";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import {
  FAIR_HOUSING_BANNED_PHRASES,
  FAIR_HOUSING_FIXTURE_CASES,
  FAIR_HOUSING_PROSE_SURFACES,
  extractPropertyRecordFields,
  lintFairHousingProse,
  rewriteFairHousingProse,
  shouldEmitFairHousingWarnings,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import {
  draftClientFollowUp,
  explainPropertyMatch,
  generateComparisonReport,
  generateConciergeReply,
  generateFollowUpQuestions,
  getOpenAiClient,
  matchApartments,
  resetOpenAiClientForTests,
  summarizeClientConversation,
} from "@/lib/services/ai-locator";
import {
  buildChannelFollowUpDraft,
  buildFollowUpMatchRecord,
} from "@/lib/services/draft-hardening";
import { buildRenterConfirmationEmail } from "@/lib/services/email";
import { summarizeLeadIntake } from "@/lib/services/lead-intake";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { hydratePropertiesFromExecutor } from "@/lib/services/properties";
import {
  buildMatchRationales,
  buildPropertyCaveats,
  buildStrengthsHighlights,
} from "@/lib/services/rationale";
import { assignRanksAndReasonChips } from "@/lib/services/reason-chips";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { PropertyWithIntelligence, PublicAgentProfile } from "@/types/domain";

function mockChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-t9-test",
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
      headers: { "Content-Type": "application/json" },
    }
  );
}

function spyOpenAiCompletion(content: string) {
  vi.stubEnv("OPENAI_API_KEY", "sk-test-t9");
  resetOpenAiClientForTests();
  const client = getOpenAiClient();
  if (!client) throw new Error("Expected OpenAI client to initialize");
  return vi
    .spyOn(client as unknown as { fetch: typeof fetch }, "fetch")
    .mockImplementation(async () => mockChatCompletionResponse(content));
}

const TEST_AGENT: PublicAgentProfile = {
  id: "00000000-0000-4000-8000-000000000099",
  agent_slug: "t9-fair-housing-locator",
  full_name: "Hannah Brooks",
  business_name: "Brooks DFW Apartment Locating",
  market_focus: "Dallas-Fort Worth",
  profile_image: null,
  bio: null,
  email: "hannah@example.com",
  phone: null,
  trec_license_number: null,
  sponsoring_broker_name: null,
  iabs_url: null,
  consumer_protection_url: null,
};

describe("T9 Fair Housing lint for generated prose", () => {
  let demoProperties: PropertyWithIntelligence[] = [];

  const completeCriteria = extractedPreferencesSchema.parse({
    preferred_cities: ["Dallas"],
    bedroom_count: 1,
    bathroom_count: 1,
    budget_max: 2100,
    commute_destination: "Downtown Dallas",
    maximum_commute_minutes: 30,
    pets_required: "dog",
    pet_requirements: "1 dog (40 lbs)",
    parking_required: true,
    parking_requirements: "Covered",
    amenities: ["Gym"],
    move_in_date: "February 2027",
    move_in_month: 2,
    move_in_year: 2027,
  });

  const incompleteCriteria = extractedPreferencesSchema.parse({
    preferred_cities: ["Dallas"],
    budget_max: 1900,
  });

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const db = await getPgDatabase();
    const all = await hydratePropertiesFromExecutor(db, { onlyActive: true });
    demoProperties = all.filter((p) => p.is_demo_seed);
    expect(demoProperties.length).toBe(8);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("CI", "");
    vi.stubEnv("FAIR_HOUSING_LINT_WARN", "");
    resetOpenAiClientForTests();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("loads fixtures/fair-housing-banned.json with all 6 required phrases and quiet-neighborhood case", () => {
    const fixturePath = path.resolve(
      process.cwd(),
      "fixtures/fair-housing-banned.json"
    );
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
      phrases: Array<{ phrase: string }>;
      cases: Array<{ id: string; text: string; expectWarning: boolean }>;
    };

    const required = [
      "quiet",
      "family-friendly",
      "young professionals",
      "safe",
      "up-and-coming",
      "diverse",
    ];
    expect(raw.phrases.map((p) => p.phrase)).toEqual(required);
    expect(FAIR_HOUSING_BANNED_PHRASES.map((p) => p.phrase)).toEqual(required);

    const quietCase = raw.cases.find((c) => c.id === "quiet-neighborhood");
    expect(quietCase).toBeDefined();
    expect(quietCase?.text.toLowerCase()).toContain("quiet neighborhood");
    expect(quietCase?.expectWarning).toBe(true);
    expect(FAIR_HOUSING_FIXTURE_CASES.some((c) => c.id === "quiet-neighborhood")).toBe(true);
  });

  it("warns without throwing on the 'quiet neighborhood' fixture and passes clean prose silently", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const quietCase = FAIR_HOUSING_FIXTURE_CASES.find(
      (c) => c.id === "quiet-neighborhood"
    )!;
    const lintFlagged = lintFairHousingProse(quietCase.text, {
      surface: quietCase.surface,
    });
    expect(lintFlagged.clean).toBe(false);
    expect(lintFlagged.warnings.length).toBe(1);
    expect(lintFlagged.warnings[0].phrase).toBe("quiet");
    expect(lintFlagged.warnings[0].attributed).toBe(false);

    expect(() =>
      warnFairHousingProse(quietCase.surface, quietCase.text)
    ).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("[Fair Housing Lint][match_explanation]");
    expect(warnSpy.mock.calls[0][0]).toContain("quiet");

    warnSpy.mockClear();

    const cleanCase = FAIR_HOUSING_FIXTURE_CASES.find(
      (c) => c.id === "clean-factual-prose"
    )!;
    const lintClean = lintFairHousingProse(cleanCase.text, {
      surface: cleanCase.surface,
    });
    expect(lintClean.clean).toBe(true);
    expect(lintClean.warnings).toEqual([]);

    const warnResult = warnFairHousingProse(cleanCase.surface, cleanCase.text);
    expect(warnResult.clean).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("detects all 6 banned phrases including case, hyphen, and whitespace variations", () => {
    const samples: Array<{ text: string; expectedPhrase: string }> = [
      { text: "Steps from a Quiet trail.", expectedPhrase: "quiet" },
      { text: "A Family friendly building.", expectedPhrase: "family-friendly" },
      { text: "Great for family-friendly living.", expectedPhrase: "family-friendly" },
      { text: "Popular with Young Professionals.", expectedPhrase: "young professionals" },
      { text: "Known as a SAFE block.", expectedPhrase: "safe" },
      { text: "Located in an UP AND COMING corridor.", expectedPhrase: "up-and-coming" },
      { text: "An up-and-coming district.", expectedPhrase: "up-and-coming" },
      { text: "Offers a diverse community vibe.", expectedPhrase: "diverse" },
    ];

    for (const sample of samples) {
      const result = lintFairHousingProse(sample.text);
      expect(result.clean, sample.text).toBe(false);
      expect(result.warnings.map((w) => w.phrase), sample.text).toContain(
        sample.expectedPhrase
      );
    }
  });

  it("emits warnings in dev, test, and CI, and stays quiet in production without CI", () => {
    vi.stubEnv("FAIR_HOUSING_LINT_WARN", "");
    vi.stubEnv("CI", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(shouldEmitFairHousingWarnings()).toBe(true);

    vi.stubEnv("NODE_ENV", "test");
    expect(shouldEmitFairHousingWarnings()).toBe(true);

    vi.stubEnv("NODE_ENV", "production");
    expect(shouldEmitFairHousingWarnings()).toBe(false);

    vi.stubEnv("CI", "true");
    expect(shouldEmitFairHousingWarnings()).toBe(true);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("CI", "");
    vi.stubEnv("NODE_ENV", "production");
    const res = warnFairHousingProse("match_explanation", "Quiet neighborhood.");
    expect(res.clean).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("attributes phrases only when backed in matching context by a recorded field", () => {
    const property = {
      ...demoProperties[0],
      amenities: ["Quiet Study Lounge", "Gym"],
      pet_policy: "Safe enclosed dog run on site",
    };
    const recordFields = extractPropertyRecordFields(property);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Valid verbatim attribution
    const attributedAmenity = warnFairHousingProse(
      "strengths_highlights",
      [{ text: "Recorded amenities: Quiet Study Lounge, Gym", sourceField: "properties.amenities" }],
      { recordFields }
    );
    expect(attributedAmenity.clean).toBe(true);
    expect(attributedAmenity.attributed.length).toBe(1);
    expect(attributedAmenity.attributed[0].attributedField).toBe("properties.amenities");
    expect(warnSpy).not.toHaveBeenCalled();

    const attributedPolicy = lintFairHousingProse(
      "Pet policy: Safe enclosed dog run on site",
      { recordFields, sourceField: "properties.pet_policy" }
    );
    expect(attributedPolicy.clean).toBe(true);
    expect(attributedPolicy.attributed[0].attributedField).toBe("properties.pet_policy");

    // Unrelated context MUST still warn ("quiet neighborhood" vs "Quiet Study Lounge")
    const unrelatedContext = warnFairHousingProse(
      "match_explanation",
      "Located in a quiet neighborhood near Downtown Dallas.",
      { recordFields }
    );
    expect(unrelatedContext.clean).toBe(false);
    expect(unrelatedContext.warnings.map((w) => w.phrase)).toEqual(["quiet"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // Mismatched sourceField MUST still warn
    const mismatchedField = lintFairHousingProse(
      "Recorded amenities: Quiet Study Lounge",
      { recordFields, sourceField: "properties.address" }
    );
    expect(mismatchedField.clean).toBe(false);
    expect(mismatchedField.warnings.length).toBe(1);
  });

  it("rewrites unattributed banned phrases to factual forms while preserving attributed records", () => {
    const dirty =
      "Quiet neighborhood. Located in an up-and-coming area with a safe block, family-friendly layout, young professionals nearby, and diverse options.";
    const rewritten = rewriteFairHousingProse(dirty);
    expect(rewritten.rewrites.length).toBe(6);
    expect(rewritten.text).toContain("Neighborhood.");
    expect(rewritten.text).toContain("in an area");
    expect(rewritten.text).toContain("residential layout");
    expect(rewritten.text).toContain("residents nearby");
    expect(rewritten.text).toContain("varied options");
    expect(lintFairHousingProse(rewritten.text).clean).toBe(true);

    // Preserves genuinely attributed phrases verbatim while rewriting unattributed ones
    const recordFields = { "properties.amenities": ["Quiet Study Lounge"] };
    const mixed = rewriteFairHousingProse(
      "Quiet neighborhood with Quiet Study Lounge.",
      { recordFields }
    );
    expect(mixed.rewrites.length).toBe(1);
    expect(mixed.text).toBe("Neighborhood with Quiet Study Lounge.");
    expect(lintFairHousingProse(mixed.text, { recordFields }).clean).toBe(true);
  });

  it("passes cleanly across every generated prose surface on the 8 seeded demo communities", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const followUps = await generateFollowUpQuestions(incompleteCriteria);
    expect(followUps.questions.length).toBe(1);

    const evaluated = evaluateDeterministicMatches(completeCriteria, demoProperties);
    expect(evaluated.length).toBe(8);

    for (const property of demoProperties) {
      buildStrengthsHighlights(property, completeCriteria);
      buildPropertyCaveats(property, property.floor_plans, completeCriteria);
    }

    const rationalized = buildMatchRationales(completeCriteria, evaluated);
    const ranked = assignRanksAndReasonChips(completeCriteria, rationalized);
    const { matches } = await matchApartments(completeCriteria, demoProperties, {
      limit: 8,
    });
    expect(matches.length).toBeGreaterThan(0);

    await explainPropertyMatch(completeCriteria, matches[0]);
    await generateComparisonReport(completeCriteria, demoProperties.slice(0, 3));
    await summarizeClientConversation(
      "Renter: Looking for a 1BR in Dallas under $2100 with a gym.",
      completeCriteria
    );
    summarizeLeadIntake(
      { budget_max: 2100, bedroom_count: 1, preferred_locations: ["Dallas"] },
      completeCriteria
    );

    const records = demoProperties.slice(0, 3).map((p) =>
      buildFollowUpMatchRecord(p, {
        property_id: p.id,
        property_name: p.property_name,
        city: p.city,
        verification_status: p.effective_verification_status,
      })
    );
    const clientCtx = {
      full_name: "Jordan Rivera",
      budget_max: 2100,
      move_in_date: "February 2027",
    };
    buildChannelFollowUpDraft(clientCtx, records, "sms", {
      agentName: TEST_AGENT.full_name,
    });
    buildChannelFollowUpDraft(clientCtx, records, "email", {
      agentName: TEST_AGENT.full_name,
    });

    await generateConciergeReply({
      agent: TEST_AGENT,
      message: "1BR in Dallas under $2100",
      history: [],
      criteria: incompleteCriteria,
      matches: [],
      followUpQuestions: followUps.questions,
      gated: true,
    });
    await generateConciergeReply({
      agent: TEST_AGENT,
      message: "Any listings?",
      history: [],
      criteria: completeCriteria,
      matches: [],
      followUpQuestions: [],
    });
    await generateConciergeReply({
      agent: TEST_AGENT,
      message: "Show me my options",
      history: [],
      criteria: completeCriteria,
      matches: ranked.slice(0, 3),
      followUpQuestions: [],
    });

    buildRenterConfirmationEmail({
      agent: TEST_AGENT,
      renterName: "Jordan Rivera",
      criteria: completeCriteria,
      requestedTourDate: "2027-01-15",
    });

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("warns without blocking when mocked OpenAI prose contains 'quiet neighborhood'", async () => {
    const { matches } = await matchApartments(completeCriteria, demoProperties, {
      limit: 3,
    });
    const topMatch = matches[0];
    expect(topMatch).toBeDefined();

    // 1. generateFollowUpQuestions
    {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      spyOpenAiCompletion(
        JSON.stringify({
          questions: ["Do you prefer a quiet neighborhood or closer transit access?"],
          missing_critical_fields: ["bedroom_count"],
        })
      );
      const res = await generateFollowUpQuestions(incompleteCriteria);
      expect(res.provider).toBe("openai");
      expect(res.questions[0]).toContain("quiet neighborhood");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain("[follow_up_questions]");
      vi.restoreAllMocks();
    }

    // 2. explainPropertyMatch
    {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      spyOpenAiCompletion(
        JSON.stringify({
          explanation: "Located in a quiet neighborhood close to Downtown Dallas.",
        })
      );
      const res = await explainPropertyMatch(completeCriteria, topMatch);
      expect(res.provider).toBe("openai");
      expect(res.explanation).toContain("quiet neighborhood");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain("[match_explanation]");
      vi.restoreAllMocks();
    }

    // 3. generateComparisonReport
    {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      spyOpenAiCompletion(
        JSON.stringify({
          summary_note: "Comparison prepared for a quiet neighborhood search.",
          items: [
            {
              property_id: topMatch.property.id,
              pros: ["Quiet neighborhood setting near Downtown Dallas."],
              cons: [],
              estimated_monthly_note: "Request a live quote from leasing.",
              verified_move_in_fees_note: "Confirm move-in fees with leasing.",
            },
          ],
        })
      );
      const res = await generateComparisonReport(completeCriteria, [
        topMatch.property,
      ]);
      expect(res.provider).toBe("openai");
      expect(res.summary_note).toContain("quiet neighborhood");
      expect(warnSpy).toHaveBeenCalled();
      expect(
        warnSpy.mock.calls.some((call) =>
          String(call[0]).includes("[comparison_report]")
        )
      ).toBe(true);
      vi.restoreAllMocks();
    }

    // 4. draftClientFollowUp
    {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      spyOpenAiCompletion(
        "Hi Jordan,\n\nI found options in a quiet neighborhood near Downtown Dallas. Please confirm live rates with leasing.\n\nBest,\nHannah Brooks"
      );
      const record = buildFollowUpMatchRecord(topMatch.property, {
        property_id: topMatch.property.id,
        property_name: topMatch.property.property_name,
        city: topMatch.property.city,
        verification_status: topMatch.property.effective_verification_status,
      });
      const res = await draftClientFollowUp(
        {
          full_name: "Jordan Rivera",
          budget_max: 2100,
          move_in_date: "February 2027",
        },
        [record],
        "email",
        { agentName: TEST_AGENT.full_name }
      );
      expect(res.provider).toBe("openai");
      expect(res.draft).toContain("quiet neighborhood");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain("[follow_up_draft]");
      vi.restoreAllMocks();
    }

    // 5. generateConciergeReply
    {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      spyOpenAiCompletion(
        "Here are your matches in a quiet neighborhood near Downtown Dallas. Listed prices are snapshots subject to leasing confirmation."
      );
      const res = await generateConciergeReply({
        agent: TEST_AGENT,
        message: "Tell me about these options",
        history: [],
        criteria: completeCriteria,
        matches: [topMatch],
        followUpQuestions: [],
      });
      expect(res.provider).toBe("openai");
      expect(res.reply).toContain("quiet neighborhood");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain("[concierge_reply]");
      vi.restoreAllMocks();
    }
  });

  it("runs the CI Fair Housing audit across every surface cleanly", async () => {
    const audit = await runFairHousingAudit({ quiet: true });
    expect(audit.passedFixtureSanity).toBe(true);
    expect(audit.surfaceReports.map((r) => r.surface)).toEqual(
      Array.from(FAIR_HOUSING_PROSE_SURFACES)
    );
    expect(audit.totalSurfaceWarnings).toBe(0);
  });
});
