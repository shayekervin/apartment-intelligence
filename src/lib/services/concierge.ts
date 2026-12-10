import { getPublicAgentBySlug } from "@/lib/auth/service";
import { withSystemAuthDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
} from "@/types/domain";
import {
  type ChatHistoryItem,
  extractRenterPreferences,
  generateConciergeReply,
  generateFollowUpQuestions,
  matchApartments,
  searchProperties,
  summarizeClientConversation,
} from "./ai-locator";

export async function runPublicConciergeTurn(input: {
  agentSlug: string;
  message: string;
  history?: ChatHistoryItem[];
  currentCriteria?: Partial<ExtractedSearchCriteria>;
}): Promise<{
  assistantReply: string;
  criteria: ExtractedSearchCriteria;
  followUpQuestions: string[];
  matches: ApartmentMatchResult[];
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
      priorHistory
    );
  const followUps = await generateFollowUpQuestions(preferences, priorHistory);
  const candidates = await searchProperties(preferences);
  const matched = await matchApartments(preferences, candidates, { limit: 5 });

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
    matches: matched.matches,
    followUpQuestions: followUps.questions,
  });

  const usedOpenAi =
    extractProvider === "openai" ||
    replyResult.provider === "openai" ||
    matched.provider === "openai" ||
    followUps.provider === "openai";

  return {
    assistantReply: replyResult.reply,
    criteria: preferences,
    followUpQuestions: followUps.questions,
    matches: matched.matches,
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
      "Explicit renter consent is required before saving personal data."
    );
  }

  const agent = await getPublicAgentBySlug(input.agentSlug);
  if (!agent) {
    throw new Error("Apartment locator profile not found.");
  }

  const candidates = await searchProperties(input.criteria);
  const matched = await matchApartments(input.criteria, candidates, {
    limit: 6,
  });
  const brief = await summarizeClientConversation(
    input.transcript || "",
    input.criteria
  );

  let preferredTourIso: string | null = null;
  if (input.requestedTourPropertyId) {
    const requestedDate = input.preferredTourDate
      ? new Date(input.preferredTourDate)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    preferredTourIso = Number.isNaN(requestedDate.getTime())
      ? new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
      : requestedDate.toISOString();
  }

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
        p_criteria: input.criteria,
        p_brief_summary: brief.summary,
        p_transcript: input.transcript || null,
        p_matches: matched.matches.map((m) => ({
          property_id: m.property_id,
          match_score: m.match_score,
          match_explanation: m.match_explanation,
          mismatch_reasons: m.mismatch_reasons,
          score_breakdown: m.score_breakdown,
          verification_status: m.verification_status,
        })),
        p_requested_tour_property_id: input.requestedTourPropertyId || null,
        p_preferred_tour_at: preferredTourIso,
      }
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
    const res = await tx.query<{ result: {
      clientId: string;
      leadId: string;
      searchId: string;
      tourId: string | null;
    } }>(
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
        JSON.stringify(input.criteria),
        brief.summary,
        input.transcript || null,
        JSON.stringify(
          matched.matches.map((m) => ({
            property_id: m.property_id,
            match_score: m.match_score,
            match_explanation: m.match_explanation,
            mismatch_reasons: m.mismatch_reasons,
            score_breakdown: m.score_breakdown,
            verification_status: m.verification_status,
          }))
        ),
        input.requestedTourPropertyId || null,
        preferredTourIso,
      ]
    );
    return res.rows[0].result;
  });
}
