import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SOFT_BUDGET_CAP } from "@/lib/config/budget";
import {
  extractRenterPreferences,
  type AiProviderMode,
  type ChatHistoryItem,
} from "@/lib/services/ai-locator";
import {
  extractedPreferencesSchema,
  petsRequiredSchema,
} from "@/lib/validations/schemas";
import type { ExtractedSearchCriteria } from "@/types/domain";

export const DEFAULT_HARD_THRESHOLD = 0.9;
export const DEFAULT_CONCURRENCY = 4;

export const HARD_FIELD_GROUPS = {
  budget: ["budget_min", "budget_max", "budget_soft", "budget_basis"],
  beds: ["bedroom_count"],
  move_window: ["move_in_month", "move_in_year", "move_in_flexible"],
  pets: ["pets_required"],
} as const;

export type HardFieldGroup = keyof typeof HARD_FIELD_GROUPS;

export const HARD_EVAL_FIELDS = [
  "budget_min",
  "budget_max",
  "budget_soft",
  "budget_basis",
  "bedroom_count",
  "move_in_month",
  "move_in_year",
  "move_in_flexible",
  "pets_required",
] as const;

export const SOFT_EVAL_FIELDS = [
  "preferred_cities",
  "preferred_neighborhoods",
  "bathroom_count",
  "parking_required",
  "amenities",
  "commute_destination",
  "maximum_commute_minutes",
] as const;

export const ALL_EVAL_FIELDS = [
  ...HARD_EVAL_FIELDS,
  ...SOFT_EVAL_FIELDS,
] as const;

export type HardEvalField = (typeof HARD_EVAL_FIELDS)[number];
export type SoftEvalField = (typeof SOFT_EVAL_FIELDS)[number];
export type EvalField = (typeof ALL_EVAL_FIELDS)[number];

const STRING_ARRAY_FIELDS = new Set<EvalField>([
  "preferred_cities",
  "preferred_neighborhoods",
  "amenities",
]);

const NULLABLE_STRING_FIELDS = new Set<EvalField>(["commute_destination"]);

const HARD_FIELD_TO_GROUP = new Map<EvalField, HardFieldGroup>();
for (const [group, fields] of Object.entries(HARD_FIELD_GROUPS) as Array<
  [HardFieldGroup, readonly EvalField[]]
>) {
  for (const field of fields) {
    HARD_FIELD_TO_GROUP.set(field, group);
  }
}

export const SKIPPED_MISSING_KEY_REASON =
  "OPENAI_API_KEY is not set. eval:intake requires the live OpenAI model path and will not silently score deterministic-fallback output. Set OPENAI_API_KEY and re-run.";

export const intakeExpectedSchema = z
  .object({
    budget_min: z.number().int().min(0).max(50000).nullable().optional(),
    budget_max: z.number().int().min(0).max(50000).nullable().optional(),
    budget_basis: z.enum(["base_rent", "total_monthly", "unknown"]).optional(),
    budget_soft: z
      .number()
      .min(0)
      .max(50000 + SOFT_BUDGET_CAP)
      .nullable()
      .optional(),
    bedroom_count: z.number().min(0).max(10).nullable().optional(),
    move_in_month: z.number().int().min(1).max(12).nullable().optional(),
    move_in_year: z.number().int().min(1900).max(2100).nullable().optional(),
    move_in_flexible: z.boolean().optional(),
    pets_required: petsRequiredSchema.optional(),
    preferred_cities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    preferred_neighborhoods: z
      .array(z.string().trim().min(1).max(80))
      .max(20)
      .optional(),
    bathroom_count: z.number().min(0).max(10).nullable().optional(),
    parking_required: z.boolean().nullable().optional(),
    amenities: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    commute_destination: z.string().max(200).nullable().optional(),
    maximum_commute_minutes: z
      .number()
      .int()
      .positive()
      .max(180)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Fixture expected object must contain at least one field.",
  });

export type IntakeExpected = z.infer<typeof intakeExpectedSchema>;

export const intakeHistoryItemSchema = z
  .object({
    role: z.enum(["renter", "assistant"]),
    content: z.string().max(3000),
  })
  .strict();

