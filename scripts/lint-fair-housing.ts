import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FAIR_HOUSING_BANNED_PHRASES,
  FAIR_HOUSING_FIXTURE_CASES,
  FAIR_HOUSING_PROSE_SURFACES,
  lintFairHousingProse,
  type FairHousingProseSurface,
} from "../src/lib/fair-housing-lint";
import { getPgDatabase, resetPgDatabaseForTests } from "../src/lib/db";
import {
  explainPropertyMatch,
  generateComparisonReport,
  generateConciergeReply,
  generateFollowUpQuestions,
  matchApartments,
  resetOpenAiClientForTests,
  summarizeClientConversation,
} from "../src/lib/services/ai-locator";
import {
  buildChannelFollowUpDraft,
  buildFollowUpMatchRecord,
} from "../src/lib/services/draft-hardening";
import { buildRenterConfirmationEmail } from "../src/lib/services/email";
import { summarizeLeadIntake } from "../src/lib/services/lead-intake";
import { evaluateDeterministicMatches } from "../src/lib/services/matching";
import { hydratePropertiesFromExecutor } from "../src/lib/services/properties";
import {
  buildMatchRationales,
  buildPropertyCaveats,
  buildStrengthsHighlights,
} from "../src/lib/services/rationale";
import { assignRanksAndReasonChips } from "../src/lib/services/reason-chips";
import { extractedPreferencesSchema } from "../src/lib/validations/schemas";
import type { PublicAgentProfile } from "../src/types/domain";

export interface FairHousingFixtureCheckReport {
  id: string;
  surface: string;
  expectWarning: boolean;
  gotWarning: boolean;
  matchedPhrases: string[];
  passed: boolean;
}

export interface FairHousingSurfaceReport {
  surface: FairHousingProseSurface;
  warningCount: number;
  warnings: string[];
}

export interface FairHousingAuditResult {
  fixtureChecks: FairHousingFixtureCheckReport[];
  surfaceReports: FairHousingSurfaceReport[];
  totalSurfaceWarnings: number;
  passedFixtureSanity: boolean;
}

