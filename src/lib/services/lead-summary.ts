import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import { formatDateShort } from "@/lib/utils";
import type {
  ConsentStatus,
  LeadReactionSummary,
  LeadStatus,
  LeadSuggestedNextAction,
  LeadSummaryField,
  LeadVerificationGap,
  PropertySourceRecord,
  VerificationStatus,
} from "@/types/domain";
import { summarizeLeadIntake } from "./lead-intake";

export const NO_RESPONSE_THRESHOLD_HOURS = 48;
export const VERIFICATION_FRESHNESS_DAYS = 14;

/**
 * Fixed deterministic next-action rule table (evaluated in priority order).
 * Zero model calls and zero free-text generation.
 */
export const LEAD_NEXT_ACTION_RULES = [
  {
    ruleId: "unverified_rate",
    actionLabel: "confirm rate",
    trigger:
      "Matched or picked property has verification_status !== 'VERIFIED' or missing/stale (>14d) latest VERIFIED source last_checked_at",
  },
  {
    ruleId: "renter_picked",
    actionLabel: "book tour",
    trigger:
      "Renter shortlisted a community, reacted LOVE/LIKE, or requested a tour without a CONFIRMED tour",
  },
  {
    ruleId: "no_response_48h",
    actionLabel: "follow up",
    trigger: "Open lead with >= 48 hours elapsed since last activity",
  },
  {
    ruleId: "initial_follow_up",
    actionLabel: "follow up",
    trigger: "New lead (status = NEW) with no higher-priority trigger yet",
  },
] as const;

export interface LeadMatchVerificationInput {
  property_name: string;
  verification_status: string;
  sources?: ReadonlyArray<{
    verification_status: string;
    last_checked_at: string | Date;
  }>;
  fee_schedule?: Record<string, unknown> | null;
}

export interface LeadSummaryInput {
  clientName?: string | null;
  leadStatus: LeadStatus;
  consentStatus: ConsentStatus;
  createdAt: string | Date;
  client?: Record<string, unknown> | null;
  preferences?: Record<string, unknown> | null;
  shortlistNames?: readonly string[];
  reactions?: readonly LeadReactionSummary[];
  tourStatus?: "REQUESTED" | "CONFIRMED" | null;
  tourPropertyName?: string | null;
  latestTourCreatedAt?: string | Date | null;
  lastInteractionType?: string | null;
  lastInteractionAt?: string | Date | null;
  matches?: readonly LeadMatchVerificationInput[];
}

function toIsoString(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? trimmed : null;
  }
  return null;
}

function truncate(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length <= maxLen
    ? cleaned
    : cleaned.slice(0, maxLen - 1).trimEnd() + "…";
}

function formatActivityType(activityType: string | null): string {
  if (!activityType) return "Activity";
  const labels: Record<string, string> = {
    NOTE: "Note",
    CALL: "Call",
    EMAIL: "Email",
    SMS: "SMS",
    CONCIERGE_INTAKE: "Concierge intake",
    COMPARISON_SHARED: "Comparison shared",
    TOUR_UPDATE: "Tour update",
    RENTER_REACTION: "Renter reaction",
    TOUR: "Tour",
    LEAD_CREATED: "Lead created",
  };
  return labels[activityType] ?? activityType.replaceAll("_", " ");
}

const CRITERIA_SOURCE_FIELD: Record<string, string> = {
  "Budget & timing": "renter_preferences.budget_max,renter_preferences.move_in_date",
  Layout: "renter_preferences.bedroom_count,renter_preferences.bathroom_count",
  Areas: "renter_preferences.preferred_neighborhoods,renter_preferences.preferred_cities",
  "Must-haves": "renter_preferences.pets_required,renter_preferences.parking_required,renter_preferences.amenities",
  Commute: "renter_preferences.commute_destination,renter_preferences.maximum_commute_minutes",
  "Other needs": "renter_preferences.additional_requirements",
};

/**
 * Computes open verification gaps strictly from structured match/source/fee fields.
 * Uses getAuthoritativeVerificationDate(sources) (latest VERIFIED source's
 * last_checked_at); never reads properties.last_verified_at.
 */
