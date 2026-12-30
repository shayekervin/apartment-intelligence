import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_HARD_THRESHOLD,
  formatEvalReport,
  runIntakeEval,
} from "../src/lib/eval/intake-eval";

export interface EvalCliArgs {
  threshold: number;
  concurrency: number;
  caseFilter?: string;
  fixturesDir?: string;
  resultsDir?: string;
}

function readFlagValue(argv: string[], idx: number, flag: string): {
  value: string;
  consumed: number;
} {
  const token = argv[idx];
  const eqIdx = token.indexOf("=");
  if (eqIdx !== -1) {
    const value = token.slice(eqIdx + 1);
    if (!value) {
      throw new Error(`Missing value for flag ${flag}.`);
    }
    return { value, consumed: 0 };
  }
  const next = argv[idx + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error(`Missing value for flag ${flag}.`);
  }
  return { value: next, consumed: 1 };
}

function parseThreshold(raw: string, source: string): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`Invalid ${source} value "${raw}". Expected a number between 0 and 1.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error(`Invalid ${source} value "${raw}". Expected a number between 0 and 1.`);
  }
  return num;
}

function parseConcurrency(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid --concurrency value "${raw}". Expected an integer between 1 and 10.`);
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 10) {
    throw new Error(`Invalid --concurrency value "${raw}". Expected an integer between 1 and 10.`);
  }
  return num;
}

export function parseEvalCliArgs(argv: string[]): EvalCliArgs {
  const envThreshold = process.env.EVAL_INTAKE_THRESHOLD?.trim();
  let threshold = envThreshold
    ? parseThreshold(envThreshold, "EVAL_INTAKE_THRESHOLD")
    : DEFAULT_HARD_THRESHOLD;
  let concurrency = DEFAULT_CONCURRENCY;
  let caseFilter: string | undefined;
  let fixturesDir: string | undefined;
  let resultsDir: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--threshold" || token.startsWith("--threshold=")) {
      const { value, consumed } = readFlagValue(argv, i, "--threshold");
      threshold = parseThreshold(value, "--threshold");
      i += consumed;
    } else if (token === "--concurrency" || token.startsWith("--concurrency=")) {
      const { value, consumed } = readFlagValue(argv, i, "--concurrency");
      concurrency = parseConcurrency(value);
      i += consumed;
    } else if (token === "--case" || token.startsWith("--case=")) {
      const { value, consumed } = readFlagValue(argv, i, "--case");
      caseFilter = value;
      i += consumed;
    } else if (token === "--fixtures-dir" || token.startsWith("--fixtures-dir=")) {
      const { value, consumed } = readFlagValue(argv, i, "--fixtures-dir");
      fixturesDir = path.resolve(value);
      i += consumed;
    } else if (token === "--results-dir" || token.startsWith("--results-dir=")) {
      const { value, consumed } = readFlagValue(argv, i, "--results-dir");
      resultsDir = path.resolve(value);
      i += consumed;
    } else {
      throw new Error(`Unknown flag "${token}".`);
    }
  }

  return {
    threshold,
    concurrency,
    caseFilter,
    fixturesDir,
    resultsDir,
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const args = parseEvalCliArgs(argv);
  const result = await runIntakeEval({
    ...args,
    requireApiKey: true,
    writeResults: true,
  });

  const report = formatEvalReport(result);
  if (result.skipped) {
    console.error(report);
  } else {
    console.log(report);
  }

  return result.exitCode;
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(
        `[eval:intake] Error: ${err instanceof Error ? err.message : String(err)}`
      );
      process.exitCode = 1;
    });
}
