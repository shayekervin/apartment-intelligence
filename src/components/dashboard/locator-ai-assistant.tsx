"use client";

import type { MatchCounts } from "@/types/domain";
import { GroundedValue } from "@/components/ui/grounded-value";
import { MatchRationaleSection } from "@/components/ui/match-rationale";
import { DraftHardeningPanel } from "@/components/ui/draft-hardening-panel";
import {
  MatchRankAndChips,
  ScoreDebugBreakdown,
} from "@/components/ui/match-rank-chips";
import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  X,
  Search,
  Wand2,
  Copy,
  Check,
  Send,
  ExternalLink,
  FileSpreadsheet,
  ArrowRight,
  HelpCircle,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Badge,
  Checkbox,
  Label,
  Select,
  Textarea,
  VerificationBadge,
} from "@/components/ui/primitives";
import { StatusBanner } from "@/components/ui/workspace-primitives";
import type { RequiredMatchField } from "@/lib/config/completeness";
import { cn, formatCurrency } from "@/lib/utils";
import type {
  ApartmentMatchResult,
  ClientRecord,
  DraftFieldCitation,
  ExtractedSearchCriteria,
  FollowUpClientContext,
  FollowUpMatchRecord,
} from "@/types/domain";
import { ProvisionalMatchBanner } from "./ai-search-workspace";

type AssistantTab = "intake" | "followup";