export const intakeFixtureSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{1,80}$/, "Fixture id must be lowercase alphanumeric/hyphens."),
    utterance: z.string().trim().min(1).max(4000),
    expected: intakeExpectedSchema,
    notes: z.string().trim().min(1).max(1000),
    existing_criteria: extractedPreferencesSchema.partial().optional(),
    history: z.array(intakeHistoryItemSchema).max(20).optional(),
    reference_date: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export type IntakeFixture = z.infer<typeof intakeFixtureSchema>;

export interface LoadedIntakeFixture {
  fileName: string;
  fixture: IntakeFixture;
}

export interface FieldDiffResult {
  field: EvalField;
  tier: "hard" | "soft";
  hardGroup: HardFieldGroup | null;
  expected: unknown;
  actual: unknown;
  passed: boolean;
}

export interface CaseEvalResult {
  id: string;
  notes: string;
  provider: AiProviderMode | "error";
  fallbackDetected: boolean;
  error: string | null;
  passedAll: boolean;
  diffs: FieldDiffResult[];
  actual: Partial<ExtractedSearchCriteria> | null;
}

export interface FieldPassStat {
  field: EvalField;
  tier: "hard" | "soft";
  hardGroup: HardFieldGroup | null;
  passed: number;
  failed: number;
  total: number;
  passRate: number;
}

export interface HardGroupPassStat {
  group: HardFieldGroup;
  fields: readonly EvalField[];
  passed: number;
  failed: number;
  total: number;
  passRate: number;
}

export interface IntakeEvalSummary {
  totalCases: number;
  exactCasePasses: number;
  caseExactPassRate: number;
  hardPassed: number;
  hardTotal: number;
  hardScore: number;
  allPassed: number;
  allTotal: number;
  overallScore: number;
  fallbackCount: number;
  errorCount: number;
}

export interface IntakeEvalResult {
  skipped: boolean;
  skipReason: string | null;
  timestamp: string;
  model: string;
  threshold: number;
  passedThreshold: boolean;
  exitCode: number;
  summary: IntakeEvalSummary;
  hardGroups: HardGroupPassStat[];
  perField: FieldPassStat[];
  cases: CaseEvalResult[];
  resultsPath: string | null;
}

export type IntakeExtractorFn = (
  conversationInput: string,
  existingCriteria?: Partial<ExtractedSearchCriteria>,
  history?: ChatHistoryItem[],
  options?: { now?: Date }
) => Promise<{
  preferences: ExtractedSearchCriteria;
  provider: AiProviderMode;
}>;

export interface RunIntakeEvalOptions {
  fixturesDir?: string;
  resultsDir?: string;
  threshold?: number;
  concurrency?: number;
  caseFilter?: string;
  writeResults?: boolean;
  requireApiKey?: boolean;
  extractor?: IntakeExtractorFn;
}

function getDefaultFixturesDir(): string {
  return path.resolve(process.cwd(), "fixtures/intake");
}

function getDefaultResultsDir(): string {
  return path.resolve(process.cwd(), "eval-results");
}

function normalizeStringSet(val: unknown): string[] | null {
  if (!Array.isArray(val)) return null;
  const unique = new Set<string>();
  for (const item of val) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().toLowerCase();
    if (cleaned) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique).sort();
}

function normalizeNullableString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val !== "string") return String(val).trim().toLowerCase() || null;
  const cleaned = val.trim().toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

function fieldValuesMatch(
  field: EvalField,
  expected: unknown,
  actual: unknown
): boolean {
  if (STRING_ARRAY_FIELDS.has(field)) {
    const expSet = normalizeStringSet(expected);
    const actSet = normalizeStringSet(actual);
    if (!expSet || !actSet || expSet.length !== actSet.length) {
      return false;
    }
    return expSet.every((item, idx) => item === actSet[idx]);
  }

  if (NULLABLE_STRING_FIELDS.has(field)) {
    return normalizeNullableString(expected) === normalizeNullableString(actual);
  }

  const normalizedActual = actual === undefined ? null : actual;
  return normalizedActual === expected;
}

