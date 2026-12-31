import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const openAiState = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = { completions: { create: openAiState.create } };
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  notFound: () => {
    throw new Error("Not found");
  },
}));

import { POST as chatPost } from "@/app/api/concierge/[agentSlug]/chat/route";
import PublicAgentConciergePage from "@/app/search/[agentSlug]/page";
import {
  RenterConciergeExperience,
  type RenterInitialSession,
} from "@/components/concierge/renter-concierge-experience";
import { getPublicAgentBySlug, registerAgentAccount } from "@/lib/auth/service";
import { resetPgDatabaseForTests } from "@/lib/db";
import { loadIntakeFixtures, runIntakeEval } from "@/lib/eval/intake-eval";
import { emptyMatchCounts } from "@/lib/provenance";
import { createRenterSessionToken } from "@/lib/security/renter-session";
import {
  generateConciergeReply,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import {
  buildNoResultsMessage,
  formatPlaceList,
  resolveNoResultsMessage,
} from "@/lib/services/no-results-message";
import {
  citiesHaveRenterListings,
  renterChoice,
  renterMatchesWithCounts,
  type RenterChoice,
} from "@/lib/services/renter-choices";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { ExtractedSearchCriteria, PublicAgentProfile } from "@/types/domain";

const agentSlug = "no-results-test";
let requestNumber = 0;

function criteria(overrides: Partial<ExtractedSearchCriteria> = {}): ExtractedSearchCriteria {
  return extractedPreferencesSchema.parse({
    preferred_cities: ["Dallas"],
    budget_max: 1600,
    budget_basis: "base_rent",
    bedroom_count: 1,
    pets_required: "none",
    pet_requirements: "No pets",
    move_in_date: "February 2027",
    move_in_month: 2,
    move_in_year: 2027,
    ...overrides,
  });
}

describe("deterministic no-results messages and intake case 44", () => {
  let agent: PublicAgentProfile;

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", "no-results-test-only-secret-at-least-32-characters");
    vi.stubEnv("RENTER_SESSION_SECRET", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();
    await registerAgentAccount(
      {
        fullName: "Taylor Brooks",
        email: "taylor.noresults@dfwlocators.test",
        password: "StrongPassword123!",
        businessName: "Brooks DFW Locating",
        agentSlug,
      },
      { skipCookie: true }
    );
    agent = (await getPublicAgentBySlug(agentSlug))!;
  });

  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "");
    openAiState.create.mockReset();
    resetOpenAiClientForTests();
  });

  afterEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "");
    openAiState.create.mockReset();
    resetOpenAiClientForTests();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();
  });

  async function guided(input: ExtractedSearchCriteria) {
    requestNumber += 1;
    const response = await chatPost(
      new Request("http://localhost/api/concierge/" + agentSlug + "/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100." + requestNumber,
        },
        body: JSON.stringify({ mode: "guided", criteria: input }),
      }),
      { params: Promise.resolve({ agentSlug }) }
    );
    const data = await response.json();
    expect(response.status, JSON.stringify(data)).toBe(200);
    return data;
  }

  function render(
    input: ExtractedSearchCriteria,
    noResultsMessage: string | null,
    matches: RenterChoice[] = []
  ): string {
    return renderToStaticMarkup(
      <RenterConciergeExperience
        agent={agent}
        initialSession={{
          criteria: input,
          matches,
          matchCounts: emptyMatchCounts(),
          noResultsMessage,
          shortlistIds: [],
          showStretch: false,
          step: 1,
          resumeToken: "tok",
          resumeExpiresAt: "2027-01-06T12:00:00.000Z",
        }}
      />
    );
  }

  async function expectEmptyMessage(input: ExtractedSearchCriteria, expected: string) {
    const turn = await runPublicConciergeTurn({
      agentSlug,
      message: "Show me matches",
      currentCriteria: input,
    });
    expect(turn.gated).toBe(false);
    expect(turn.matches).toEqual([]);
    expect(turn.noResultsMessage).toBe(expected);
    expect(turn.assistantReply.startsWith(expected + " ")).toBe(true);

    const data = await guided(input);
    expect(data.matches).toEqual([]);
    expect(data.noResultsMessage).toBe(expected);

    const html = render(input, data.noResultsMessage);
    expect(html).toContain(">" + expected + "</h1>");
    expect(html).toContain("Send your preferences to Taylor for a personal search.");
    expect(html).not.toContain("No matching homes yet");
    return turn;
  }

  it("case 44 expects the fictional city as stated", async () => {
    const fixture = loadIntakeFixtures().find(
      (entry) => entry.fixture.id === "44-city-fictional"
    )!.fixture;
    expect(fixture.expected.preferred_cities).toEqual(["Dallastopia"]);

    // Offline check with the model output recorded by earlier live evaluations.
    vi.stubEnv("OPENAI_API_KEY", "sk-test-no-results");
    resetOpenAiClientForTests();
    openAiState.create.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              preferred_cities: ["Dallastopia"],
              preferred_neighborhoods: [],
              bedroom_count: 1,
            }),
          },
        },
      ],
    });
    const result = await runIntakeEval({
      caseFilter: "44-city-fictional",
      writeResults: false,
    });
    expect(result.cases).toHaveLength(1);
    expect(result.cases[0].provider).toBe("openai");
    expect(result.cases[0].diffs.filter((diff) => !diff.passed)).toEqual([]);
    expect(result.cases[0].passedAll).toBe(true);
  });

  it("says an unknown city has no listings yet", async () => {
    await expectEmptyMessage(
      criteria({ preferred_cities: ["Dallastopia"] }),
      "No listings in Dallastopia yet."
    );
  });

  it("names the budget and layout when a known city has no matches", async () => {
    await expectEmptyMessage(
      criteria({ budget_max: 500 }),
      "No listings in Dallas match your budget and layout yet."
    );
  });

  it("still counts a city as having listings when no floor plan fits the layout", async () => {
    const input = criteria({ preferred_cities: [" dallas "], budget_max: 3000, bedroom_count: 5 });
    const result = await renterMatchesWithCounts(input);
    expect(result.matches).toEqual([]);
    expect(result.matchCounts.evaluated_count).toBe(0);
    expect(await citiesHaveRenterListings(input.preferred_cities)).toBe(true);
    expect(await resolveNoResultsMessage(input)).toBe(
      "No listings in dallas match your budget and layout yet."
    );
  });

  it("does not count outdated inventory as a renter-visible listing", async () => {
    expect(await citiesHaveRenterListings(["Addison"])).toBe(false);
  });

  it("names every city without an Oxford comma", async () => {
    expect(formatPlaceList(["Dallas", "Plano", "Irving"])).toBe("Dallas, Plano and Irving");
    expect(formatPlaceList([" Dallas ", "", "dallas", "Plano"])).toBe("Dallas and Plano");

    await expectEmptyMessage(
      criteria({ preferred_cities: ["Dallastopia", "Nowhereville"] }),
      "No listings in Dallastopia and Nowhereville yet."
    );
    await expectEmptyMessage(
      criteria({ preferred_cities: ["Dallas", "Frisco", "Irving"], budget_max: 500 }),
      "No listings in Dallas, Frisco and Irving match your budget and layout yet."
    );
  });

  it("uses the criteria message for a mix of cities with and without listings", async () => {
    expect(
      await resolveNoResultsMessage(
        criteria({ preferred_cities: ["Dallas", "Dallastopia"], budget_max: 500 })
      )
    ).toBe("No listings in Dallas and Dallastopia match your budget and layout yet.");
  });

  it("names the searched neighborhoods or criteria when no city was given", async () => {
    await expectEmptyMessage(
      criteria({ preferred_cities: [], budget_max: 500 }),
      "No listings match your budget and layout yet."
    );
    expect(
      buildNoResultsMessage({
        cities: [],
        neighborhoods: ["Uptown", "Deep Ellum"],
        anyCityHasListings: false,
      })
    ).toBe("No listings in Uptown and Deep Ellum match your budget and layout yet.");
  });

  it("generates empty replies without calling a model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test-no-results");
    resetOpenAiClientForTests();
    openAiState.create.mockRejectedValue(new Error("Unexpected model call"));

    for (const input of [
      criteria({ preferred_cities: ["Dallastopia"] }),
      criteria({ budget_max: 500 }),
      criteria({ preferred_cities: [], budget_max: 500 }),
    ]) {
      const message = await resolveNoResultsMessage(input);
      const reply = await generateConciergeReply({
        agent: { full_name: agent.full_name, market_focus: agent.market_focus },
        message: "Show me matches",
        history: [],
        criteria: input,
        matches: [],
        followUpQuestions: [],
        noResultsMessage: message,
      });
      expect(reply.provider).toBe("deterministic-fallback");
      expect(reply.reply).toBe(
        message + " You can share your contact information so Taylor Brooks can check with leasing offices."
      );
      expect((await guided(input)).noResultsMessage).toBe(message);
    }
    expect(openAiState.create).not.toHaveBeenCalled();
  });

  it("rebuilds the message when a renter resumes an empty search", async () => {
    const input = criteria({ preferred_cities: ["Dallastopia"] });
    const session = await createRenterSessionToken({ agentSlug, criteria: input });
    expect(session).not.toBeNull();
    const element = (await PublicAgentConciergePage({
      params: Promise.resolve({ agentSlug }),
      searchParams: Promise.resolve({ session: session!.token }),
    })) as React.ReactElement<{ initialSession: RenterInitialSession }>;
    expect(element.props.initialSession.noResultsMessage).toBe(
      "No listings in Dallastopia yet."
    );
    expect(renderToStaticMarkup(element)).toContain(">No listings in Dallastopia yet.</h1>");
  });

  it("returns no empty message when there are matches and keeps the stretch-only state", async () => {
    const input = criteria({ budget_max: 3000 });
    const data = await guided(input);
    expect(data.matches.length).toBeGreaterThan(0);
    expect(data.noResultsMessage).toBeNull();

    const { matches } = await renterMatchesWithCounts(input);
    const turn = await runPublicConciergeTurn({
      agentSlug,
      message: "Show me matches",
      currentCriteria: input,
    });
    expect(turn.noResultsMessage).toBeNull();

    const choice = renterChoice(matches[0], input);
    const stretch = { ...choice, is_stretch: true };
    const html = render(input, null, [stretch]);
    expect(html).toContain(">No matching homes yet</h1>");
    expect(render(input, "No listings in Dallas match your budget and layout yet.", [stretch]))
      .not.toContain("No listings in Dallas match your budget and layout yet.");
    expect(render(input, null, [choice])).toContain(">Which homes stand out?</h1>");
  });
});
