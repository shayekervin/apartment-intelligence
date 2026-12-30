import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const openAiState = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = {
      completions: {
        create: openAiState.create,
      },
    };
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

import { RenterPreferencesForm } from "@/components/concierge/renter-concierge-experience";
import {
  AiSearchWorkspace,
  ProvisionalMatchBanner,
} from "@/components/dashboard/ai-search-workspace";
import { registerAgentAccount } from "@/lib/auth/service";
import {
  formatProvisionalBanner,
  getMissingRequiredFields,
  REQUIRED_FOR_MATCH,
  type RequiredMatchField,
} from "@/lib/config/completeness";
import {
  inferMoveInWindow,
  MOVE_IN_INFERRED_CONFIDENCE,
} from "@/lib/config/move-in";
import { resetPgDatabaseForTests } from "@/lib/db";
import { emptyMatchCounts } from "@/lib/provenance";
import {
  executeAndPersistAgentSearch,
  extractRenterPreferences,
  generateFollowUpQuestions,
  resetOpenAiClientForTests,
  searchProperties,
} from "@/lib/services/ai-locator";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import { createClientRecord } from "@/lib/services/crm";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import type { ExtractedSearchCriteria } from "@/types/domain";

const completeCriteria: ExtractedSearchCriteria = {
  preferred_cities: ["Dallas"],
  preferred_neighborhoods: [],
  commute_destination: null,
  maximum_commute_minutes: null,
  budget_min: null,
  budget_max: 1600,
  budget_soft: null,
  bedroom_count: 1,
  bathroom_count: null,
  amenities: [],
  pet_requirements: "No pets",
  pets_required: "none",
  parking_requirements: null,
  parking_required: null,
  lifestyle_preferences: null,
  move_in_date: "February 2027",
  move_in_month: 2,
  move_in_year: 2027,
  move_in_flexible: false,
  additional_requirements: null,
  field_provenance: {},
};

const FIXED_DEC = new Date("2026-12-15T18:00:00Z"); // 12:00 PM CST Dec 15, 2026
const FIXED_JAN = new Date("2027-01-10T18:00:00Z"); // 12:00 PM CST Jan 10, 2027
const FIXED_NOV = new Date("2026-11-10T18:00:00Z"); // 12:00 PM CST Nov 10, 2026
const FIXED_UTC_NEXT_YEAR_CHICAGO_STILL_DEC = new Date("2027-01-01T04:00:00Z"); // 10:00 PM CST Dec 31, 2026

