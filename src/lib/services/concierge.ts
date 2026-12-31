import { getPublicAgentBySlug } from "@/lib/auth/service";
import { withSystemAuthDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import { emptyMatchCounts } from "@/lib/provenance";
import {
  getMissingRequiredFields,
  type RequiredMatchField,
} from "@/lib/config/completeness";
import type {
  ApartmentMatchResult,
  MatchCounts,
  ExtractedSearchCriteria,
} from "@/types/domain";
import {
  type ChatHistoryItem,
  extractRenterPreferences,
  generateConciergeReply,
  generateFollowUpQuestions,
  summarizeClientConversation,
} from "./ai-locator";
import { renterMatches, renterMatchesWithCounts } from "./renter-choices";
import { resolveNoResultsMessage } from "./no-results-message";

export async function runPublicConciergeTurn(input: {
  agentSlug: string;
  message: string;
  history?: ChatHistoryItem[];
  currentCriteria?: Partial<ExtractedSearchCriteria>;
  now?: Date;
}): Promise<{
  assistantReply: string;
  matchCounts: MatchCounts;
  criteria: ExtractedSearchCriteria;
  followUpQuestions: string[];
  matches: ApartmentMatchResult[];
  noResultsMessage: string | null;
  gated: boolean;
  provisional: boolean;
  missingRequiredFields: RequiredMatchField[];
  provider: string;
}> {
  const agent = await getPublicAgentBySlug(input.agentSlug);
  if (!agent) {
    throw new Error("Apartment locator profile not found.");
  }

  const rawHistory = input.history ?? [];
  const lastEntry = rawHistory[rawHistory.length - 1];
  const priorHistory =
    lastEntry?.role === "renter" &&
    lastEntry.content.trim() === input.message.trim()
      ? rawHistory.slice(0, -1)
      : rawHistory;

  const { preferences, provider: extractProvider } =
    await extractRenterPreferences(
      input.message,
      input.currentCriteria,
      priorHistory,
      { now: input.now },
    );
  const missingRequiredFields = getMissingRequiredFields(preferences);
  const gated = missingRequiredFields.length > 0;
  const followUps = await generateFollowUpQuestions(preferences, priorHistory);
  const { matches, matchCounts } = gated
    ? { matches: [], matchCounts: emptyMatchCounts() }
    : await renterMatchesWithCounts(preferences, { now: input.now });

  const noResultsMessage =
    !gated && matches.length === 0
      ? await resolveNoResultsMessage(preferences, { now: input.now })
      : null;

  const replyResult = await generateConciergeReply({
    agent: {
      full_name: agent.full_name,
      business_name: agent.business_name,
      market_focus: agent.market_focus,
    },
    message: input.message,
    history: priorHistory,
    previousCriteria: input.currentCriteria,
    criteria: preferences,
    matches,
    ...(noResultsMessage ? { noResultsMessage } : {}),
    followUpQuestions: followUps.questions,
    gated,
  });

  const usedOpenAi =
    extractProvider === "openai" ||
    replyResult.provider === "openai" ||
    followUps.provider === "openai";

  return {
    assistantReply: replyResult.reply,
    matchCounts,
    criteria: preferences,
    followUpQuestions: followUps.questions,
    matches,
    noResultsMessage,
    gated,
    provisional: false,
    missingRequiredFields,
    provider: usedOpenAi ? "openai" : "deterministic-fallback",
  };
}

export async function capturePublicConciergeLead(input: {
  agentSlug: string;
  fullName: string;
  email: string;
  phone?: string | null;
  consentGranted: true;
  consentText: string;
  criteria: ExtractedSearchCriteria;
  transcript?: string | null;
  shortlistIds?: string[];
  requestedTourPropertyId?: string | null;
  preferredTourDate?: string | null;
}): Promise<{
  clientId: string;
  leadId: string;
  searchId: string;
  tourId: string | null;
}> {
  if (input.consentGranted !== true) {
    throw new Error(
      "Explicit renter consent is required before saving personal data.",
    );
  }

  const agent = await getPublicAgentBySlug(input.agentSlug);
  if (!agent) {
    throw new Error("Apartment locator profile not found.");
  }

  const shortlist = input.shortlistIds ?? [];
  if (shortlist.length > 3 || new Set(shortlist).size !== shortlist.length) {
    throw new Error("Choose up to three different communities.");
  }
  let preferredTourIso: string | null = null;
  if (input.requestedTourPropertyId || input.preferredTourDate) {
    const day = input.preferredTourDate ?? "";
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Chicago",
    }).format(new Date());
    // Store a date-only preference at midday so the Texas calendar day survives UTC conversion.
    const date = new Date(day + "T18:00:00Z");
    if (
      !input.requestedTourPropertyId ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day < today ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== day
    ) {
      throw new Error("Choose a valid tour date of today or later.");
    }
    preferredTourIso = date.toISOString();
  }
  const matches = await renterMatches(input.criteria);
  if (
    [...shortlist, input.requestedTourPropertyId].some(
      (id) => id && !matches.some((m) => m.property_id === id),
    )
  ) {
    throw new Error(
      "Inventory changed. Refresh your search or clear your selections.",
    );
  }
  const criteria = { ...input.criteria, shortlist_ids: shortlist };
  const brief = await summarizeClientConversation(
    input.transcript || "",
    input.criteria,
  );

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data, error } = await supabase.rpc(
      "capture_public_concierge_lead",
      {
        p_agent_slug: agent.agent_slug,
        p_full_name: input.fullName.trim(),
        p_email: input.email.trim().toLowerCase(),
        p_phone: input.phone?.trim() || null,
        p_consent_granted: true,
        p_consent_text: input.consentText,
        p_criteria: criteria,
        p_brief_summary: brief.summary,
        p_transcript: input.transcript || null,
        p_matches: matches.map((m) => ({
          property_id: m.property_id,
          match_rank: m.rank,
          reason_chips: m.reason_chips,
          match_score: m.match_score,
          match_explanation: m.match_explanation,
          match_rationale: m.rationale,
          mismatch_reasons: m.mismatch_reasons,
          score_breakdown: m.score_breakdown,
          verification_status: m.verification_status,
        })),
        p_requested_tour_property_id: input.requestedTourPropertyId || null,
        p_preferred_tour_at: preferredTourIso,
      },
    );

    if (error || !data) {
      throw new Error(error?.message || "Failed to capture concierge lead.");
    }
    return data as {
      clientId: string;
      leadId: string;
      searchId: string;
      tourId: string | null;
    };
  }

  return withSystemAuthDb(async (tx) => {
    const res = await tx.query<{
      result: {
        clientId: string;
        leadId: string;
        searchId: string;
        tourId: string | null;
      };
    }>(
      `SELECT public.capture_public_concierge_lead(
         $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11::uuid, $12::timestamptz
       ) AS result`,
      [
        agent.agent_slug,
        input.fullName.trim(),
        input.email.trim().toLowerCase(),
        input.phone?.trim() || null,
        true,
        input.consentText,
        JSON.stringify(criteria),
        brief.summary,
        input.transcript || null,
        JSON.stringify(
          matches.map((m) => ({
            property_id: m.property_id,
            match_rank: m.rank,
            reason_chips: m.reason_chips,
            match_score: m.match_score,
            match_explanation: m.match_explanation,
            match_rationale: m.rationale,
            mismatch_reasons: m.mismatch_reasons,
            score_breakdown: m.score_breakdown,
            verification_status: m.verification_status,
          })),
        ),
        input.requestedTourPropertyId || null,
        preferredTourIso,
      ],
    );
    return res.rows[0].result;
  });
}
