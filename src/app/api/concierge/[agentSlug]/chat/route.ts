import { NextResponse } from "next/server";
import { emptyMatchCounts } from "@/lib/provenance";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { defaultShowStretch } from "@/lib/config/budget";
import { getMissingRequiredFields } from "@/lib/config/completeness";
import {
  inferMoveInWindow,
  validateMoveInMonthYear,
} from "@/lib/config/move-in";
import { createRenterSessionToken } from "@/lib/security/renter-session";
import {
  classifyPetsRequired,
  generateFollowUpQuestions,
} from "@/lib/services/ai-locator";
import { runPublicConciergeTurn } from "@/lib/services/concierge";
import { renterMatchesWithCounts, renterChoice } from "@/lib/services/renter-choices";
import { resolveNoResultsMessage } from "@/lib/services/no-results-message";
import { getPublicAgentBySlug } from "@/lib/auth/service";
import {
  conciergeChatSchema,
  extractedPreferencesSchema,
} from "@/lib/validations/schemas";

const CONCIERGE_CHAT_KNOWN_ERRORS = [
  "Apartment locator profile not found.",
] as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ agentSlug: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`concierge-chat:${ip}`, 25, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error:
          "Rate limit reached. Please wait a moment before sending another message.",
      },
      { status: 429 },
    );
  }

  const { agentSlug } = await context.params;
  try {
    const body = await request.json();
    if (body?.mode === "guided") {
      const parsed = extractedPreferencesSchema.safeParse(body.criteria);
      if (
        !parsed.success ||
        JSON.stringify(parsed.data).length > 6000 ||
        (!parsed.data.budget_max &&
          !parsed.data.preferred_cities.some((c) => c.trim()))
      ) {
        return NextResponse.json(
          { error: "Enter a city or a monthly budget." },
          { status: 400 },
        );
      }
      if (!(await getPublicAgentBySlug(agentSlug))) {
        return NextResponse.json(
          { error: "Locator not found." },
          { status: 404 },
        );
      }

      let criteria = parsed.data;
      if (
        criteria.move_in_date &&
        (criteria.move_in_month === null || criteria.move_in_year === null)
      ) {
        const inferred = inferMoveInWindow(criteria.move_in_date);
        const provenance = { ...(criteria.field_provenance ?? {}) };
        if (inferred.month !== null && inferred.monthProvenance) {
          provenance.move_in_month = inferred.monthProvenance;
        }
        if (inferred.year !== null && inferred.yearProvenance) {
          provenance.move_in_year = inferred.yearProvenance;
        }
        if (inferred.flexible && inferred.flexibleProvenance) {
          provenance.move_in_flexible = inferred.flexibleProvenance;
        }
        criteria = extractedPreferencesSchema.parse({
          ...criteria,
          move_in_month: criteria.move_in_month ?? inferred.month,
          move_in_year: criteria.move_in_year ?? inferred.year,
          move_in_flexible: criteria.move_in_flexible || inferred.flexible,
          field_provenance: provenance,
        });
      }
      if (
        criteria.pets_required === "unknown" &&
        criteria.pet_requirements
      ) {
        criteria = extractedPreferencesSchema.parse({
          ...criteria,
          pets_required: classifyPetsRequired(criteria.pet_requirements),
        });
      }

      const moveInCheck = validateMoveInMonthYear(
        criteria.move_in_month,
        criteria.move_in_year
      );
      if (!moveInCheck.valid) {
        return NextResponse.json(
          { error: moveInCheck.error },
          { status: 400 }
        );
      }

      const resumeSession = await createRenterSessionToken({
        agentSlug,
        criteria,
        showStretch: defaultShowStretch(criteria.budget_soft),
      });

      const missingRequiredFields = getMissingRequiredFields(criteria);
      if (missingRequiredFields.length > 0) {
        const followUps = await generateFollowUpQuestions(criteria);
        return NextResponse.json({
          criteria,
          matches: [],
          matchCounts: emptyMatchCounts(),
          gated: true,
          provisional: false,
          missingRequiredFields,
          followUpQuestions: followUps.questions,
          resumeToken: resumeSession?.token ?? null,
          resumeExpiresAt: resumeSession?.expiresAt ?? null,
        });
      }

      const { matches, matchCounts } = await renterMatchesWithCounts(criteria);
      const noResultsMessage =
        matches.length === 0 ? await resolveNoResultsMessage(criteria) : null;
      return NextResponse.json({
        criteria,
        noResultsMessage,
        matchCounts,
        matches: matches.map((m) => renterChoice(m, criteria)),
        gated: false,
        provisional: false,
        missingRequiredFields: [],
        followUpQuestions: [],
        resumeToken: resumeSession?.token ?? null,
        resumeExpiresAt: resumeSession?.expiresAt ?? null,
      });
    }
    const parsed = conciergeChatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid search message." },
        { status: 400 },
      );
    }

    const result = await runPublicConciergeTurn({
      agentSlug,
      message: parsed.data.message,
      history: parsed.data.history,
      currentCriteria: parsed.data.currentCriteria,
    });
    const resumeSession = await createRenterSessionToken({
      agentSlug,
      criteria: result.criteria,
      showStretch: defaultShowStretch(result.criteria.budget_soft),
    });
    return NextResponse.json({
      ...result,
      matches: result.matches.map((m) => renterChoice(m, result.criteria)),
      resumeToken: resumeSession?.token ?? null,
      resumeExpiresAt: resumeSession?.expiresAt ?? null,
    });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Concierge search unavailable.",
      CONCIERGE_CHAT_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
