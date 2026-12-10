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
  extractRenterPreferences,
  generateFollowUpQuestions,
  matchApartments,
  searchProperties,
  summarizeClientConversation,
} from "./ai-locator";

export async function runPublicConciergeTurn(input: {
  agentSlug: string;
  message: string;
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

  const { preferences, provider } = await extractRenterPreferences(
    input.message,
    input.currentCriteria
  );
  const followUps = await generateFollowUpQuestions(preferences);
  const candidates = await searchProperties(preferences);
  const matched = await matchApartments(preferences, candidates, { limit: 5 });

  const strongMatches = matched.matches.filter(
    (m) => m.hard_requirement_passed
  );
  const countLabel =
    strongMatches.length > 0
      ? `I found ${strongMatches.length} Dallas–Fort Worth ${strongMatches.length === 1 ? "community" : "communities"} matching your stated requirements`
      : `I evaluated ${matched.matches.length} Dallas–Fort Worth communities and highlighted the closest trade-offs below`;

  const extractedSummaryParts: string[] = [];
  if (preferences.bedroom_count !== null) {
    extractedSummaryParts.push(
      preferences.bedroom_count === 0
        ? "Studio"
        : `${preferences.bedroom_count}-bedroom`
    );
  }
  if (preferences.budget_max) {
    extractedSummaryParts.push(
      `under $${preferences.budget_max.toLocaleString()}/mo`
    );
  }
  if (
    preferences.preferred_neighborhoods.length > 0 ||
    preferences.preferred_cities.length > 0
  ) {
    extractedSummaryParts.push(
      `in ${[
        ...preferences.preferred_neighborhoods,
        ...preferences.preferred_cities,
      ].join(", ")}`
    );
  }
  if (preferences.commute_destination) {
    extractedSummaryParts.push(`near ${preferences.commute_destination}`);
  }

  const replyLines: string[] = [
    `${countLabel}${
      extractedSummaryParts.length > 0
        ? ` (${extractedSummaryParts.join(" ")})`
        : ""
    }.`,
    "Please note: displayed rates reflect recorded database snapshots (labeled VERIFIED, NEEDS CONFIRMATION, or OUTDATED) and are never guaranteed until confirmed with the leasing desk.",
  ];

  if (followUps.questions.length > 0) {
    replyLines.push(
      `To narrow your shortlist further: ${followUps.questions.join(" ")}`
    );
  } else {
    replyLines.push(
      `You can compare any options below or share your contact info with explicit consent so ${agent.full_name} can confirm live availability and schedule tours for you.`
    );
  }

  return {
    assistantReply: replyLines.join("\n\n"),
    criteria: preferences,
    followUpQuestions: followUps.questions,
    matches: matched.matches,
    provider,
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
