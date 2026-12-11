"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Send,
  Sparkles,
  CheckCircle2,
  Phone,
  Mail,
  ExternalLink,
  CalendarClock,
  Scale,
  ArrowRight,
  Clock,
  BookOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Badge,
  Checkbox,
  Input,
  Label,
  Select,
  VerificationBadge,
} from "@/components/ui/primitives";
import { SkipToContentLink, StatusBanner } from "@/components/ui/workspace-primitives";
import { TrecComplianceFooter } from "@/components/public/trec-compliance-footer";
import { formatCurrency } from "@/lib/utils";
import type {
  ApartmentMatchResult,
  ExtractedSearchCriteria,
  PublicAgentProfile,
} from "@/types/domain";

interface ChatMessage {
  role: "assistant" | "renter";
  content: string;
}

const DEFAULT_CONSENT_COPY =
  "I understand I am interacting with an AI apartment assistant and consent to sharing my search preferences and contact details with this licensed apartment locator so they may contact me regarding apartment matches and tours.";

const emptyCriteria: ExtractedSearchCriteria = {
  preferred_cities: [],
  preferred_neighborhoods: [],
  commute_destination: null,
  maximum_commute_minutes: null,
  budget_min: null,
  budget_max: null,
  bedroom_count: null,
  bathroom_count: null,
  amenities: [],
  pet_requirements: null,
  parking_requirements: null,
  lifestyle_preferences: null,
  move_in_date: null,
  additional_requirements: null,
};