describe("T3 completeness gate, year inference, banner, and parking", () => {
  const prevDbUri = process.env.PAI_TEST_DB_URI;
  const prevOpenAiKey = process.env.OPENAI_API_KEY;
  let agentAuthUserId = "";
  let agentProfileId = "";
  let agentSlug = "";
  let savedClientId = "";

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.OPENAI_API_KEY;
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const registered = await registerAgentAccount(
      {
        fullName: "Taylor Brooks",
        email: "taylor.t3@dfwlocators.test",
        password: "StrongPassword123!",
        businessName: "Brooks DFW Locating",
        agentSlug: "taylor-t3",
      },
      { skipCookie: true }
    );
    agentAuthUserId = registered.authUserId;
    agentProfileId = registered.profile.id;
    agentSlug = registered.profile.agent_slug;

    const client = await createClientRecord(agentAuthUserId, agentProfileId, {
      full_name: "Saved Override Client",
    });
    savedClientId = client.id;
  });

  afterEach(() => {
    openAiState.create.mockReset();
    delete process.env.OPENAI_API_KEY;
    resetOpenAiClientForTests();
  });

  afterAll(async () => {
    if (prevDbUri === undefined) {
      delete process.env.PAI_TEST_DB_URI;
    } else {
      process.env.PAI_TEST_DB_URI = prevDbUri;
    }
    if (prevOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = prevOpenAiKey;
    }
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();
  });

  it("defines REQUIRED_FOR_MATCH with the five required fields", () => {
    expect([...REQUIRED_FOR_MATCH]).toEqual([
      "bedroom_count",
      "budget_max",
      "move_in_month",
      "move_in_year",
      "pets_required",
    ]);
  });

  describe("block and force paths for each required field", () => {
    const cases: Array<{
      field: RequiredMatchField;
      overrides: Partial<ExtractedSearchCriteria>;
      expectedBanner: string;
      questionRegex: RegExp;
    }> = [
      {
        field: "bedroom_count",
        overrides: { bedroom_count: null },
        expectedBanner: "Provisional \u2014 missing: bedrooms",
        questionRegex: /studio|bedroom|layout/i,
      },
      {
        field: "budget_max",
        overrides: { budget_max: null },
        expectedBanner: "Provisional \u2014 missing: budget",
        questionRegex: /budget|ceiling/i,
      },
      {
        field: "move_in_month",
        overrides: { move_in_date: null, move_in_month: null },
        expectedBanner: "Provisional \u2014 missing: move-in month",
        questionRegex: /month/i,
      },
      {
        field: "move_in_year",
        overrides: { move_in_date: null, move_in_year: null },
        expectedBanner: "Provisional \u2014 missing: move-in year",
        questionRegex: /year/i,
      },
      {
        field: "pets_required",
        overrides: { pet_requirements: null, pets_required: "unknown" },
        expectedBanner: "Provisional \u2014 missing: pets",
        questionRegex: /pets?/i,
      },
    ];

    for (const c of cases) {
      it(`blocks and forces cleanly when ${c.field} is missing`, async () => {
        const gapped: ExtractedSearchCriteria = {
          ...completeCriteria,
          ...c.overrides,
        };
        expect(getMissingRequiredFields(gapped)).toEqual([c.field]);

        // Block path: executeAndPersistAgentSearch without forceMatch or clientId
        const blocked = await executeAndPersistAgentSearch(
          agentAuthUserId,
          agentProfileId,
          { criteriaOverrides: gapped, now: FIXED_DEC }
        );
        expect(blocked.gated).toBe(true);
        expect(blocked.provisional).toBe(false);
        expect(blocked.matches).toEqual([]);
        expect(blocked.search).toBeNull();
        expect(blocked.matchCounts).toEqual(emptyMatchCounts());
        expect(blocked.missingRequiredFields).toEqual([c.field]);
        expect(blocked.followUpQuestions).toHaveLength(1);
        expect(blocked.followUpQuestions[0]).toMatch(c.questionRegex);

        // Block path: public concierge turn
        const conciergeBlocked = await runPublicConciergeTurn({
          agentSlug,
          message: "Can you show me apartments?",
          currentCriteria: gapped,
          now: FIXED_DEC,
        });
        expect(conciergeBlocked.gated).toBe(true);
        expect(conciergeBlocked.provisional).toBe(false);
        expect(conciergeBlocked.matches).toEqual([]);
        expect(conciergeBlocked.matchCounts).toEqual(emptyMatchCounts());
        expect(conciergeBlocked.missingRequiredFields).toEqual([c.field]);
        expect(conciergeBlocked.followUpQuestions).toHaveLength(1);
        expect(conciergeBlocked.followUpQuestions[0]).toMatch(c.questionRegex);

        // Force path: executeAndPersistAgentSearch with forceMatch: true
        const forced = await executeAndPersistAgentSearch(
          agentAuthUserId,
          agentProfileId,
          {
            criteriaOverrides: gapped,
            forceMatch: true,
            now: FIXED_DEC,
          }
        );
        expect(forced.gated).toBe(false);
        expect(forced.provisional).toBe(true);
        expect(forced.search).not.toBeNull();
        expect(forced.matches.length).toBeGreaterThan(0);
        expect(forced.missingRequiredFields).toEqual([c.field]);

        const bannerHtml = renderToStaticMarkup(
          <ProvisionalMatchBanner missingFields={forced.missingRequiredFields} />
        );
        expect(bannerHtml).toContain(c.expectedBanner);
      });
    }
  });

  it("asks one question per turn, hard fields before soft, and asks nothing when complete", async () => {
    const empty: ExtractedSearchCriteria = {
      ...completeCriteria,
      preferred_cities: [],
      budget_max: null,
      bedroom_count: null,
      move_in_date: null,
      move_in_month: null,
      move_in_year: null,
      pet_requirements: null,
      pets_required: "unknown",
    };

    const q1 = await generateFollowUpQuestions(empty);
    expect(q1.questions).toHaveLength(1);
    expect(q1.questions[0]).toMatch(/bedroom|studio|layout/i);

    const q2 = await generateFollowUpQuestions({ ...empty, bedroom_count: 1 });
    expect(q2.questions).toHaveLength(1);
    expect(q2.questions[0]).toMatch(/budget|ceiling/i);

    const q3 = await generateFollowUpQuestions({
      ...empty,
      bedroom_count: 1,
      budget_max: 1500,
    });
    expect(q3.questions).toHaveLength(1);
    expect(q3.questions[0]).toMatch(/month/i);

    const q4 = await generateFollowUpQuestions({
      ...empty,
      bedroom_count: 1,
      budget_max: 1500,
      move_in_month: 2,
    });
    expect(q4.questions).toHaveLength(1);
    expect(q4.questions[0]).toMatch(/year/i);

    const q5 = await generateFollowUpQuestions({
      ...empty,
      bedroom_count: 1,
      budget_max: 1500,
      move_in_month: 2,
      move_in_year: 2027,
    });
    expect(q5.questions).toHaveLength(1);
    expect(q5.questions[0]).toMatch(/pets?/i);

    // Even if previously asked in history, a still-missing required field is not suppressed
    const qStillMissing = await generateFollowUpQuestions(
      {
        ...completeCriteria,
        pet_requirements: null,
        pets_required: "unknown",
      },
      [{ role: "assistant", content: "Will you be moving with any pets?" }]
    );
    expect(qStillMissing.questions).toHaveLength(1);
    expect(qStillMissing.questions[0]).toMatch(/pets?/i);

    // Complete intake (even with soft fields like amenities/parking/city missing) asks nothing
    const completeNoSoft: ExtractedSearchCriteria = {
      ...completeCriteria,
      preferred_cities: [],
      parking_requirements: null,
      amenities: [],
    };
    const qDone = await generateFollowUpQuestions(completeNoSoft);
    expect(qDone.questions).toEqual([]);
    expect(qDone.missing_critical_fields).toEqual([]);

    const unlocked = await runPublicConciergeTurn({
      agentSlug,
      message: "Show me matches",
      currentCriteria: completeNoSoft,
      now: FIXED_DEC,
    });
    expect(unlocked.gated).toBe(false);
    expect(unlocked.provisional).toBe(false);
    expect(unlocked.followUpQuestions).toEqual([]);
    expect(unlocked.matches.length).toBeGreaterThan(0);
  });

  describe("move_in_year inference in America/Chicago", () => {
    it("treats explicit month and year as literal with confidence 1", () => {
      const result = inferMoveInWindow("February 2027", { now: FIXED_DEC });
      expect(result.month).toBe(2);
      expect(result.year).toBe(2027);
      expect(result.monthProvenance).toEqual({
        source_span: "February 2027",
        confidence: 1,
        method: "literal",
      });
      expect(result.yearProvenance).toEqual({
        source_span: "February 2027",
        confidence: 1,
        method: "literal",
      });
      expect(result.flexible).toBe(false);
    });

    it("infers next year for 'February' in December", () => {
      const result = inferMoveInWindow("February", { now: FIXED_DEC });
      expect(result.month).toBe(2);
      expect(result.year).toBe(2027);
      expect(result.monthProvenance?.method).toBe("literal");
      expect(result.monthProvenance?.confidence).toBe(1);
      expect(result.yearProvenance?.method).toBe("inferred");
      expect(result.yearProvenance?.confidence).toBe(MOVE_IN_INFERRED_CONFIDENCE);
    });

    it("infers current year for 'February' in January", () => {
      const result = inferMoveInWindow("February", { now: FIXED_JAN });
      expect(result.month).toBe(2);
      expect(result.year).toBe(2027);
      expect(result.yearProvenance?.method).toBe("inferred");
      expect(result.yearProvenance?.confidence).toBe(MOVE_IN_INFERRED_CONFIDENCE);
    });

    it("computes 'next month' across a year boundary using America/Chicago", () => {
      const fromDec = inferMoveInWindow("next month", { now: FIXED_DEC });
      expect(fromDec.month).toBe(1);
      expect(fromDec.year).toBe(2027);
      expect(fromDec.monthProvenance?.method).toBe("inferred");
      expect(fromDec.monthProvenance?.confidence).toBe(MOVE_IN_INFERRED_CONFIDENCE);
      expect(fromDec.yearProvenance?.method).toBe("inferred");
      expect(fromDec.yearProvenance?.confidence).toBe(MOVE_IN_INFERRED_CONFIDENCE);

      // 2027-01-01T04:00:00Z is still Dec 31, 2026 10:00 PM CST in America/Chicago
      const fromChicagoEve = inferMoveInWindow("next month", {
        now: FIXED_UTC_NEXT_YEAR_CHICAGO_STILL_DEC,
      });
      expect(fromChicagoEve.month).toBe(1);
      expect(fromChicagoEve.year).toBe(2027);
    });

    it("computes 'in two months' and refuses to infer more than 12 months ahead", () => {
      const twoMonths = inferMoveInWindow("in two months", { now: FIXED_NOV });
      expect(twoMonths.month).toBe(1);
      expect(twoMonths.year).toBe(2027);
      expect(twoMonths.monthProvenance?.method).toBe("inferred");
      expect(twoMonths.yearProvenance?.method).toBe("inferred");

      const tooFar = inferMoveInWindow("in 18 months", { now: FIXED_DEC });
      expect(tooFar.month).toBeNull();
      expect(tooFar.year).toBeNull();
      expect(tooFar.sawSeasonOrVague).toBe(true);
    });

    it("leaves move_in_month null for seasons/vague windows and triggers the gate", async () => {
      const spring = inferMoveInWindow("spring", { now: FIXED_DEC });
      expect(spring.month).toBeNull();
      expect(spring.sawSeasonOrVague).toBe(true);

      const summer = inferMoveInWindow("sometime this summer", { now: FIXED_DEC });
      expect(summer.month).toBeNull();
      expect(summer.flexible).toBe(true);
      expect(summer.sawSeasonOrVague).toBe(true);

      const gated = await runPublicConciergeTurn({
        agentSlug,
        message: "1 bedroom in Dallas under $1,600, no pets, moving in spring",
        now: FIXED_DEC,
      });
      expect(gated.criteria.move_in_month).toBeNull();
      expect(gated.gated).toBe(true);
      expect(gated.matches).toEqual([]);
      expect(gated.missingRequiredFields).toContain("move_in_month");
    });

    it("sets move_in_flexible on temporal hedges without falsely firing on 'around $1,500' or modal 'may'", () => {
      expect(inferMoveInWindow("mid-February", { now: FIXED_DEC }).flexible).toBe(true);
      expect(inferMoveInWindow("around March", { now: FIXED_DEC }).flexible).toBe(true);
      expect(inferMoveInWindow("flexible", { now: FIXED_DEC }).flexible).toBe(true);
      expect(
        inferMoveInWindow("sometime this summer", { now: FIXED_DEC }).flexible
      ).toBe(true);

      const budgetAround = inferMoveInWindow(
        "1BR in Dallas around $1,500, no pets",
        { now: FIXED_DEC }
      );
      expect(budgetAround.flexible).toBe(false);
      expect(budgetAround.month).toBeNull();
      expect(budgetAround.year).toBeNull();

      const modalMay = inferMoveInWindow("I may need parking", {
        now: FIXED_DEC,
      });
      expect(modalMay.month).toBeNull();
      expect(modalMay.year).toBeNull();
    });

    it("guards OpenAI output against inventing a missing month or picking a month for 'spring'", async () => {
      process.env.OPENAI_API_KEY = "sk-test-t3";
      resetOpenAiClientForTests();
      openAiState.create.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                preferred_cities: ["Dallas"],
                bedroom_count: 1,
                budget_max: 1500,
                move_in_date: "spring",
                move_in_month: 12,
                move_in_year: 2026,
                pets_required: "none",
              }),
            },
          },
        ],
      });

      const res = await extractRenterPreferences(
        "1BR in Dallas under $1,500, no pets, moving in spring",
        undefined,
        undefined,
        { now: FIXED_DEC }
      );
      expect(res.provider).toBe("openai");
      expect(res.preferences.move_in_month).toBeNull();
      expect(res.preferences.move_in_year).toBeNull();
    });
  });

  it("formats provisional banners with exact missing field labels", () => {
    expect(
      formatProvisionalBanner(["pets_required", "move_in_month", "move_in_year"])
    ).toBe("Provisional \u2014 missing: pets, move-in date");
    expect(formatProvisionalBanner(["bedroom_count", "budget_max"])).toBe(
      "Provisional \u2014 missing: bedrooms, budget"
    );
    expect(formatProvisionalBanner(["move_in_year"])).toBe(
      "Provisional \u2014 missing: move-in year"
    );
    expect(formatProvisionalBanner([])).toBeNull();

    const emptyHtml = renderToStaticMarkup(
      <ProvisionalMatchBanner missingFields={[]} />
    );
    expect(emptyHtml).toBe("");

    const comboHtml = renderToStaticMarkup(
      <ProvisionalMatchBanner
        missingFields={["pets_required", "move_in_month", "move_in_year"]}
      />
    );
    expect(comboHtml).toContain("Provisional \u2014 missing: pets, move-in date");
  });

  it("does not gate the locator desk when a saved client is already loaded", async () => {
    const res = await executeAndPersistAgentSearch(
      agentAuthUserId,
      agentProfileId,
      {
        clientId: savedClientId,
        criteriaOverrides: {
          bedroom_count: 1,
          budget_max: 1600,
          move_in_date: null,
          move_in_month: null,
          move_in_year: null,
          pets_required: "unknown",
        },
        now: FIXED_DEC,
      }
    );
    expect(res.gated).toBe(false);
    expect(res.provisional).toBe(true);
    expect(res.search).not.toBeNull();
    expect(res.matches.length).toBeGreaterThan(0);
    expect(res.missingRequiredFields).toEqual([
      "move_in_month",
      "move_in_year",
      "pets_required",
    ]);
  });

  it("keeps parking outside collapsed sections and enforces parking_required as a hard filter", async () => {
    const renterHtml = renderToStaticMarkup(
      <RenterPreferencesForm criteria={completeCriteria} onSearch={() => {}} />
    );
    const detailsIdx = renterHtml.indexOf("<details");
    const renterParkingIdx = renterHtml.indexOf("Parking");
    expect(detailsIdx).toBeGreaterThan(-1);
    expect(renterParkingIdx).toBeGreaterThan(-1);
    expect(renterParkingIdx).toBeLessThan(detailsIdx);

    const workspaceHtml = renderToStaticMarkup(
      <AiSearchWorkspace clients={[]} recentSearches={[]} />
    );
    expect(workspaceHtml).toContain("Parking Requirement");
    expect(workspaceHtml).toContain("Parking required (hard filter)");
    expect(workspaceHtml).toContain("Show commute, baths &amp; amenity filters");
    expect(workspaceHtml).not.toContain('id="ai_commute"');

    const catalog = await searchProperties(completeCriteria, {
      authUserId: agentAuthUserId,
    });
    expect(catalog.length).toBeGreaterThanOrEqual(2);
    const baseProp = catalog[0];

    const noParkingProp = {
      ...baseProp,
      id: `${baseProp.id}-nopark`,
      property_name: "Street Only Lofts",
      parking_information: "Street parking only",
    };
    const withParkingProp = {
      ...baseProp,
      id: `${baseProp.id}-park`,
      property_name: "Garage Included Lofts",
      parking_information: "Covered parking garage included",
    };

    const strictResults = evaluateDeterministicMatches(
      { ...completeCriteria, parking_required: true },
      [noParkingProp, withParkingProp]
    );
    const strictNoPark = strictResults.find((m) => m.property_id === noParkingProp.id);
    const strictWithPark = strictResults.find((m) => m.property_id === withParkingProp.id);
    expect(strictNoPark?.hard_requirement_passed).toBe(false);
    expect(strictWithPark?.hard_requirement_passed).toBe(true);

    const optionalResults = evaluateDeterministicMatches(
      { ...completeCriteria, parking_required: false },
      [noParkingProp, withParkingProp]
    );
    expect(
      optionalResults.find((m) => m.property_id === noParkingProp.id)
        ?.hard_requirement_passed
    ).toBe(true);
  });

  it("renders T3 UI and forces provisional search when pets_required provenance has source_span: null", async () => {
    process.env.OPENAI_API_KEY = "sk-test-t3";
    resetOpenAiClientForTests();
    openAiState.create.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              preferred_cities: ["Dallas"],
              bedroom_count: 2,
              budget_max: 1800,
              move_in_date: "June 2027",
              move_in_month: 6,
              move_in_year: 2027,
              pets_required: "dog",
            }),
          },
        },
      ],
    });

    const res = await extractRenterPreferences(
      "2br in Dallas under $1,800 for June 2027, dog-friendly",
      undefined,
      undefined,
      { now: FIXED_DEC }
    );
    expect(res.provider).toBe("openai");
    expect(res.preferences.pets_required).toBe("unknown");
    expect(res.preferences.field_provenance?.pets_required).toEqual({
      source_span: null,
      confidence: 0,
      method: "default",
    });

    expect(() =>
      renderToStaticMarkup(
        <RenterPreferencesForm criteria={res.preferences} onSearch={() => {}} />
      )
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <AiSearchWorkspace
          clients={[]}
          recentSearches={[]}
          initialCriteria={res.preferences}
        />
      )
    ).not.toThrow();

    const bannerHtml = renderToStaticMarkup(
      <ProvisionalMatchBanner
        missingFields={getMissingRequiredFields(res.preferences)}
      />
    );
    expect(bannerHtml).toContain("Provisional \u2014 missing: pets");

    const forced = await executeAndPersistAgentSearch(
      agentAuthUserId,
      agentProfileId,
      {
        criteriaOverrides: res.preferences,
        forceMatch: true,
        now: FIXED_DEC,
      }
    );
    expect(forced.provisional).toBe(true);
    expect(forced.missingRequiredFields).toEqual(["pets_required"]);
  });
});
