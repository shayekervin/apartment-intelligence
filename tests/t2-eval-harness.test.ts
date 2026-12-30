import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { computeSoftBudget } from "@/lib/config/budget";
import {
  DEFAULT_HARD_THRESHOLD,
  HARD_FIELD_GROUPS,
  formatEvalReport,
  intakeFixtureSchema,
  loadIntakeFixtures,
  runIntakeEval,
  type IntakeExpected,
  type IntakeExtractorFn,
} from "@/lib/eval/intake-eval";
import {
  getOpenAiClient,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import type { ExtractedSearchCriteria } from "@/types/domain";
import { parseEvalCliArgs } from "../scripts/eval-intake";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildCriteriaFromExpected(
  expected: IntakeExpected
): ExtractedSearchCriteria {
  return extractedPreferencesSchema.parse({
    preferred_cities: expected.preferred_cities ?? [],
    preferred_neighborhoods: expected.preferred_neighborhoods ?? [],
    commute_destination: expected.commute_destination ?? null,
    maximum_commute_minutes: expected.maximum_commute_minutes ?? null,
    budget_min: expected.budget_min ?? null,
    budget_max: expected.budget_max ?? null,
    budget_basis: expected.budget_basis ?? "unknown",
    budget_soft: expected.budget_soft ?? null,
    bedroom_count: expected.bedroom_count ?? null,
    bathroom_count: expected.bathroom_count ?? null,
    amenities: expected.amenities ?? [],
    pet_requirements: null,
    pets_required: expected.pets_required ?? "unknown",
    parking_requirements: null,
    parking_required: expected.parking_required ?? null,
    lifestyle_preferences: null,
    move_in_date: null,
    move_in_month: expected.move_in_month ?? null,
    move_in_year: expected.move_in_year ?? null,
    move_in_flexible: expected.move_in_flexible ?? false,
    additional_requirements: null,
    field_provenance: {},
  });
}

function mockChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-t2-test",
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

describe("T2 intake eval harness and messy-input fixtures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  afterAll(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("fixtures/intake/ integrity", () => {
    it("loads 41 valid, uniquely identified cases covering all required categories and edge cases", () => {
      const loaded = loadIntakeFixtures();
      expect(loaded).toHaveLength(41);

      const ids = new Set<string>();
      const categories = new Set<string>();
      const petsValues = new Set<string>();
      const allUtterances: string[] = [];

      for (const { fileName, fixture } of loaded) {
        expect(fileName).toBe(`${fixture.id}.json`);
        expect(() => intakeFixtureSchema.parse(fixture)).not.toThrow();
        expect(ids.has(fixture.id)).toBe(false);
        ids.add(fixture.id);

        const categoryMatch = fixture.notes.match(/^Category:\s*([a-z-]+)\./i);
        expect(categoryMatch, fixture.id).not.toBeNull();
        categories.add(categoryMatch![1].toLowerCase());

        allUtterances.push(fixture.utterance.toLowerCase());

        if (fixture.expected.pets_required !== undefined) {
          petsValues.add(fixture.expected.pets_required);
        }

        if (
          fixture.expected.budget_soft !== undefined &&
          fixture.expected.budget_soft !== null
        ) {
          expect(fixture.expected.budget_max, fixture.id).toBeTypeOf("number");
          expect(fixture.expected.budget_soft, fixture.id).toBe(
            computeSoftBudget(fixture.expected.budget_max!)
          );
        }

        if (
          fixture.expected.budget_min !== undefined &&
          fixture.expected.budget_min !== null
        ) {
          expect(fixture.expected.budget_max, fixture.id).toBeTypeOf("number");
          expect(fixture.expected.budget_soft, fixture.id).toBeNull();
        }
      }

      const joinedUtterances = allUtterances.join("\n");
      expect(joinedUtterances).toContain("15 hundo");
      expect(joinedUtterances).toContain("1.5k");
      expect(joinedUtterances).toContain("no pets");
      expect(joinedUtterances).toContain("allergic to cats");

      expect(categories).toEqual(
        new Set([
          "typos",
          "currency-words",
          "ranges",
          "contradictions",
          "mid-thread-budget-change",
          "missing-fields",
          "non-english-fragments",
          "firm-vs-soft-budget",
          "pet-phrasing",
        ])
      );

      expect(petsValues).toEqual(
        new Set(["none", "dog", "cat", "other", "unknown"])
      );
    });

    it("ignores eval-results/ in .gitignore", () => {
      const gitignore = fs.readFileSync(
        path.resolve(process.cwd(), ".gitignore"),
        "utf8"
      );
      expect(gitignore).toMatch(/^eval-results\/?$/m);
    });
  });

  describe("live-model enforcement when OPENAI_API_KEY is missing or falls back", () => {
    it("skips cleanly with exitCode 1 and writes no results when OPENAI_API_KEY is unset", async () => {
      vi.stubEnv("OPENAI_API_KEY", "");
      resetOpenAiClientForTests();
      const resultsDir = makeTempDir("pai-t2-skip-");
      const extractor = vi.fn<IntakeExtractorFn>();

      const result = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor,
      });

      expect(result.skipped).toBe(true);
      expect(result.exitCode).toBe(1);
      expect(result.passedThreshold).toBe(false);
      expect(result.resultsPath).toBeNull();
      expect(result.skipReason).toMatch(/OPENAI_API_KEY/i);
      expect(result.skipReason).toMatch(/deterministic-fallback/i);
      expect(extractor).not.toHaveBeenCalled();
      expect(fs.readdirSync(resultsDir)).toEqual([]);

      const report = formatEvalReport(result);
      expect(report).toContain("SKIPPED");
      expect(report).toContain("OPENAI_API_KEY");
    });

    it("exits non-zero from the CLI when OPENAI_API_KEY is absent", () => {
      const resultsDir = makeTempDir("pai-t2-cli-skip-");
      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanEnv.OPENAI_API_KEY;

      const proc = spawnSync(
        "pnpm",
        ["exec", "tsx", "scripts/eval-intake.ts", "--results-dir", resultsDir],
        {
          cwd: process.cwd(),
          env: cleanEnv,
          encoding: "utf8",
          timeout: 30_000,
        }
      );

      expect(proc.status).toBe(1);
      expect(proc.stderr).toContain("SKIPPED");
      expect(proc.stderr).toContain("OPENAI_API_KEY");
      expect(proc.stderr).toContain("deterministic-fallback");
      expect(fs.readdirSync(resultsDir)).toEqual([]);
    });

    it("never silently scores deterministic-fallback output as passing", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-test-t2-fallback");
      const loaded = loadIntakeFixtures();
      const byUtterance = new Map(
        loaded.map(({ fixture }) => [fixture.utterance, fixture.expected])
      );
      const resultsDir = makeTempDir("pai-t2-fallback-");

      const fallbackExtractor: IntakeExtractorFn = async (utterance) => ({
        preferences: buildCriteriaFromExpected(byUtterance.get(utterance)!),
        provider: "deterministic-fallback",
      });

      const result = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor: fallbackExtractor,
      });

      expect(result.skipped).toBe(false);
      expect(result.summary.fallbackCount).toBe(41);
      expect(result.summary.hardScore).toBe(0);
      expect(result.summary.overallScore).toBe(0);
      expect(result.passedThreshold).toBe(false);
      expect(result.exitCode).toBe(1);

      const report = formatEvalReport(result);
      expect(report).toContain("Fallbacks: 41");
      expect(report).toContain("FAIL");
    });
  });

  describe("live extractor wiring, scoring, threshold, and reporting", () => {
    it("exercises the real extractRenterPreferences OpenAI path when OPENAI_API_KEY is set", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-test-t2-live");
      resetOpenAiClientForTests();
      const client = getOpenAiClient();
      if (!client) throw new Error("Expected OpenAI client to initialize");

      const fetchSpy = vi
        .spyOn(client as unknown as { fetch: typeof fetch }, "fetch")
        .mockImplementation(async () =>
          mockChatCompletionResponse(
            JSON.stringify({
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
              move_in_date: "2027-05-01",
              move_in_month: 5,
              move_in_year: 2027,
              move_in_flexible: false,
              additional_requirements: null,
              field_provenance: {},
            })
          )
        );

      const resultsDir = makeTempDir("pai-t2-live-");
      const result = await runIntakeEval({
        caseFilter: "32-budget-firm-cant-go-over",
        resultsDir,
        requireApiKey: true,
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(result.skipped).toBe(false);
      expect(result.summary.totalCases).toBe(1);
      expect(result.summary.fallbackCount).toBe(0);
      expect(result.summary.errorCount).toBe(0);
      expect(result.summary.hardScore).toBe(1);
      expect(result.passedThreshold).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.cases[0]?.provider).toBe("openai");
      expect(result.resultsPath).not.toBeNull();
      expect(fs.existsSync(result.resultsPath!)).toBe(true);
      expect(path.basename(result.resultsPath!)).toMatch(
        /^intake-eval-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/
      );
    });

    it("drops hard score below threshold on a deliberately broken extractor and prints per-field table", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-test-t2-broken");
      const resultsDir = makeTempDir("pai-t2-broken-");

      const brokenExtractor: IntakeExtractorFn = async () => ({
        preferences: extractedPreferencesSchema.parse({
          budget_max: 9999,
          bedroom_count: 9,
          pets_required: "unknown",
        }),
        provider: "openai",
      });

      const result = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor: brokenExtractor,
      });

      expect(result.skipped).toBe(false);
      expect(result.summary.hardScore).toBeLessThan(DEFAULT_HARD_THRESHOLD);
      expect(result.passedThreshold).toBe(false);
      expect(result.exitCode).toBe(1);
      expect(result.hardGroups.map((g) => g.group)).toEqual(
        Object.keys(HARD_FIELD_GROUPS)
      );

      const report = formatEvalReport(result);
      expect(report).toContain("Field");
      expect(report).toContain("Pass Rate");
      expect(report).toContain("Hard-field groups:");
      expect(report).toContain("Hard fields score:");
      expect(report).toContain("Overall score:");
      expect(report).toContain("FAIL");
      expect(report).toContain("Failed cases");
    });

    it("passes with 100% score on matching extractor and writes readable JSON results", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-test-t2-pass");
      const loaded = loadIntakeFixtures();
      const byUtterance = new Map(
        loaded.map(({ fixture }) => [fixture.utterance, fixture.expected])
      );
      const resultsDir = makeTempDir("pai-t2-pass-");

      const perfectExtractor: IntakeExtractorFn = async (utterance) => ({
        preferences: buildCriteriaFromExpected(byUtterance.get(utterance)!),
        provider: "openai",
      });

      const result = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor: perfectExtractor,
      });

      expect(result.summary.hardScore).toBe(1);
      expect(result.summary.overallScore).toBe(1);
      expect(result.summary.exactCasePasses).toBe(41);
      expect(result.passedThreshold).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.resultsPath).not.toBeNull();

      const written = JSON.parse(
        fs.readFileSync(result.resultsPath!, "utf8")
      ) as {
        summary: { totalCases: number; hardScore: number };
        perField: Array<{ field: string; passRate: number }>;
        cases: Array<{ id: string }>;
      };
      expect(written.summary.totalCases).toBe(41);
      expect(written.summary.hardScore).toBe(1);
      expect(written.cases).toHaveLength(41);
      expect(written.perField.every((row) => row.passRate === 1)).toBe(true);

      const report = formatEvalReport(result);
      expect(report).toContain("PASS");
      expect(report).toContain("100.0%");
    });

    it("respects configurable threshold for pass/fail gating", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-test-t2-threshold");
      const loaded = loadIntakeFixtures();
      const byUtterance = new Map(
        loaded.map(({ fixture }) => [fixture.utterance, fixture])
      );
      const resultsDir = makeTempDir("pai-t2-threshold-");

      // Break bedroom_count on 10 of 41 cases -> ~96% hard overall? Let's break hard fields on 10 cases (~85% hard accuracy).
      const partialIds = new Set(
        loaded.slice(0, 10).map((entry) => entry.fixture.id)
      );
      const partialExtractor: IntakeExtractorFn = async (utterance) => {
        const fixture = byUtterance.get(utterance)!;
        const prefs = buildCriteriaFromExpected(fixture.expected);
        if (partialIds.has(fixture.id)) {
          prefs.budget_max = 9999;
          prefs.bedroom_count = 9;
          prefs.pets_required = "unknown";
        }
        return { preferences: prefs, provider: "openai" };
      };

      const defaultRun = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor: partialExtractor,
        threshold: 0.9,
      });
      expect(defaultRun.summary.hardScore).toBeGreaterThan(0.8);
      expect(defaultRun.summary.hardScore).toBeLessThan(0.9);
      expect(defaultRun.passedThreshold).toBe(false);
      expect(defaultRun.exitCode).toBe(1);

      const relaxedRun = await runIntakeEval({
        requireApiKey: true,
        resultsDir,
        extractor: partialExtractor,
        threshold: 0.8,
      });
      expect(relaxedRun.passedThreshold).toBe(true);
      expect(relaxedRun.exitCode).toBe(0);
    });
  });

  describe("CLI argument parsing", () => {
    it("parses flags and EVAL_INTAKE_THRESHOLD, and rejects invalid values", () => {
      vi.stubEnv("EVAL_INTAKE_THRESHOLD", "");
      expect(parseEvalCliArgs([])).toEqual({
        threshold: DEFAULT_HARD_THRESHOLD,
        concurrency: 4,
        caseFilter: undefined,
        fixturesDir: undefined,
        resultsDir: undefined,
      });

      vi.stubEnv("EVAL_INTAKE_THRESHOLD", "0.85");
      expect(parseEvalCliArgs([]).threshold).toBe(0.85);

      expect(
        parseEvalCliArgs([
          "--threshold",
          "0.95",
          "--concurrency=2",
          "--case",
          "typo",
        ])
      ).toMatchObject({
        threshold: 0.95,
        concurrency: 2,
        caseFilter: "typo",
      });

      expect(() => parseEvalCliArgs(["--threshold", "-0.1"])).toThrow(/threshold/i);
      expect(() => parseEvalCliArgs(["--threshold", "1.5"])).toThrow(/threshold/i);
      expect(() => parseEvalCliArgs(["--threshold", "abc"])).toThrow(/threshold/i);
      expect(() => parseEvalCliArgs(["--concurrency", "0"])).toThrow(/concurrency/i);
      expect(() => parseEvalCliArgs(["--concurrency", "11"])).toThrow(/concurrency/i);
      expect(() => parseEvalCliArgs(["--concurrency", "2.5"])).toThrow(/concurrency/i);
      expect(() => parseEvalCliArgs(["--unknown"])).toThrow(/unknown flag/i);
    });
  });
});