export function RenterConciergeExperience({
  agent,
}: {
  agent: PublicAgentProfile;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: `Hi! I'm the AI Apartment Concierge for ${
        agent.business_name || agent.full_name
      } (${
        agent.market_focus
      }). Tell me when you're moving, where you work or want to live, your bedroom & budget target, and must-have amenities — no account required to start.`,
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [criteria, setCriteria] =
    useState<ExtractedSearchCriteria>(emptyCriteria);
  const [matches, setMatches] = useState<ApartmentMatchResult[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);

  // Explicit Consent Lead & Tour Request State
  const [tourPropertyId, setTourPropertyId] = useState<string>("");
  const [tourDate, setTourDate] = useState<string>("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [consentChecked, setConsentChecked] = useState(false);
  const [submittingLead, setSubmittingLead] = useState(false);
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [confirmationEmailSent, setConfirmationEmailSent] = useState(false);
  const [leadError, setLeadError] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending]);

  async function sendMessage(textToSend?: string) {
    const msg = (textToSend ?? input).trim();
    if (!msg || sending) return;

    const nextMessages: ChatMessage[] = [
      ...messages,
      { role: "renter", content: msg },
    ];
    setMessages(nextMessages);
    setInput("");
    setSending(true);

    try {
      const res = await fetch(`/api/concierge/${agent.agent_slug}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: msg,
          history: nextMessages,
          currentCriteria: criteria,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content:
              data.error ||
              "Sorry, I couldn't process that search moment. Please try again.",
          },
        ]);
      } else {
        setCriteria(data.criteria);
        setMatches(data.matches || []);
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.assistantReply },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "Network connection interrupted. Please try again.",
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function toggleCompare(id: string) {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleLeadSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLeadError(null);
    if (!consentChecked) {
      setLeadError(
        "Please check the consent box so we have permission to save your contact details."
      );
      return;
    }

    setSubmittingLead(true);
    try {
      const transcript = messages
        .map((m) => `${m.role === "renter" ? "Renter" : "AI Assistant"}: ${m.content}`)
        .join("\n");

      const res = await fetch(`/api/concierge/${agent.agent_slug}/lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          phone: phone || null,
          consentGranted: true,
          consentText: DEFAULT_CONSENT_COPY,
          criteria,
          transcript,
          requestedTourPropertyId: tourPropertyId || null,
          preferredTourDate: tourDate || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLeadError(data.error || "Unable to submit your request.");
      } else {
        setConfirmationEmailSent(Boolean(data.confirmationEmail?.sent));
        setLeadSubmitted(true);
      }
    } catch {
      setLeadError("Network error while sending request.");
    } finally {
      setSubmittingLead(false);
    }
  }

  const comparedMatches = matches.filter((m) =>
    compareIds.includes(m.property_id)
  );

  return (
    <div className="min-h-screen bg-background text-brand-charcoal flex flex-col">
      <SkipToContentLink />

      {/* Branded Locator Header + Explicit AI Disclosure */}
      <header className="border-b border-border bg-white/95 backdrop-blur sticky top-0 z-20">
        <div className="mx-auto max-w-5xl px-4 py-3.5 sm:px-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-brand-charcoal">
                {agent.business_name || `${agent.full_name} — Apartment Locating`}
              </h1>
              <Badge variant="blue" className="rounded-full px-2.5">
                <Bot className="h-3 w-3" />
                AI-Assisted Search Concierge
              </Badge>
            </div>
            <p className="type-supporting mt-0.5">
              Free {agent.market_focus} apartment locating with {agent.full_name}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {agent.phone ? (
              <a
                href={`tel:${agent.phone}`}
                className="inline-flex items-center gap-1 font-medium text-brand-charcoal hover:text-brand-blue-hover transition-colors"
              >
                <Phone className="h-3.5 w-3.5 text-brand-blue" />
                {agent.phone}
              </a>
            ) : null}
            <a
              href={`mailto:${agent.email}`}
              className="inline-flex items-center gap-1 font-medium text-brand-charcoal hover:text-brand-blue-hover transition-colors"
            >
              <Mail className="h-3.5 w-3.5 text-brand-blue" />
              Contact {agent.full_name.split(" ")[0]}
            </a>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 space-y-6"
      >
        {/* Friendly Intro & AI Transparency Card */}
        <div className="rounded-xl border border-border bg-white p-4 sm:p-5 flex flex-col gap-2 shadow-subtle">
          <p className="text-sm text-brand-charcoal leading-relaxed">
            {agent.bio ||
              `Welcome! Describe what you want in plain English to explore verified Dallas–Fort Worth apartments. No signup is required to search.`}
          </p>
          <p className="type-supporting">
            <strong className="text-brand-charcoal">
              AI &amp; Pricing Transparency:
            </strong>{" "}
            You are chatting with an AI assistant grounded strictly in our property database. All prices and specials are subject to leasing office confirmation.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Conversational Chat Panel */}
          <div className="lg:col-span-7 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-brand-blue" />
                  Describe Your Ideal Apartment
                </CardTitle>
                <CardDescription>
                  Mention move-in month, commute or neighborhood, bedrooms, budget, pets, or parking.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  ref={chatScrollRef}
                  role="log"
                  aria-live="polite"
                  aria-label="AI Apartment Concierge chat messages"
                  className="max-h-[380px] overflow-y-auto space-y-3 pr-1 scroll-smooth"
                >
                  {messages.map((m, i) => (
                    <div
                      key={i}
                      className={`flex ${
                        m.role === "renter" ? "justify-end" : "justify-start"
                      }`}
                    >
                      <div
                        className={`max-w-[88%] rounded-xl px-4 py-2.5 text-sm whitespace-pre-line ${
                          m.role === "renter"
                            ? "bg-brand-blue text-white rounded-br-sm"
                            : "bg-brand-gray/65 text-brand-charcoal border border-border rounded-bl-sm"
                        }`}
                      >
                        {m.role === "assistant" ? (
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-brand-blue-hover mb-0.5">
                            AI Assistant
                          </span>
                        ) : null}
                        {m.content}
                      </div>
                    </div>
                  ))}
                  {sending ? (
                    <div className="flex justify-start">
                      <div className="max-w-[88%] rounded-xl rounded-bl-sm px-4 py-2.5 text-sm bg-brand-gray/65 text-brand-slate border border-border animate-pulse">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-brand-blue-hover mb-0.5">
                          AI Assistant
                        </span>
                        Checking verified DFW communities...
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Quick Starter Prompts */}
                {messages.length === 1 ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage(
                          "I’m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym."
                        )
                      }
                      className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1.5 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors text-left"
                    >
                      &ldquo;1BR near Downtown Dallas under $1,500 with covered parking &amp; gym&rdquo;
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage(
                          "Looking for a 2-bedroom in Frisco or Las Colinas under $2,200 with a dog park for March."
                        )
                      }
                      className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1.5 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors text-left"
                    >
                      &ldquo;2BR in Frisco or Las Colinas under $2,200 with dog park&rdquo;
                    </button>
                  </div>
                ) : matches.length > 0 && !sending ? (
                  <div className="flex flex-wrap gap-2">
                    {criteria.pet_requirements === null ? (
                      <>
                        <button
                          type="button"
                          onClick={() => sendMessage("No pets")}
                          className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors"
                        >
                          No pets
                        </button>
                        <button
                          type="button"
                          onClick={() => sendMessage("I have 1 dog under 40 lbs")}
                          className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors"
                        >
                          1 dog under 40 lbs
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage("Which option has the best specials?")
                      }
                      className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors"
                    >
                      Which option has the best specials?
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage("Compare parking across these")
                      }
                      className="rounded-lg border border-border bg-brand-gray/45 px-3 py-1 text-xs text-brand-charcoal hover:border-brand-blue hover:bg-brand-blue-subtle transition-colors"
                    >
                      Compare parking across these
                    </button>
                  </div>
                ) : null}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="flex gap-2"
                >
                  <Input
                    aria-label="Describe your apartment housing needs"
                    placeholder="Type your housing needs or answer a follow-up question..."
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    disabled={sending}
                  />
                  <Button type="submit" disabled={sending || !input.trim()}>
                    <Send className="h-4 w-4" />
                    {sending ? "..." : "Send"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Personalized Apartment Recommendations */}
            {matches.length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="type-subheading">
                    Personalized Recommendations ({matches.length})
                  </h2>
                  {compareIds.length >= 2 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-expanded={showCompareModal}
                      onClick={() => setShowCompareModal((v) => !v)}
                    >
                      <Scale className="h-3.5 w-3.5 text-brand-blue" />
                      {showCompareModal
                        ? "Hide Side-by-Side"
                        : `Compare (${compareIds.length})`}
                    </Button>
                  ) : null}
                </div>

                {showCompareModal && comparedMatches.length >= 2 ? (
                  <Card className="border-brand-blue-border bg-brand-blue-subtle/40">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">
                        Side-by-Side Property Comparison
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {/* Mobile Comparison Cards */}
                      <div className="sm:hidden space-y-2.5">
                        {comparedMatches.map((cm) => (
                          <div
                            key={cm.property_id}
                            className="rounded-lg border border-border bg-white p-3 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-brand-charcoal">
                                {cm.property.property_name}
                              </span>
                              <VerificationBadge status={cm.verification_status} />
                            </div>
                            <p className="text-brand-slate tabular-nums">
                              Est. Base Rent:{" "}
                              <strong className="text-brand-charcoal">
                                {formatCurrency(cm.property.min_rent)}+
                              </strong>
                            </p>
                            <p className="text-brand-slate">
                              Parking:{" "}
                              {cm.property.parking_information || "Ask leasing"}
                            </p>
                          </div>
                        ))}
                      </div>

                      {/* Desktop Comparison Table */}
                      <div className="hidden sm:block overflow-x-auto">
                        <table className="min-w-full text-xs divide-y divide-border">
                          <thead>
                            <tr className="text-left font-semibold text-brand-slate">
                              <th className="py-2 pr-3">Community</th>
                              <th className="py-2 px-3">Est. Base Rent</th>
                              <th className="py-2 px-3">Parking</th>
                              <th className="py-2 pl-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/70">
                            {comparedMatches.map((cm) => (
                              <tr key={cm.property_id}>
                                <td className="py-2 pr-3 font-semibold text-brand-charcoal">
                                  {cm.property.property_name}
                                </td>
                                <td className="py-2 px-3 tabular-nums text-brand-charcoal">
                                  {formatCurrency(cm.property.min_rent)}+
                                </td>
                                <td className="py-2 px-3 text-brand-slate">
                                  {cm.property.parking_information || "Ask leasing"}
                                </td>
                                <td className="py-2 pl-3">
                                  <VerificationBadge
                                    status={cm.verification_status}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                ) : null}

                {matches.map((m) => (
                  <Card key={m.property_id}>
                    <CardContent className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-brand-charcoal">
                              {m.property.property_name}
                            </h3>
                            <VerificationBadge
                              status={m.verification_status}
                              daysSinceVerified={m.property.days_since_verified}
                            />
                          </div>
                          <p className="type-supporting mt-0.5">
                            {m.property.address}, {m.property.city}
                            {m.property.neighborhood
                              ? ` · ${m.property.neighborhood}`
                              : ""}
                          </p>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <span className="text-sm font-semibold text-brand-charcoal tabular-nums">
                            Est. from{" "}
                            {formatCurrency(
                              m.matching_floor_plans[0]?.pricing_min ??
                                m.property.min_rent
                            )}
                            /mo
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            Non-guaranteed estimate
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-brand-slate leading-relaxed">
                        {m.match_explanation}
                      </p>

                      {m.mismatch_reasons.length > 0 ? (
                        <p className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-950">
                          <strong>Heads-up:</strong>{" "}
                          {m.mismatch_reasons.join(" · ")}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap gap-1.5">
                        {m.property.amenities.slice(0, 5).map((a) => (
                          <Badge key={a} variant="default">
                            {a}
                          </Badge>
                        ))}
                      </div>

                      <div className="pt-2.5 border-t border-border/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label
                          htmlFor={`cmp_${m.property_id}`}
                          className="inline-flex items-center gap-2 cursor-pointer text-brand-charcoal font-medium"
                        >
                          <Checkbox
                            id={`cmp_${m.property_id}`}
                            checked={compareIds.includes(m.property_id)}
                            onChange={() => toggleCompare(m.property_id)}
                          />
                          Compare
                        </label>

                        <div className="flex items-center gap-3">
                          {m.property.website_url ? (
                            <a
                              href={m.property.website_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-brand-slate hover:text-brand-charcoal"
                            >
                              Website <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setTourPropertyId(m.property_id)}
                            className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                          >
                            <CalendarClock className="h-3.5 w-3.5" />
                            Request Tour
                          </button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : null}
          </div>

          {/* Right Column: Extracted Preferences + Consented Locator Connection / Tour Request */}
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  Your Live Search Summary
                </CardTitle>
                <CardDescription className="text-xs">
                  Updates automatically as you chat
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs space-y-1.5 text-brand-slate">
                <p>
                  <strong className="text-brand-charcoal">Areas:</strong>{" "}
                  {[
                    ...criteria.preferred_neighborhoods,
                    ...criteria.preferred_cities,
                  ].join(", ") || "Open across DFW"}
                </p>
                {criteria.commute_destination ? (
                  <p>
                    <strong className="text-brand-charcoal">Commute:</strong>{" "}
                    {criteria.commute_destination}
                  </p>
                ) : null}
                <p>
                  <strong className="text-brand-charcoal">Layout:</strong>{" "}
                  {criteria.bedroom_count !== null
                    ? criteria.bedroom_count === 0
                      ? "Studio"
                      : `${criteria.bedroom_count} Bedroom`
                    : "Not specified yet"}
                </p>
                {criteria.bathroom_count !== null ? (
                  <p>
                    <strong className="text-brand-charcoal">Bathrooms:</strong>{" "}
                    {criteria.bathroom_count} Bath
                  </p>
                ) : null}
                <p>
                  <strong className="text-brand-charcoal">Max Budget:</strong>{" "}
                  {criteria.budget_max
                    ? `$${criteria.budget_max.toLocaleString()}/mo`
                    : "Not specified yet"}
                </p>
                <p>
                  <strong className="text-brand-charcoal">Move-In:</strong>{" "}
                  {criteria.move_in_date || "Flexible"}
                </p>
                {criteria.parking_requirements ? (
                  <p>
                    <strong className="text-brand-charcoal">Parking:</strong>{" "}
                    {criteria.parking_requirements}
                  </p>
                ) : null}
                {criteria.pet_requirements ? (
                  <p>
                    <strong className="text-brand-charcoal">Pets:</strong>{" "}
                    {criteria.pet_requirements}
                  </p>
                ) : null}
                {criteria.amenities.length > 0 ? (
                  <p>
                    <strong className="text-brand-charcoal">Amenities:</strong>{" "}
                    {criteria.amenities.join(", ")}
                  </p>
                ) : null}
                {criteria.lifestyle_preferences ? (
                  <p>
                    <strong className="text-brand-charcoal">Lifestyle:</strong>{" "}
                    {criteria.lifestyle_preferences}
                  </p>
                ) : null}
              </CardContent>
            </Card>

            <Card className="border-brand-blue-border">
              <CardHeader>
                <CardTitle className="text-base">
                  Connect with {agent.full_name} &amp; Request Tours
                </CardTitle>
                <CardDescription>
                  Save your shortlist, verify today&apos;s live leasing specials, or request property tours (100% free for renters).
                </CardDescription>
              </CardHeader>
              <CardContent>
                {leadSubmitted ? (
                  <div className="space-y-4">
                    <StatusBanner
                      variant="success"
                      title="You're one step closer to your next apartment!"
                    >
                      <p className="text-xs leading-relaxed">
                        {agent.full_name} has received your preferences and shortlist
                        {confirmationEmailSent
                          ? ` — and we just sent a confirmation summary to ${email}.`
                          : "."}
                      </p>
                    </StatusBanner>

                    <div className="rounded-lg border border-brand-blue-border bg-brand-blue-subtle/60 p-3.5 text-xs text-brand-charcoal space-y-1.5">
                      <p className="font-semibold flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-brand-blue shrink-0" />
                        Expect a text or email within 24 hours
                      </p>
                      <p className="text-brand-slate leading-relaxed">
                        Not seeing a message? Check your email spam folder or unknown sender filter in your messaging app.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        What to expect next
                      </p>
                      <ol className="space-y-2 text-xs text-brand-slate">
                        <li className="flex items-start gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-charcoal text-[10px] font-semibold text-white">
                            1
                          </span>
                          <span>
                            <strong className="text-brand-charcoal">Live verification:</strong>{" "}
                            {agent.full_name} confirms current pricing, specials, and fees directly with leasing offices.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-charcoal text-[10px] font-semibold text-white">
                            2
                          </span>
                          <span>
                            <strong className="text-brand-charcoal">Curated shortlist:</strong>{" "}
                            You receive a mobile-friendly comparison report tailored to your priorities.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-charcoal text-[10px] font-semibold text-white">
                            3
                          </span>
                          <span>
                            <strong className="text-brand-charcoal">Tours &amp; move-in support:</strong>{" "}
                            Scheduled tours, smooth application guidance, and a stress-free move-in checklist.
                          </span>
                        </li>
                      </ol>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-border">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 text-brand-blue" />
                        Helpful guides while you wait
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        <Link
                          href="/guides/move-in-checklist"
                          target="_blank"
                          rel="noreferrer"
                          className="group flex items-center justify-between rounded-lg border border-border bg-brand-gray/35 px-3 py-2 text-xs transition-colors hover:border-brand-blue hover:bg-brand-blue-subtle/50"
                        >
                          <span>
                            <strong className="text-brand-charcoal block">
                              The Move-In Checklist
                            </strong>
                            <span className="text-muted-foreground">
                              Documents, screening &amp; hidden fees
                            </span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-brand-slate group-hover:text-brand-blue shrink-0" />
                        </Link>
                        <Link
                          href="/guides/total-rent-budget"
                          target="_blank"
                          rel="noreferrer"
                          className="group flex items-center justify-between rounded-lg border border-border bg-brand-gray/35 px-3 py-2 text-xs transition-colors hover:border-brand-blue hover:bg-brand-blue-subtle/50"
                        >
                          <span>
                            <strong className="text-brand-charcoal block">
                              Building a Total Rent Budget
                            </strong>
                            <span className="text-muted-foreground">
                              All monthly costs beyond base rent
                            </span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-brand-slate group-hover:text-brand-blue shrink-0" />
                        </Link>
                        <Link
                          href="/guides/leasing-specials"
                          target="_blank"
                          rel="noreferrer"
                          className="group flex items-center justify-between rounded-lg border border-border bg-brand-gray/35 px-3 py-2 text-xs transition-colors hover:border-brand-blue hover:bg-brand-blue-subtle/50"
                        >
                          <span>
                            <strong className="text-brand-charcoal block">
                              Lower Your Monthly Rent
                            </strong>
                            <span className="text-muted-foreground">
                              Net effective rent calculator &amp; specials
                            </span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-brand-slate group-hover:text-brand-blue shrink-0" />
                        </Link>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-border text-xs">
                      {agent.phone ? (
                        <a
                          href={`tel:${agent.phone}`}
                          className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          Call/Text {agent.phone}
                        </a>
                      ) : null}
                      <a
                        href={`mailto:${agent.email}`}
                        className="inline-flex items-center gap-1 font-semibold text-brand-blue-hover hover:underline"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Email {agent.full_name.split(" ")[0]}
                      </a>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleLeadSubmit} className="space-y-3.5">
                    {leadError ? (
                      <StatusBanner variant="error">{leadError}</StatusBanner>
                    ) : null}

                    <div>
                      <Label htmlFor="r_name">Your Name *</Label>
                      <Input
                        id="r_name"
                        required
                        placeholder="Alex Morgan"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="r_email">Email *</Label>
                        <Input
                          id="r_email"
                          type="email"
                          required
                          placeholder="alex@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="r_phone">Mobile Phone</Label>
                        <Input
                          id="r_phone"
                          type="tel"
                          placeholder="(214) 555-0190"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                        />
                      </div>
                    </div>

                    {matches.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="r_tour_prop">
                            Optional Tour Property
                          </Label>
                          <Select
                            id="r_tour_prop"
                            className="text-xs"
                            value={tourPropertyId}
                            onChange={(e) => setTourPropertyId(e.target.value)}
                          >
                            <option value="">Just send verified shortlist</option>
                            {matches.map((m) => (
                              <option key={m.property_id} value={m.property_id}>
                                {m.property.property_name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div>
                          <Label htmlFor="r_tour_date">Preferred Tour Date</Label>
                          <Input
                            id="r_tour_date"
                            type="date"
                            value={tourDate}
                            onChange={(e) => setTourDate(e.target.value)}
                          />
                        </div>
                      </div>
                    ) : null}

                    <label
                      htmlFor="r_consent"
                      className="flex items-start gap-2.5 rounded-lg border border-border bg-brand-gray/45 p-3 text-xs text-brand-slate cursor-pointer"
                    >
                      <Checkbox
                        id="r_consent"
                        className="mt-0.5"
                        checked={consentChecked}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                      />
                      <span>{DEFAULT_CONSENT_COPY}</span>
                    </label>

                    <Button
                      type="submit"
                      className="w-full"
                      disabled={submittingLead}
                    >
                      {submittingLead
                        ? "Sending..."
                        : tourPropertyId
                        ? "Send Preferences & Request Tour"
                        : "Send My Preferences to Locator"}
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
      <TrecComplianceFooter agent={agent} />
    </div>
  );
}