export function loadIntakeFixtures(
  fixturesDir: string = getDefaultFixturesDir()
): LoadedIntakeFixture[] {
  if (!fs.existsSync(fixturesDir)) {
    throw new Error(`Intake fixtures directory not found: ${fixturesDir}`);
  }

  const fileNames = fs
    .readdirSync(fixturesDir)
    .filter((name) => name.endsWith(".json"))
    .sort();

  if (fileNames.length === 0) {
    throw new Error(`No JSON fixture files found in ${fixturesDir}`);
  }

  const seenIds = new Set<string>();
  const loaded: LoadedIntakeFixture[] = [];

  for (const fileName of fileNames) {
    const fullPath = path.join(fixturesDir, fileName);
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    } catch (err) {
      throw new Error(
        `Failed to parse fixture JSON ${fileName}: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    const parsed = intakeFixtureSchema.safeParse(raw);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      throw new Error(`Invalid intake fixture ${fileName}: ${detail}`);
    }

    if (seenIds.has(parsed.data.id)) {
      throw new Error(`Duplicate intake fixture id "${parsed.data.id}" in ${fileName}`);
    }
    seenIds.add(parsed.data.id);

    loaded.push({ fileName, fixture: parsed.data });
  }

  return loaded;
}

export function diffFixtureCriteria(
  expected: IntakeExpected,
  actual: Partial<ExtractedSearchCriteria> | null
): FieldDiffResult[] {
  const diffs: FieldDiffResult[] = [];
  for (const field of ALL_EVAL_FIELDS) {
    const expectedVal = expected[field];
    if (expectedVal === undefined) continue;

    const actualRaw = actual ? actual[field] : null;
    const actualVal = actualRaw === undefined ? null : actualRaw;
    const hardGroup = HARD_FIELD_TO_GROUP.get(field) ?? null;

    diffs.push({
      field,
      tier: hardGroup ? "hard" : "soft",
      hardGroup,
      expected: expectedVal,
      actual: actualVal,
      passed: actual !== null && fieldValuesMatch(field, expectedVal, actualVal),
    });
  }
  return diffs;
}

function emptySummary(): IntakeEvalSummary {
  return {
    totalCases: 0,
    exactCasePasses: 0,
    caseExactPassRate: 0,
    hardPassed: 0,
    hardTotal: 0,
    hardScore: 0,
    allPassed: 0,
    allTotal: 0,
    overallScore: 0,
    fallbackCount: 0,
    errorCount: 0,
  };
}

function buildResultsFileName(timestamp: string): string {
  return `intake-eval-${timestamp.replace(/[:.]/g, "-")}.json`;
}

export async function runIntakeEval(
  options: RunIntakeEvalOptions = {}
): Promise<IntakeEvalResult> {
  const threshold = options.threshold ?? DEFAULT_HARD_THRESHOLD;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error(`Invalid threshold "${threshold}". Expected a number between 0 and 1.`);
  }

  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
    throw new Error(
      `Invalid concurrency "${concurrency}". Expected an integer between 1 and 10.`
    );
  }

  const timestamp = new Date().toISOString();
  const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  const requireApiKey = options.requireApiKey ?? true;

  if (requireApiKey && !process.env.OPENAI_API_KEY?.trim()) {
    return {
      skipped: true,
      skipReason: SKIPPED_MISSING_KEY_REASON,
      timestamp,
      model,
      threshold,
      passedThreshold: false,
      exitCode: 1,
      summary: emptySummary(),
      hardGroups: [],
      perField: [],
      cases: [],
      resultsPath: null,
    };
  }

  const loaded = loadIntakeFixtures(options.fixturesDir ?? getDefaultFixturesDir());
  const filterText = options.caseFilter?.trim().toLowerCase();
  const selected = filterText
    ? loaded.filter((entry) => entry.fixture.id.toLowerCase().includes(filterText))
    : loaded;

  if (selected.length === 0) {
    throw new Error(`No intake fixtures matched case filter "${options.caseFilter}".`);
  }

  const extractor = options.extractor ?? extractRenterPreferences;
  const cases = new Array<CaseEvalResult>(selected.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= selected.length) return;

      const { fixture } = selected[idx];
      try {
        const result = await extractor(
          fixture.utterance,
          fixture.existing_criteria,
          fixture.history,
          fixture.reference_date ? { now: new Date(fixture.reference_date) } : undefined
        );

        const rawDiffs = diffFixtureCriteria(fixture.expected, result.preferences);
        if (result.provider !== "openai") {
          cases[idx] = {
            id: fixture.id,
            notes: fixture.notes,
            provider: result.provider,
            fallbackDetected: true,
            error:
              "Extractor fell back to deterministic-fallback instead of live openai model path",
            passedAll: false,
            diffs: rawDiffs.map((d) => ({ ...d, passed: false })),
            actual: result.preferences,
          };
          continue;
        }

        cases[idx] = {
          id: fixture.id,
          notes: fixture.notes,
          provider: result.provider,
          fallbackDetected: false,
          error: null,
          passedAll: rawDiffs.every((d) => d.passed),
          diffs: rawDiffs,
          actual: result.preferences,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const failedDiffs = diffFixtureCriteria(fixture.expected, null).map((d) => ({
          ...d,
          passed: false,
        }));
        cases[idx] = {
          id: fixture.id,
          notes: fixture.notes,
          provider: "error",
          fallbackDetected: false,
          error: message,
          passedAll: false,
          diffs: failedDiffs,
          actual: null,
        };
      }
    }
  }

  const workerCount = Math.min(concurrency, selected.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const fieldStatsMap = new Map<EvalField, { passed: number; failed: number }>();
  let hardPassed = 0;
  let hardTotal = 0;
  let allPassed = 0;
  let allTotal = 0;
  let exactCasePasses = 0;
  let fallbackCount = 0;
  let errorCount = 0;

  for (const item of cases) {
    if (item.fallbackDetected) fallbackCount += 1;
    if (item.provider === "error") errorCount += 1;
    if (item.passedAll) exactCasePasses += 1;

    for (const diff of item.diffs) {
      const current = fieldStatsMap.get(diff.field) ?? { passed: 0, failed: 0 };
      if (diff.passed) {
        current.passed += 1;
        allPassed += 1;
        if (diff.tier === "hard") hardPassed += 1;
      } else {
        current.failed += 1;
      }
      fieldStatsMap.set(diff.field, current);
      allTotal += 1;
      if (diff.tier === "hard") hardTotal += 1;
    }
  }

  const perField: FieldPassStat[] = [];
  for (const field of ALL_EVAL_FIELDS) {
    const counts = fieldStatsMap.get(field);
    if (!counts) continue;
    const total = counts.passed + counts.failed;
    const hardGroup = HARD_FIELD_TO_GROUP.get(field) ?? null;
    perField.push({
      field,
      tier: hardGroup ? "hard" : "soft",
      hardGroup,
      passed: counts.passed,
      failed: counts.failed,
      total,
      passRate: total > 0 ? counts.passed / total : 0,
    });
  }

  const hardGroups: HardGroupPassStat[] = (
    Object.entries(HARD_FIELD_GROUPS) as Array<
      [HardFieldGroup, readonly EvalField[]]
    >
  ).map(([group, fields]) => {
    let passed = 0;
    let failed = 0;
    for (const field of fields) {
      const counts = fieldStatsMap.get(field);
      if (!counts) continue;
      passed += counts.passed;
      failed += counts.failed;
    }
    const total = passed + failed;
    return {
      group,
      fields,
      passed,
      failed,
      total,
      passRate: total > 0 ? passed / total : 0,
    };
  });

  const hardScore = hardTotal > 0 ? hardPassed / hardTotal : 0;
  const overallScore = allTotal > 0 ? allPassed / allTotal : 0;
  const caseExactPassRate = cases.length > 0 ? exactCasePasses / cases.length : 0;
  const passedThreshold =
    hardTotal > 0 && hardScore >= threshold && fallbackCount === 0 && errorCount === 0;
  const exitCode = passedThreshold ? 0 : 1;

  const summary: IntakeEvalSummary = {
    totalCases: cases.length,
    exactCasePasses,
    caseExactPassRate,
    hardPassed,
    hardTotal,
    hardScore,
    allPassed,
    allTotal,
    overallScore,
    fallbackCount,
    errorCount,
  };

  let resultsPath: string | null = null;
  if (options.writeResults !== false) {
    const resultsDir = options.resultsDir ?? getDefaultResultsDir();
    fs.mkdirSync(resultsDir, { recursive: true });
    resultsPath = path.resolve(resultsDir, buildResultsFileName(timestamp));
    fs.writeFileSync(
      resultsPath,
      JSON.stringify(
        {
          timestamp,
          model,
          threshold,
          passedThreshold,
          exitCode,
          summary,
          hardGroups,
          perField,
          cases,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
  }

  return {
    skipped: false,
    skipReason: null,
    timestamp,
    model,
    threshold,
    passedThreshold,
    exitCode,
    summary,
    hardGroups,
    perField,
    cases,
    resultsPath,
  };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatValue(val: unknown): string {
  return JSON.stringify(val);
}

export function formatEvalReport(result: IntakeEvalResult): string {
  if (result.skipped) {
    return `[eval:intake] SKIPPED: ${result.skipReason ?? SKIPPED_MISSING_KEY_REASON}`;
  }

  const lines: string[] = [];
  lines.push(
    `Intake eval report (${result.summary.totalCases} cases, model=${result.model}, threshold=${pct(result.threshold)}, timestamp=${result.timestamp})`
  );
  lines.push("");

  const fieldWidth = Math.max(
    "Field".length,
    ...result.perField.map((row) => row.field.length)
  );
  lines.push(
    `${"Field".padEnd(fieldWidth)} | Tier | Group       | Passed | Total | Pass Rate`
  );
  lines.push(
    `${"-".repeat(fieldWidth)}-+-${"-".repeat(4)}-+-${"-".repeat(11)}-+-${"-".repeat(6)}-+-${"-".repeat(5)}-+-${"-".repeat(9)}`
  );
  for (const row of result.perField) {
    lines.push(
      `${row.field.padEnd(fieldWidth)} | ${row.tier.padEnd(4)} | ${(row.hardGroup ?? "-").padEnd(11)} | ${String(row.passed).padStart(6)} | ${String(row.total).padStart(5)} | ${pct(row.passRate).padStart(9)}`
    );
  }

  lines.push("");
  lines.push("Hard-field groups:");
  for (const group of result.hardGroups) {
    lines.push(
      `  ${group.group.padEnd(11)} : ${pct(group.passRate).padStart(6)} (${group.passed}/${group.total})`
    );
  }

  lines.push("");
  const verdict = result.passedThreshold ? "PASS" : "FAIL";
  lines.push(
    `Hard fields score: ${pct(result.summary.hardScore)} (${result.summary.hardPassed}/${result.summary.hardTotal}) — threshold: ${pct(result.threshold)} [${verdict}]`
  );
  lines.push(
    `Overall score:     ${pct(result.summary.overallScore)} (${result.summary.allPassed}/${result.summary.allTotal})`
  );
  lines.push(
    `Exact case pass:   ${pct(result.summary.caseExactPassRate)} (${result.summary.exactCasePasses}/${result.summary.totalCases})`
  );

  if (result.summary.fallbackCount > 0 || result.summary.errorCount > 0) {
    lines.push(
      `Fallbacks: ${result.summary.fallbackCount} | Errors: ${result.summary.errorCount}`
    );
  }

  const failedCases = result.cases.filter((c) => !c.passedAll);
  if (failedCases.length > 0) {
    lines.push("");
    lines.push(`Failed cases (${failedCases.length}):`);
    for (const item of failedCases) {
      if (item.fallbackDetected || item.error) {
        lines.push(`  - ${item.id} [${item.provider}]: ${item.error}`);
      } else {
        lines.push(`  - ${item.id}:`);
      }
      for (const diff of item.diffs.filter((d) => !d.passed)) {
        lines.push(
          `      ${diff.field} (${diff.tier}): expected=${formatValue(diff.expected)} actual=${formatValue(diff.actual)}`
        );
      }
    }
  }

  if (result.resultsPath) {
    const rel = path.relative(process.cwd(), result.resultsPath);
    const displayPath = rel && !rel.startsWith("..") ? rel : result.resultsPath;
    lines.push("");
    lines.push(`Results written to: ${displayPath}`);
  }

  return lines.join("\n");
}