export function computeLeadVerificationGaps(
  matches: readonly LeadMatchVerificationInput[] = [],
  now: Date = new Date()
): LeadVerificationGap[] {
  const nowMs = now.getTime();
  const staleCutoffMs = VERIFICATION_FRESHNESS_DAYS * 86_400_000;
  const gaps: LeadVerificationGap[] = [];
  const seen = new Set<string>();

  const pushGap = (gap: LeadVerificationGap) => {
    const key = `${gap.property_name.toLowerCase()}::${gap.gap_type}`;
    if (seen.has(key)) return;
    seen.add(key);
    gaps.push(gap);
  };

  for (const match of matches) {
    const name = (match.property_name || "").trim();
    if (!name) continue;

    if (match.verification_status !== "VERIFIED") {
      pushGap({
        property_name: name,
        gap_type: "unverified_rate",
        detail: `${name} (${match.verification_status.replaceAll("_", " ")})`,
        source_field: "matches.verification_status",
      });
    } else if (match.sources !== undefined) {
      const normalizedSources: Pick<
        PropertySourceRecord,
        "verification_status" | "last_checked_at"
      >[] = match.sources.map((s) => ({
        verification_status: s.verification_status as VerificationStatus,
        last_checked_at:
          s.last_checked_at instanceof Date
            ? s.last_checked_at.toISOString()
            : s.last_checked_at,
      }));
      const authDate = getAuthoritativeVerificationDate(normalizedSources);
      if (authDate === null || nowMs - Date.parse(authDate) > staleCutoffMs) {
        pushGap({
          property_name: name,
          gap_type: "stale_verification",
          detail: `${name} (${
            authDate
              ? `last verified ${formatDateShort(authDate)}`
              : "no verified check date"
          })`,
          source_field: "property_sources.last_checked_at",
        });
      }
    }

    if (match.fee_schedule === null) {
      pushGap({
        property_name: name,
        gap_type: "missing_fee_schedule",
        detail: `${name} (fee schedule missing)`,
        source_field: "properties.fee_schedule",
      });
    }
  }

  return gaps;
}

export function resolveLastActivity(input: LeadSummaryInput): {
  at: string | null;
  type: string | null;
  source_field: string;
} {
  const candidates: Array<{
    at: string;
    ms: number;
    type: string;
    source_field: string;
  }> = [];

  const add = (
    rawAt: unknown,
    type: string,
    source_field: string
  ) => {
    const iso = toIsoString(rawAt);
    if (!iso) return;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return;
    candidates.push({ at: iso, ms, type, source_field });
  };

  add(
    input.lastInteractionAt,
    input.lastInteractionType || "INTERACTION",
    "interactions.interaction_date"
  );
  for (const reaction of input.reactions ?? []) {
    add(
      reaction.reacted_at,
      "RENTER_REACTION",
      "comparison_properties.renter_reacted_at"
    );
  }
  add(input.latestTourCreatedAt, "TOUR", "tours.created_at");
  add(input.createdAt, "LEAD_CREATED", "leads.created_at");

  if (candidates.length === 0) {
    return { at: null, type: null, source_field: "leads.created_at" };
  }
  candidates.sort((a, b) => b.ms - a.ms);
  const latest = candidates[0];
  return {
    at: latest.at,
    type: latest.type,
    source_field: latest.source_field,
  };
}

/**
 * Builds the deterministic lead summary strictly from structured fields:
 * criteria, consent state, renter picks/reactions, last activity, and open
 * verification gaps. Zero free generation and zero model calls.
 */
export function buildLeadSummary(
  input: LeadSummaryInput,
  options?: { now?: Date }
): {
  summary: { label: string; value: string }[];
  fields: LeadSummaryField[];
  lastActivityAt: string | null;
  lastActivityType: string | null;
  verificationGaps: LeadVerificationGap[];
} {
  const now = options?.now ?? new Date();
  const fields: LeadSummaryField[] = [];

  // 1. Structured criteria
  const criteriaEntries = summarizeLeadIntake(
    input.client ?? {},
    input.preferences ?? {}
  );
  for (const entry of criteriaEntries) {
    fields.push({
      key: "criteria",
      label: entry.label,
      value: entry.value,
      source_field: CRITERIA_SOURCE_FIELD[entry.label] ?? "renter_preferences",
    });
  }

  // 2. Consent state
  const consentLabel =
    input.consentStatus === "GRANTED"
      ? "Granted"
      : input.consentStatus === "DECLINED"
        ? "Declined"
        : "Pending";
  fields.push({
    key: "consent",
    label: "Consent",
    value: consentLabel,
    source_field: "leads.consent_status",
  });

  // 3. Renter picks (shortlist)
  const picks = (input.shortlistNames ?? []).map((n) => n.trim()).filter(Boolean);
  if (picks.length > 0) {
    fields.push({
      key: "renter_pick",
      label: "Renter picks",
      value: picks.join(" · "),
      source_field: "leads.shortlist_names",
    });
  }

  // 4. Renter reactions (comparisons)
  const reactions = (input.reactions ?? []).filter(
    (r) => r.property_name.trim().length > 0
  );
  if (reactions.length > 0) {
    fields.push({
      key: "renter_reaction",
      label: "Renter reactions",
      value: reactions.map((r) => `${r.reaction}: ${r.property_name}`).join(" · "),
      source_field: "comparison_properties.renter_reaction",
    });
  }

  // 5. Last activity
  const lastActivity = resolveLastActivity(input);
  if (lastActivity.at) {
    fields.push({
      key: "last_activity",
      label: "Last activity",
      value: `${formatActivityType(lastActivity.type)} · ${formatDateShort(lastActivity.at)}`,
      source_field: lastActivity.source_field,
    });
  }

  // 6. Open verification gaps
  const verificationGaps = computeLeadVerificationGaps(input.matches ?? [], now);
  if (verificationGaps.length > 0) {
    const displayed = verificationGaps
      .slice(0, 3)
      .map((g) => g.detail)
      .join("; ");
    const overflow =
      verificationGaps.length > 3 ? ` +${verificationGaps.length - 3} more` : "";
    fields.push({
      key: "verification_gaps",
      label: "Verification gaps",
      value: `${displayed}${overflow}`,
      source_field: verificationGaps[0].source_field,
    });
  }

  return {
    summary: fields.map(({ label, value }) => ({ label, value })),
    fields,
    lastActivityAt: lastActivity.at,
    lastActivityType: lastActivity.type,
    verificationGaps,
  };
}