export async function runFairHousingAudit(options?: {
  quiet?: boolean;
  resetDbOnComplete?: boolean;
}): Promise<FairHousingAuditResult> {
  const prevTestDb = process.env.PAI_TEST_DB_URI;
  const prevDbUri = process.env.PAI_DB_URI;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevWarnFlag = process.env.FAIR_HOUSING_LINT_WARN;
  const prevWarn = console.warn;

  const warningsBySurface = new Map<FairHousingProseSurface, string[]>();
  for (const surface of FAIR_HOUSING_PROSE_SURFACES) {
    warningsBySurface.set(surface, []);
  }

  let activeSurface: FairHousingProseSurface | null = null;
  const recordWarning = (message: string) => {
    const match = message.match(/^\[Fair Housing Lint\]\[([^\]]+)\]/);
    const detected = match?.[1] as FairHousingProseSurface | undefined;
    const target =
      detected && warningsBySurface.has(detected) ? detected : activeSurface;
    if (target) {
      warningsBySurface.get(target)!.push(message);
    }
  };

  try {
    process.env.PAI_TEST_DB_URI = process.env.PAI_TEST_DB_URI || "memory://";
    process.env.PAI_DB_URI = process.env.PAI_DB_URI || "memory://";
    delete process.env.OPENAI_API_KEY;
    process.env.FAIR_HOUSING_LINT_WARN = "1";
    resetOpenAiClientForTests();

    if (options?.resetDbOnComplete) {
      await resetPgDatabaseForTests();
    }

    console.warn = (...args: unknown[]) => {
      const text = args.map((a) => String(a)).join(" ");
      if (text.startsWith("[Fair Housing Lint]")) {
        recordWarning(text);
        return;
      }
      prevWarn(...args);
    };

    // 1. Validate fixture sanity cases
    const fixtureChecks: FairHousingFixtureCheckReport[] =
      FAIR_HOUSING_FIXTURE_CASES.map((fixtureCase) => {
        const result = lintFairHousingProse(fixtureCase.text, {
          surface: fixtureCase.surface,
        });
        const matchedPhrases = Array.from(
          new Set(result.warnings.map((w) => w.phrase))
        );
        const gotWarning = result.warnings.length > 0;
        const expectedMatch = fixtureCase.expectedPhrases.every((phrase) =>
          matchedPhrases.includes(phrase)
        );
        return {
          id: fixtureCase.id,
          surface: fixtureCase.surface,
          expectWarning: fixtureCase.expectWarning,
          gotWarning,
          matchedPhrases,
          passed: gotWarning === fixtureCase.expectWarning && expectedMatch,
        };
      });

    // 2. Hydrate the 8 seeded demo communities from 0003_seed_demo_dfw_properties.sql
    const db = await getPgDatabase();
    const seededProperties = await hydratePropertiesFromExecutor(db, {
      onlyActive: true,
    });
    const demoProperties = seededProperties.filter((p) => p.is_demo_seed);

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

    const auditAgent: PublicAgentProfile = {
      id: "00000000-0000-4000-8000-000000000099",
      agent_slug: "fair-housing-audit",
      full_name: "Audit Locator",
      business_name: "DFW Audit Realty",
      market_focus: "Dallas-Fort Worth",
      profile_image: null,
      bio: null,
      email: "audit@example.com",
      phone: null,
      trec_license_number: null,
      sponsoring_broker_name: null,
      iabs_url: null,
      consumer_protection_url: null,
    };

    // Exercise every covered generated prose surface in deterministic mode
    activeSurface = "follow_up_questions";
    const followUps = await generateFollowUpQuestions(incompleteCriteria);

    activeSurface = "match_mismatch_reasons";
    const evaluated = evaluateDeterministicMatches(
      completeCriteria,
      demoProperties
    );

    activeSurface = "strengths_highlights";
    for (const property of demoProperties) {
      buildStrengthsHighlights(property, completeCriteria);
    }

    activeSurface = "property_caveats";
    for (const property of demoProperties) {
      buildPropertyCaveats(property, property.floor_plans, completeCriteria);
    }

    activeSurface = "match_rationale";
    const rationalized = buildMatchRationales(completeCriteria, evaluated);

    activeSurface = "reason_chips";
    const ranked = assignRanksAndReasonChips(completeCriteria, rationalized);

    activeSurface = "match_explanation";
    const { matches } = await matchApartments(completeCriteria, demoProperties, {
      limit: 8,
    });
    if (matches[0]) {
      await explainPropertyMatch(completeCriteria, matches[0]);
    }

    activeSurface = "comparison_report";
    await generateComparisonReport(completeCriteria, demoProperties.slice(0, 3));

    activeSurface = "conversation_summary";
    await summarizeClientConversation(
      "Renter: Looking for a 1BR in Dallas under $2100 with a gym and covered parking for February 2027.",
      completeCriteria
    );

    activeSurface = "lead_intake_summary";
    summarizeLeadIntake(
      {
        budget_max: 2100,
        bedroom_count: 1,
        move_in_date: "February 2027",
        preferred_locations: ["Dallas"],
      },
      completeCriteria
    );

    activeSurface = "follow_up_draft";
    const followUpRecords = demoProperties.slice(0, 3).map((property) =>
      buildFollowUpMatchRecord(property, {
        property_id: property.id,
        property_name: property.property_name,
        city: property.city,
        verification_status: property.effective_verification_status,
      })
    );
    const clientContext = {
      full_name: "Audit Renter",
      budget_max: 2100,
      move_in_date: "February 2027",
    };
    buildChannelFollowUpDraft(clientContext, followUpRecords, "sms", {
      agentName: auditAgent.full_name,
    });
    buildChannelFollowUpDraft(clientContext, followUpRecords, "email", {
      agentName: auditAgent.full_name,
    });

    activeSurface = "concierge_reply";
    await generateConciergeReply({
      agent: auditAgent,
      message: "Looking for a 1BR in Dallas under $2100",
      history: [],
      criteria: incompleteCriteria,
      matches: [],
      followUpQuestions: followUps.questions,
      gated: true,
    });
    await generateConciergeReply({
      agent: auditAgent,
      message: "Any listings available?",
      history: [],
      criteria: completeCriteria,
      matches: [],
      followUpQuestions: [],
    });
    await generateConciergeReply({
      agent: auditAgent,
      message: "Show me my top options in Dallas",
      history: [],
      criteria: completeCriteria,
      matches: ranked.slice(0, 3),
      followUpQuestions: [],
    });

    activeSurface = "renter_confirmation_email";
    buildRenterConfirmationEmail({
      agent: auditAgent,
      renterName: "Audit Renter",
      criteria: completeCriteria,
      requestedTourDate: "2027-01-15",
    });

    activeSurface = null;

    const surfaceReports: FairHousingSurfaceReport[] =
      FAIR_HOUSING_PROSE_SURFACES.map((surface) => {
        const warnings = warningsBySurface.get(surface) ?? [];
        return {
          surface,
          warningCount: warnings.length,
          warnings,
        };
      });

    const totalSurfaceWarnings = surfaceReports.reduce(
      (sum, report) => sum + report.warningCount,
      0
    );
    const passedFixtureSanity = fixtureChecks.every((check) => check.passed);

    if (!options?.quiet) {
      console.log(
        `Fair Housing lint audit (${FAIR_HOUSING_BANNED_PHRASES.length} banned phrases, ${demoProperties.length} seeded demo communities):`
      );
      for (const check of fixtureChecks) {
        const status = check.passed ? "OK" : "CHECK";
        console.log(
          `  fixture[${check.id}]: ${status} (expectedWarning=${check.expectWarning}, gotWarning=${check.gotWarning}, phrases=${check.matchedPhrases.join(",") || "none"})`
        );
      }
      for (const report of surfaceReports) {
        console.log(
          `  surface[${report.surface}]: ${report.warningCount} warning(s)`
        );
        if (process.env.GITHUB_ACTIONS === "true") {
          for (const warning of report.warnings) {
            console.log(`::warning title=Fair Housing Lint (${report.surface})::${warning}`);
          }
        }
      }
      console.log(
        `Total surface warnings: ${totalSurfaceWarnings}. Fair Housing lint finished in warn-only mode (non-blocking).`
      );
    }

    return {
      fixtureChecks,
      surfaceReports,
      totalSurfaceWarnings,
      passedFixtureSanity,
    };
  } finally {
    console.warn = prevWarn;
    if (prevTestDb === undefined) delete process.env.PAI_TEST_DB_URI;
    else process.env.PAI_TEST_DB_URI = prevTestDb;
    if (prevDbUri === undefined) delete process.env.PAI_DB_URI;
    else process.env.PAI_DB_URI = prevDbUri;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevWarnFlag === undefined) delete process.env.FAIR_HOUSING_LINT_WARN;
    else process.env.FAIR_HOUSING_LINT_WARN = prevWarnFlag;
    resetOpenAiClientForTests();
    if (options?.resetDbOnComplete) {
      await resetPgDatabaseForTests();
    }
  }
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runFairHousingAudit({ resetDbOnComplete: true })
    .then(() => {
      process.exitCode = 0;
    })
    .catch((err) => {
      console.warn(
        `[Fair Housing Lint] Audit encountered an unexpected error (non-blocking):`,
        err
      );
      process.exitCode = 0;
    });
}