export function LocatorAiAssistant({
  open,
  onClose,
  clients,
  debugScore,
}: {
  open: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  debugScore?: boolean;
}) {
  const router = useRouter();
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [tab, setTab] = useState<AssistantTab>("intake");
  const [urlDebugScore, setUrlDebugScore] = useState(false);

  useEffect(() => {
    if (debugScore !== undefined) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setUrlDebugScore(params.get("debug") === "score");
  }, [debugScore, open]);

  const effectiveDebugScore = debugScore ?? urlDebugScore;

  // Intake & Quick Match state
  const [clientId, setClientId] = useState("");
  const [rawText, setRawText] = useState("");
  const [syncClientPrefs, setSyncClientPrefs] = useState(false);
  const [runningIntake, setRunningIntake] = useState(false);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [criteria, setCriteria] = useState<ExtractedSearchCriteria | null>(null);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [matches, setMatches] = useState<ApartmentMatchResult[]>([]);
  const [matchCounts, setMatchCounts] = useState<MatchCounts | null>(null);
  const [gated, setGated] = useState(false);
  const [provisional, setProvisional] = useState(false);
  const [missingRequiredFields, setMissingRequiredFields] = useState<
    RequiredMatchField[]
  >([]);
  const [providerMode, setProviderMode] = useState<string | null>(null);

  // Follow-up Drafter state
  const [draftClientId, setDraftClientId] = useState(clients[0]?.id || "");
  const [channel, setChannel] = useState<"sms" | "email">("sms");
  const [draftText, setDraftText] = useState("");
  const [draftProvider, setDraftProvider] = useState<string | null>(null);
  const [draftRecords, setDraftRecords] = useState<FollowUpMatchRecord[]>([]);
  const [draftClientContext, setDraftClientContext] =
    useState<FollowUpClientContext | null>(null);
  const [draftCitations, setDraftCitations] = useState<DraftFieldCitation[]>([]);
  const [drafting, setDrafting] = useState(false);
  const [loggingNote, setLoggingNote] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    if (!draftClientId && clients[0]?.id) {
      setDraftClientId(clients[0].id);
    }
  }, [clients, draftClientId]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  async function runAssistantSearch(
    mode: "extract_only" | "execute_search",
    forceMatch = false
  ) {
    if (!rawText.trim()) return;
    setIntakeError(null);
    setRunningIntake(true);
    try {
      const res = await fetch("/api/ai/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          clientId: clientId || null,
          rawConversation: rawText,
          syncClientPreferences: Boolean(clientId) && syncClientPrefs,
          forceMatch,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIntakeError(data.error || "Unable to analyze renter criteria.");
      } else {
        setCriteria(data.criteria || null);
        setFollowUps(data.followUpQuestions || []);
        setGated(Boolean(data.gated));
        setProvisional(Boolean(data.provisional));
        setMissingRequiredFields(data.missingRequiredFields || []);
        setMatches(data.matches || []);
        setMatchCounts(data.matchCounts ?? null);
        setProviderMode(data.provider || null);
        if (mode === "execute_search" && !data.gated) {
          router.refresh();
        }
      }
    } catch {
      setIntakeError("Network error while contacting the AI Search service.");
    } finally {
      setRunningIntake(false);
    }
  }

  async function handleGenerateFollowUp() {
    if (!draftClientId) return;
    setDraftError(null);
    setDraftStatus(null);
    setDrafting(true);
    try {
      const res = await fetch("/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: draftClientId, channel }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDraftError(data.error || "Unable to generate follow-up draft.");
      } else {
        setDraftText(data.draft || "");
        setDraftProvider(data.provider || null);
        setDraftRecords(
          Array.isArray(data.allowed_records) ? data.allowed_records : []
        );
        setDraftClientContext(data.client_context || null);
        setDraftCitations(Array.isArray(data.citations) ? data.citations : []);
      }
    } catch {
      setDraftError("Network error while drafting follow-up.");
    } finally {
      setDrafting(false);
    }
  }

  async function handleLogDraftToClient() {
    if (!draftClientId || !draftText.trim()) return;
    setDraftError(null);
    setDraftStatus(null);
    setLoggingNote(true);
    try {
      const res = await fetch("/api/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: draftClientId,
          interaction_type: channel === "email" ? "EMAIL" : "SMS",
          content: draftText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDraftError(data.error || "Failed to log activity to client record.");
      } else {
        setDraftStatus("Logged to client activity timeline.");
        router.refresh();
      }
    } catch {
      setDraftError("Network error while saving interaction.");
    } finally {
      setLoggingNote(false);
    }
  }

  function buildSearchDeskUrl() {
    const params = new URLSearchParams();
    if (clientId) params.set("clientId", clientId);
    const qs = params.toString();
    return qs ? `/dashboard/search?${qs}` : "/dashboard/search";
  }

  function buildComparisonUrl() {
    const params = new URLSearchParams();
    if (clientId) params.set("clientId", clientId);
    const topIds = matches
      .filter((m) => m.hard_requirement_passed)
      .slice(0, 3)
      .map((m) => m.property_id);
    if (topIds.length > 0) {
      params.set("propertyIds", topIds.join(","));
    }
    const qs = params.toString();
    return qs ? `/dashboard/comparisons?${qs}` : "/dashboard/comparisons";
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="fixed inset-0 bg-brand-charcoal/55 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-border bg-white shadow-elevated">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border bg-brand-charcoal px-5 py-4 text-white">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-blue text-white">
                <Sparkles className="h-4 w-4" />
              </span>
              <h2 id={titleId} className="text-base font-semibold tracking-tight">
                Locator AI Assistant
              </h2>
            </div>
            <p className="text-xs text-[#B4BCCB]">
              Grounded in your real DFW property catalog and CRM records. You review and approve all updates.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close AI Assistant"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#B4BCCB] hover:bg-brand-slate hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="border-b border-border bg-brand-gray-canvas px-5 py-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("intake")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "intake"
                ? "bg-brand-charcoal text-white shadow-subtle"
                : "text-brand-slate hover:bg-brand-gray"
            )}
          >
            <Search className="h-3.5 w-3.5" />
            Intake &amp; Quick Match
          </button>
          <button
            type="button"
            onClick={() => setTab("followup")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "followup"
                ? "bg-brand-charcoal text-white shadow-subtle"
                : "text-brand-slate hover:bg-brand-gray"
            )}
          >
            <Wand2 className="h-3.5 w-3.5" />
            Follow-Up Drafter
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === "intake" ? (
            <>
              {intakeError ? (
                <StatusBanner variant="error">{intakeError}</StatusBanner>
              ) : null}

              <div className="space-y-4">
                <div>
                  <Label htmlFor="ai_drawer_client">
                    Link to Client (Optional)
                  </Label>
                  <Select
                    id="ai_drawer_client"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  >
                    <option value="">Standalone lookup</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name} ({c.status})
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <Label htmlFor="ai_drawer_notes" className="mb-0">
                      Renter DM, Email, or Call Notes
                    </Label>
                    <button
                      type="button"
                      onClick={() =>
                        setRawText(
                          "Moving to Dallas in February, working downtown, looking for a 1-bedroom under $1,500 with covered parking and a gym."
                        )
                      }
                      className="text-xs font-medium text-brand-blue-hover hover:underline"
                    >
                      Insert DFW example
                    </button>
                  </div>
                  <Textarea
                    id="ai_drawer_notes"
                    rows={4}
                    placeholder="Paste renter requirements to extract structured criteria and score verified properties..."
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                  />
                </div>

                {clientId ? (
                  <label className="flex items-center gap-2 text-xs text-brand-slate cursor-pointer">
                    <Checkbox
                      checked={syncClientPrefs}
                      onChange={(e) => setSyncClientPrefs(e.target.checked)}
                    />
                    <span>
                      Sync extracted criteria to this client&apos;s saved preference profile
                    </span>
                  </label>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={runningIntake || !rawText.trim()}
                    onClick={() => runAssistantSearch("extract_only")}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-brand-blue" />
                    Preview Extraction
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={runningIntake || !rawText.trim()}
                    onClick={() => runAssistantSearch("execute_search")}
                  >
                    <Search className="h-3.5 w-3.5" />
                    {runningIntake ? "Analyzing..." : "Run Grounded Match"}
                  </Button>
                </div>
              </div>

              {criteria ? (
                <div className="rounded-xl border border-border bg-brand-gray-canvas p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="type-subheading">Extracted Criteria</h3>
                    {providerMode ? (
                      <Badge variant={providerMode === "openai" ? "blue" : "amber"}>
                        {providerMode === "openai"
                          ? "OpenAI Structured"
                          : "Deterministic Grounded"}
                      </Badge>
                    ) : null}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Areas</dt>
                      <dd className="font-medium text-brand-charcoal">
                        {[
                          ...criteria.preferred_neighborhoods,
                          ...criteria.preferred_cities,
                        ].join(", ") || "Open DFW"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Budget Ceiling</dt>
                      <dd className="font-medium text-brand-charcoal tabular-nums">
                        {criteria.budget_max
                          ? `${formatCurrency(criteria.budget_max)}/mo`
                          : "Not set"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Layout</dt>
                      <dd className="font-medium text-brand-charcoal">
                        {criteria.bedroom_count !== null
                          ? criteria.bedroom_count === 0
                            ? "Studio"
                            : `${criteria.bedroom_count} BR`
                          : "Any"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Move-In / Parking</dt>
                      <dd className="font-medium text-brand-charcoal">
                        {[criteria.move_in_date, criteria.parking_requirements]
                          .filter(Boolean)
                          .join(" · ") || "Flexible"}
                      </dd>
                    </div>
                  </dl>

                  {followUps.length > 0 ? (
                    <div
                      role={gated ? "status" : undefined}
                      aria-live={gated ? "polite" : undefined}
                      className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-2"
                    >
                      <div className="space-y-1">
                        <p className="font-semibold flex items-center gap-1.5">
                          <HelpCircle className="h-3.5 w-3.5 text-amber-700" />
                          {gated
                            ? "Required Details Needed Before Matching"
                            : "Recommended Clarifying Questions"}
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {followUps.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                      {gated && missingRequiredFields.length > 0 ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={runningIntake}
                          onClick={() =>
                            runAssistantSearch("execute_search", true)
                          }
                        >
                          Run Provisional Match Anyway
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {matchCounts && !gated && matches.length === 0 && criteria?.budget_max != null && (
                <p className="type-supporting" aria-live="polite">
                  {matchCounts.in_budget_count} of {matchCounts.evaluated_count} in your budget
                </p>
              )}
              {matches.length > 0 ? (
                <div className="space-y-3">
                  {provisional && missingRequiredFields.length > 0 ? (
                    <ProvisionalMatchBanner
                      missingFields={missingRequiredFields}
                    />
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="type-subheading">
                      Top Grounded Matches{matchCounts && criteria?.budget_max != null ? ` · ${matchCounts.in_budget_count} of ${matchCounts.evaluated_count} in your budget` : ""}
                    </h3>
                    <div className="flex items-center gap-2">
                      <Link
                        href={buildComparisonUrl()}
                        onClick={onClose}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Create Report
                      </Link>
                      <Link
                        href={buildSearchDeskUrl()}
                        onClick={onClose}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        Search Desk
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {matches.slice(0, 4).map((m) => (
                      <div
                        key={m.property_id}
                        className="rounded-xl border border-border bg-white p-3.5 space-y-2"
                      >
                        <div className="space-y-1.5">
                          <MatchRankAndChips rank={m.rank} chips={m.reason_chips} />
                          <div>
                            <Link
                              href={`/dashboard/properties/${m.property_id}`}
                              onClick={onClose}
                              className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline inline-flex items-center gap-1"
                            >
                              {m.property.property_name}
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              {m.property.neighborhood
                                ? `${m.property.neighborhood}, `
                                : ""}
                              {m.property.city} ·{" "}
                              <span className="tabular-nums font-medium text-brand-charcoal">
                                <GroundedValue value={m.property.min_rent} verifiedAt={getAuthoritativeVerificationDate(m.property.sources)} />
                              </span>
                            </p>
                          </div>
                        </div>

                        {effectiveDebugScore ? (
                          <ScoreDebugBreakdown
                            matchScore={m.match_score}
                            breakdown={m.score_breakdown}
                          />
                        ) : null}

                        <div className="flex flex-wrap items-center gap-1.5">
                          <VerificationBadge status={m.verification_status} />
                          {m.hard_requirement_passed ? (
                            <Badge variant="blue">Meets hard criteria</Badge>
                          ) : (
                            <Badge variant="amber">Has mismatch</Badge>
                          )}
                        </div>
                        <MatchRationaleSection rationale={m.rationale} compact />
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-4">
              {clients.length === 0 ? (
                <StatusBanner variant="info" title="No active clients yet">
                  Add a client in the{" "}
                  <Link
                    href="/dashboard/clients"
                    onClick={onClose}
                    className="font-semibold text-brand-blue-hover underline"
                  >
                    Clients CRM
                  </Link>{" "}
                  to generate personalized follow-up drafts grounded in their matched properties.
                </StatusBanner>
              ) : (
                <>
                  {draftError ? (
                    <StatusBanner variant="error">{draftError}</StatusBanner>
                  ) : null}
                  {draftStatus ? (
                    <StatusBanner variant="success">{draftStatus}</StatusBanner>
                  ) : null}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Label htmlFor="ai_draft_client">Select Client</Label>
                      <Select
                        id="ai_draft_client"
                        value={draftClientId}
                        onChange={(e) => setDraftClientId(e.target.value)}
                      >
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.full_name} ({c.status})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="ai_draft_channel">Channel</Label>
                      <Select
                        id="ai_draft_channel"
                        value={channel}
                        onChange={(e) =>
                          setChannel(e.target.value as "sms" | "email")
                        }
                      >
                        <option value="sms">SMS / Text</option>
                        <option value="email">Email</option>
                      </Select>
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    onClick={handleGenerateFollowUp}
                    disabled={drafting || !draftClientId}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {drafting ? "Generating Draft..." : "Draft Grounded Follow-Up"}
                  </Button>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <Label htmlFor="ai_draft_body" className="mb-0">
                        Editable Draft (Review Before Sending or Logging)
                      </Label>
                      {draftProvider ? (
                        <Badge
                          variant={draftProvider === "openai" ? "blue" : "amber"}
                        >
                          {draftProvider === "openai"
                            ? "OpenAI"
                            : "Deterministic"}
                        </Badge>
                      ) : null}
                    </div>
                    <Textarea
                      id="ai_draft_body"
                      rows={6}
                      placeholder="Click 'Draft Grounded Follow-Up' above to generate a client message referencing verified matches and accuracy caveats..."
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                    />
                    <DraftHardeningPanel
                      className="mt-2.5"
                      draft={draftText}
                      channel={channel}
                      clientContext={draftClientContext}
                      allowedRecords={draftRecords}
                      citations={draftCitations}
                      onDropNumber={(nextDraft) => setDraftText(nextDraft)}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!draftText.trim()}
                      onClick={() => {
                        navigator.clipboard.writeText(draftText);
                        setCopiedDraft(true);
                        setTimeout(() => setCopiedDraft(false), 2000);
                      }}
                    >
                      {copiedDraft ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Draft
                        </>
                      )}
                    </Button>

                    <div className="flex items-center gap-2">
                      {draftClientId ? (
                        <Link
                          href={`/dashboard/clients/${draftClientId}`}
                          onClick={onClose}
                          className={buttonVariants({
                            variant: "ghost",
                            size: "sm",
                          })}
                        >
                          Open Client
                        </Link>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        disabled={loggingNote || !draftText.trim() || !draftClientId}
                        onClick={handleLogDraftToClient}
                      >
                        <Send className="h-3.5 w-3.5" />
                        {loggingNote ? "Saving..." : "Log to Client Timeline"}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-border bg-brand-gray-canvas px-5 py-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>Shortcut: Cmd/Ctrl + K</span>
          <Link
            href="/dashboard/search"
            onClick={onClose}
            className="font-medium text-brand-blue-hover hover:underline inline-flex items-center gap-1"
          >
            Open full AI Search Desk
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </aside>
    </div>
  );
}