/**
 * Evaluates the fixed next-action rule table against structured lead state.
 * Priority: unverified_rate -> renter_picked -> no_response_48h -> initial_follow_up.
 */
export function evaluateLeadNextAction(
  input: LeadSummaryInput,
  options?: { now?: Date }
): LeadSuggestedNextAction | null {
  if (input.leadStatus === "CONVERTED" || input.leadStatus === "ARCHIVED") {
    return null;
  }

  const now = options?.now ?? new Date();
  const dueDateIso = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const clientLabel = (input.clientName || "renter lead").trim();

  // Rule 1: unverified_rate -> "confirm rate"
  const rateGap = computeLeadVerificationGaps(input.matches ?? [], now).find(
    (g) => g.gap_type === "unverified_rate" || g.gap_type === "stale_verification"
  );
  if (rateGap) {
    return {
      ruleId: "unverified_rate",
      actionLabel: "confirm rate",
      reason: `Unverified rate: ${rateGap.detail}`,
      source_field: rateGap.source_field,
      taskTitle: truncate(
        `Confirm rate: ${rateGap.property_name} (${clientLabel})`,
        200
      ),
      taskDescription: `Rule unverified_rate: confirm current rate for ${rateGap.property_name} with leasing before quoting.`,
      dueDateIso,
    };
  }

  // Rule 2: renter_picked -> "book tour" (when no tour is already confirmed)
  if (input.tourStatus !== "CONFIRMED") {
    const shortlistPick = (input.shortlistNames ?? [])
      .map((n) => n.trim())
      .find(Boolean);
    const positiveReaction = (input.reactions ?? []).find(
      (r) =>
        (r.reaction === "LOVE" || r.reaction === "LIKE") &&
        r.property_name.trim().length > 0
    );
    const requestedTourProperty =
      input.tourStatus === "REQUESTED"
        ? input.tourPropertyName?.trim() || "requested property"
        : null;

    if (shortlistPick || positiveReaction || requestedTourProperty) {
      const pickedName =
        shortlistPick ||
        positiveReaction?.property_name.trim() ||
        requestedTourProperty!;
      const sourceField = shortlistPick
        ? "leads.shortlist_names"
        : positiveReaction
          ? "comparison_properties.renter_reaction"
          : "tours.status";
      return {
        ruleId: "renter_picked",
        actionLabel: "book tour",
        reason: `Renter picked ${pickedName}`,
        source_field: sourceField,
        taskTitle: truncate(`Book tour: ${pickedName} for ${clientLabel}`, 200),
        taskDescription: `Rule renter_picked: schedule tour at ${pickedName} for ${clientLabel}.`,
        dueDateIso,
      };
    }
  }

  // Rule 3: no_response_48h -> "follow up"
  const lastActivity = resolveLastActivity(input);
  if (lastActivity.at) {
    const elapsedMs = now.getTime() - Date.parse(lastActivity.at);
    if (elapsedMs >= NO_RESPONSE_THRESHOLD_HOURS * 3_600_000) {
      return {
        ruleId: "no_response_48h",
        actionLabel: "follow up",
        reason: `No activity for 48h+ (last: ${formatDateShort(lastActivity.at)})`,
        source_field: lastActivity.source_field,
        taskTitle: truncate(
          `Follow up with ${clientLabel} (48h+ no response)`,
          200
        ),
        taskDescription: `Rule no_response_48h: follow up with ${clientLabel} (last activity ${formatDateShort(lastActivity.at)}).`,
        dueDateIso,
      };
    }
  }

  // Rule 4: initial_follow_up -> "follow up" for NEW leads with no task trigger above
  if (input.leadStatus === "NEW") {
    return {
      ruleId: "initial_follow_up",
      actionLabel: "follow up",
      reason: "New lead awaiting initial outreach",
      source_field: "leads.status",
      taskTitle: truncate(`Follow up with ${clientLabel}`, 200),
      taskDescription: `Rule initial_follow_up: initial locator outreach for new lead ${clientLabel}.`,
      dueDateIso,
    };
  }

  return null;
}
