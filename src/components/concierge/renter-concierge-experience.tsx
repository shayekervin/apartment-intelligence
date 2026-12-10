"use client";

import React, { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Badge,
  Input,
  Label,
  VerificationBadge,
} from "@/components/ui/primitives";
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
    <div className="min-h-screen bg-slate-50">
      {/* Branded Locator Header + Explicit AI Disclosure */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-20">
        <div className="mx-auto max-w-5xl px-4 py-3.5 sm:px-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold text-slate-900">
                {agent.business_name || `${agent.full_name} — Apartment Locating`}
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-teal-800/25 bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-900">
                <Bot className="h-3 w-3" />
                AI-Assisted Search Concierge
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Free {agent.market_focus} apartment locating with {agent.full_name}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {agent.phone ? (
              <a
                href={`tel:${agent.phone}`}
                className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-teal-800"
              >
                <Phone className="h-3.5 w-3.5 text-teal-700" />
                {agent.phone}
              </a>
            ) : null}
            <a
              href={`mailto:${agent.email}`}
              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-teal-800"
            >
              <Mail className="h-3.5 w-3.5 text-teal-700" />
              Contact {agent.full_name.split(" ")[0]}
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 space-y-6">
        {/* Friendly Intro & AI Transparency Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-2">
          <p className="text-sm text-slate-800">
            {agent.bio ||
              `Welcome! Describe what you want in plain English to explore verified Dallas–Fort Worth apartments. No signup is required to search.`}
          </p>
          <p className="text-xs text-slate-500">
            <strong>AI & Pricing Transparency:</strong> You are chatting with an AI assistant grounded strictly in our property database. All prices and specials are subject to leasing office confirmation.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Conversational Chat Panel */}
          <div className="lg:col-span-7 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-teal-800" />
                  Describe Your Ideal Apartment
                </CardTitle>
                <CardDescription>
                  Mention move-in month, commute or neighborhood, bedrooms, budget, pets, or parking.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  ref={chatScrollRef}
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
                        className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-line ${
                          m.role === "renter"
                            ? "bg-teal-800 text-white"
                            : "bg-slate-100 text-slate-800 border border-slate-200/80"
                        }`}
                      >
                        {m.role === "assistant" ? (
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-teal-800 mb-0.5">
                            AI Assistant
                          </span>
                        ) : null}
                        {m.content}
                      </div>
                    </div>
                  ))}
                  {sending ? (
                    <div className="flex justify-start">
                      <div className="max-w-[88%] rounded-2xl px-4 py-2.5 text-sm bg-slate-100 text-slate-600 border border-slate-200/80 animate-pulse">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-teal-800 mb-0.5">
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
                      className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50 text-left"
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
                      className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50 text-left"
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
                          className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50"
                        >
                          No pets
                        </button>
                        <button
                          type="button"
                          onClick={() => sendMessage("I have 1 dog under 40 lbs")}
                          className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50"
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
                      className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50"
                    >
                      Which option has the best specials?
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage("Compare parking across these")
                      }
                      className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 hover:border-teal-700 hover:bg-teal-50/50"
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
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Personalized Recommendations ({matches.length})
                  </h2>
                  {compareIds.length >= 2 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setShowCompareModal((v) => !v)}
                    >
                      <Scale className="h-3.5 w-3.5 text-teal-800" />
                      {showCompareModal
                        ? "Hide Side-by-Side"
                        : `Compare (${compareIds.length})`}
                    </Button>
                  ) : null}
                </div>

                {showCompareModal && comparedMatches.length >= 2 ? (
                  <Card className="border-teal-800/30 bg-teal-50/30">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">
                        Side-by-Side Property Comparison
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="overflow-x-auto">
                      <table className="min-w-full text-xs divide-y divide-slate-200">
                        <thead>
                          <tr className="text-left font-semibold text-slate-600">
                            <th className="py-2 pr-3">Community</th>
                            <th className="py-2 px-3">Est. Base Rent</th>
                            <th className="py-2 px-3">Parking</th>
                            <th className="py-2 pl-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {comparedMatches.map((cm) => (
                            <tr key={cm.property_id}>
                              <td className="py-2 pr-3 font-semibold text-slate-900">
                                {cm.property.property_name}
                              </td>
                              <td className="py-2 px-3 tabular-nums">
                                {formatCurrency(cm.property.min_rent)}+
                              </td>
                              <td className="py-2 px-3">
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
                    </CardContent>
                  </Card>
                ) : null}

                {matches.map((m) => (
                  <Card key={m.property_id}>
                    <CardContent className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-slate-900">
                              {m.property.property_name}
                            </h3>
                            <VerificationBadge
                              status={m.verification_status}
                              daysSinceVerified={m.property.days_since_verified}
                            />
                          </div>
                          <p className="text-xs text-slate-500">
                            {m.property.address}, {m.property.city}
                            {m.property.neighborhood
                              ? ` · ${m.property.neighborhood}`
                              : ""}
                          </p>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <span className="text-sm font-semibold text-slate-900 tabular-nums">
                            Est. from{" "}
                            {formatCurrency(
                              m.matching_floor_plans[0]?.pricing_min ??
                                m.property.min_rent
                            )}
                            /mo
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            Non-guaranteed estimate
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700">
                        {m.match_explanation}
                      </p>

                      {m.mismatch_reasons.length > 0 ? (
                        <p className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900">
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

                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                          <input
                            type="checkbox"
                            checked={compareIds.includes(m.property_id)}
                            onChange={() => toggleCompare(m.property_id)}
                            className="rounded border-slate-300 text-teal-800"
                          />
                          Compare
                        </label>

                        <div className="flex items-center gap-3">
                          {m.property.website_url ? (
                            <a
                              href={m.property.website_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"
                            >
                              Website <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setTourPropertyId(m.property_id)}
                            className="inline-flex items-center gap-1 font-semibold text-teal-800 hover:underline"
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
              <CardContent className="text-xs space-y-1.5 text-slate-700">
                <p>
                  <strong>Areas:</strong>{" "}
                  {[
                    ...criteria.preferred_neighborhoods,
                    ...criteria.preferred_cities,
                  ].join(", ") || "Open across DFW"}
                </p>
                {criteria.commute_destination ? (
                  <p>
                    <strong>Commute:</strong> {criteria.commute_destination}
                  </p>
                ) : null}
                <p>
                  <strong>Layout:</strong>{" "}
                  {criteria.bedroom_count !== null
                    ? criteria.bedroom_count === 0
                      ? "Studio"
                      : `${criteria.bedroom_count} Bedroom`
                    : "Not specified yet"}
                </p>
                {criteria.bathroom_count !== null ? (
                  <p>
                    <strong>Bathrooms:</strong> {criteria.bathroom_count} Bath
                  </p>
                ) : null}
                <p>
                  <strong>Max Budget:</strong>{" "}
                  {criteria.budget_max
                    ? `$${criteria.budget_max.toLocaleString()}/mo`
                    : "Not specified yet"}
                </p>
                <p>
                  <strong>Move-In:</strong>{" "}
                  {criteria.move_in_date || "Flexible"}
                </p>
                {criteria.parking_requirements ? (
                  <p>
                    <strong>Parking:</strong> {criteria.parking_requirements}
                  </p>
                ) : null}
                {criteria.pet_requirements ? (
                  <p>
                    <strong>Pets:</strong> {criteria.pet_requirements}
                  </p>
                ) : null}
                {criteria.amenities.length > 0 ? (
                  <p>
                    <strong>Amenities:</strong> {criteria.amenities.join(", ")}
                  </p>
                ) : null}
                {criteria.lifestyle_preferences ? (
                  <p>
                    <strong>Lifestyle:</strong> {criteria.lifestyle_preferences}
                  </p>
                ) : null}
              </CardContent>
            </Card>

            <Card className="border-teal-800/30">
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
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950 space-y-2">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                      Preferences &amp; Request Sent!
                    </div>
                    <p className="text-xs text-emerald-900">
                      {agent.full_name} now has your apartment preferences and shortlist and will confirm current pricing and tour availability with you shortly.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleLeadSubmit} className="space-y-3.5">
                    {leadError ? (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                        {leadError}
                      </div>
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
                          <select
                            id="r_tour_prop"
                            value={tourPropertyId}
                            onChange={(e) => setTourPropertyId(e.target.value)}
                            className="flex h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                          >
                            <option value="">Just send verified shortlist</option>
                            {matches.map((m) => (
                              <option key={m.property_id} value={m.property_id}>
                                {m.property.property_name}
                              </option>
                            ))}
                          </select>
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

                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-800"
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
