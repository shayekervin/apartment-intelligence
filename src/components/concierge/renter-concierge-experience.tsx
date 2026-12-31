"use client";

import type { MatchCounts } from "@/types/domain";
import { GroundedValue } from "@/components/ui/grounded-value";
import { MatchRationaleSection } from "@/components/ui/match-rationale";
import { MatchRankAndChips } from "@/components/ui/match-rank-chips";
import React, { useState, useRef } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  Heart,
  Link2,
  Mail,
  Phone,
  Search,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Badge,
  Checkbox,
  Input,
  Label,
  Select,
  StatusBadge,
  Textarea,
  getNeighborhoodInputClassName,
} from "@/components/ui/primitives";
import { formatMatchDenominator } from "@/lib/provenance";
import { SkipToContentLink } from "@/components/ui/workspace-primitives";
import { TrecComplianceFooter } from "@/components/public/trec-compliance-footer";
import {
  computeSoftBudget,
  defaultShowStretch,
  formatStretchChipLabel,
} from "@/lib/config/budget";
import {
  MOVE_IN_MONTH_NAMES,
  defaultMoveInYearForMonth,
  formatMoveInMonthYear,
  getChicagoYearMonth,
  getMoveInYearOptions,
  inferMoveInWindow,
  validateMoveInMonthYear,
} from "@/lib/config/move-in";
import { cn, formatCurrency } from "@/lib/utils";
import { summarizeLeadIntake } from "@/lib/services/lead-intake";
import type {
  ExtractedSearchCriteria,
  PetsRequired,
  PublicAgentProfile,
} from "@/types/domain";
import type { RenterChoice } from "@/lib/services/renter-choices";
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
  budget_basis: "unknown",
  budget_soft: null,
  bedroom_count: null,
  bathroom_count: null,
  amenities: [],
  pet_requirements: null,
  pets_required: "unknown",
  parking_requirements: null,
  parking_required: null,
  lifestyle_preferences: null,
  move_in_date: null,
  move_in_month: null,
  move_in_year: null,
  move_in_flexible: false,
  additional_requirements: null,
  field_provenance: {},
};

export interface RenterInitialSession {
  criteria: ExtractedSearchCriteria;
  matches: RenterChoice[];
  matchCounts: MatchCounts | null;
  noResultsMessage?: string | null;
  shortlistIds: string[];
  showStretch: boolean;
  step: 0 | 1;
  resumeToken: string;
  resumeExpiresAt: string;
}

export function RenterPreferencesForm({
  criteria,
  onSearch,
}: {
  criteria: ExtractedSearchCriteria;
  onSearch: (c: ExtractedSearchCriteria) => void;
}) {
  const initialMoveIn = inferMoveInWindow(criteria.move_in_date);
  const initialMonth =
    criteria.move_in_month ?? initialMoveIn.month ?? null;
  const initialYear =
    criteria.move_in_year ??
    (initialMonth !== null ? initialMoveIn.year ?? defaultMoveInYearForMonth(initialMonth) : null);

  const [areasValue, setAreasValue] = useState(
    criteria.preferred_neighborhoods.join(", "),
  );
  const [moveInMonth, setMoveInMonth] = useState<string>(
    initialMonth !== null ? String(initialMonth) : "",
  );
  const [moveInYear, setMoveInYear] = useState<string>(
    initialYear !== null ? String(initialYear) : "",
  );
  const [moveInError, setMoveInError] = useState<string>("");

  const hasAreasValue = areasValue.trim().length > 0;
  const parsedSelectedYear = moveInYear ? Number(moveInYear) : null;
  const yearOptions = getMoveInYearOptions(undefined, parsedSelectedYear);

  function handleMonthChange(nextMonth: string) {
    setMoveInMonth(nextMonth);
    setMoveInError("");
    if (!nextMonth) {
      setMoveInYear("");
      return;
    }
    const monthNum = Number(nextMonth);
    const current = getChicagoYearMonth();
    const existingYearNum = moveInYear ? Number(moveInYear) : null;
    if (
      existingYearNum === null ||
      !Number.isInteger(existingYearNum) ||
      existingYearNum < current.year ||
      (existingYearNum === current.year && monthNum < current.month)
    ) {
      setMoveInYear(String(defaultMoveInYearForMonth(monthNum)));
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const num = (key: string) => (field(key) ? Number(field(key)) : null);
    const list = (key: string) =>
      field(key)
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    const monthNum = moveInMonth ? Number(moveInMonth) : null;
    const yearNum = moveInYear ? Number(moveInYear) : null;
    const moveValidation = validateMoveInMonthYear(monthNum, yearNum);
    if (!moveValidation.valid) {
      setMoveInError(moveValidation.error);
      return;
    }
    setMoveInError("");
    const moveText =
      monthNum !== null && yearNum !== null
        ? formatMoveInMonthYear(monthNum, yearNum)
        : null;
    const rawPetsEnum = field("pets_required");
    const petsRequired: PetsRequired =
      rawPetsEnum === "none" ||
      rawPetsEnum === "dog" ||
      rawPetsEnum === "cat" ||
      rawPetsEnum === "other"
        ? rawPetsEnum
        : "unknown";
    const parkingChoice = field("parking_choice");
    const parkingRequired =
      parkingChoice === "required" || parkingChoice === "covered"
        ? true
        : parkingChoice === "none"
          ? false
          : null;
    const parkingRequirements =
      parkingChoice === "covered"
        ? "Covered"
        : field("parking") || null;

    const provenance = { ...(criteria.field_provenance ?? {}) };
    if (monthNum !== null && yearNum !== null && moveText) {
      provenance.move_in_month = {
        source_span: moveText,
        confidence: 1,
        method: "literal",
      };
      provenance.move_in_year = {
        source_span: moveText,
        confidence: 1,
        method: "literal",
      };
    } else {
      delete provenance.move_in_month;
      delete provenance.move_in_year;
    }

    onSearch({
      ...criteria,
      preferred_cities: list("cities"),
      budget_max: num("budget"),
      budget_soft: null,
      bedroom_count: num("beds"),
      bathroom_count: num("baths"),
      move_in_date: moveText,
      move_in_month: monthNum,
      move_in_year: yearNum,
      move_in_flexible: monthNum !== null ? Boolean(criteria.move_in_flexible) : false,
      preferred_neighborhoods: list("areas"),
      pet_requirements: field("pets") || null,
      pets_required: petsRequired,
      amenities: list("amenities"),
      parking_requirements: parkingRequirements,
      parking_required: parkingRequired,
      additional_requirements: field("other") || null,
      commute_destination: field("destination") || null,
      maximum_commute_minutes: num("minutes"),
      field_provenance: provenance,
    });
  }

  const defaultParkingChoice =
    criteria.parking_requirements &&
    /cover|garage/i.test(criteria.parking_requirements)
      ? "covered"
      : criteria.parking_required === true
        ? "required"
        : criteria.parking_required === false
          ? "none"
          : "";

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-4 sm:gap-y-3">
        <Label>
          Preferred cities
          <Input
            name="cities"
            className="mt-1.5 text-base sm:text-sm"
            placeholder="Dallas, Irving"
            maxLength={180}
            defaultValue={criteria.preferred_cities.join(", ")}
          />
        </Label>
        <Label>
          Max rent ($/mo)
          <Input
            name="budget"
            type="number"
            min={1}
            max={50000}
            inputMode="numeric"
            className="mt-1.5 text-base sm:text-sm"
            placeholder="1,800"
            defaultValue={criteria.budget_max ?? ""}
          />
        </Label>
        <Label>
          Bedrooms
          <Select
            name="beds"
            className="mt-1.5 text-base sm:text-sm"
            defaultValue={criteria.bedroom_count ?? ""}
          >
            <option value="">Any layout</option>
            {Array.from({ length: 11 }, (_, n) => (
              <option key={n} value={n}>
                {n === 0 ? "Studio" : n + " bed"}
              </option>
            ))}
          </Select>
        </Label>
        <Label>
          Min. bathrooms
          <Input
            type="number"
            inputMode="decimal"
            name="baths"
            className="mt-1.5 text-base sm:text-sm"
            min={0.5}
            step={0.5}
            max={10}
            placeholder="Any"
            defaultValue={criteria.bathroom_count ?? ""}
          />
        </Label>
        <Label>
          Move-in month
          <Select
            name="move_in_month"
            className="mt-1.5 text-base sm:text-sm"
            value={moveInMonth}
            onChange={(e) => handleMonthChange(e.target.value)}
          >
            <option value="">Select month</option>
            {MOVE_IN_MONTH_NAMES.map((name, idx) => (
              <option key={name} value={String(idx + 1)}>
                {name}
              </option>
            ))}
          </Select>
        </Label>
        <Label>
          Move-in year{moveInMonth ? " *" : ""}
          <Select
            name="move_in_year"
            className="mt-1.5 text-base sm:text-sm"
            value={moveInYear}
            required={moveInMonth !== ""}
            aria-required={moveInMonth !== ""}
            onChange={(e) => {
              setMoveInYear(e.target.value);
              setMoveInError("");
            }}
          >
            <option value="">Select year</option>
            {yearOptions.map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </Select>
        </Label>
        {moveInError ? (
          <p role="alert" className="col-span-2 text-xs font-medium text-red-700">
            {moveInError}
          </p>
        ) : null}
        <Label className="col-span-2">
          Neighborhoods
          <Input
            name="areas"
            className={cn(
              "mt-1.5 text-base sm:text-sm",
              getNeighborhoodInputClassName(hasAreasValue),
            )}
            data-field-state={hasAreasValue ? "value" : "placeholder"}
            placeholder="Uptown"
            maxLength={180}
            value={areasValue}
            onChange={(e) => setAreasValue(e.target.value)}
          />
        </Label>
        <Label>
          Pets
          <Select
            name="pets_required"
            className="mt-1.5 text-base sm:text-sm"
            defaultValue={criteria.pets_required ?? "unknown"}
          >
            <option value="unknown">Select pet status</option>
            <option value="none">No pets</option>
            <option value="dog">Dog</option>
            <option value="cat">Cat</option>
            <option value="other">Other pet</option>
          </Select>
        </Label>
        <Label>
          Parking
          <Select
            name="parking_choice"
            className="mt-1.5 text-base sm:text-sm"
            defaultValue={defaultParkingChoice}
          >
            <option value="">No preference</option>
            <option value="required">Parking required</option>
            <option value="covered">Covered / garage required</option>
            <option value="none">No parking needed</option>
          </Select>
        </Label>
      </div>
      <details
        className="border-y py-4"
        open={
          !!(
            criteria.pet_requirements ||
            criteria.amenities.length ||
            criteria.commute_destination ||
            criteria.additional_requirements ||
            criteria.maximum_commute_minutes
          )
        }
      >
        <summary className="cursor-pointer font-medium text-brand-blue">
          Commute, amenities and more
        </summary>
        <div className="grid gap-3 sm:grid-cols-2 mt-4">
          <Label>
            Pet details (breed / weight)
            <Input
              name="pets"
              maxLength={150}
              defaultValue={criteria.pet_requirements ?? ""}
              placeholder="One 40 lb dog"
            />
          </Label>
          <Label>
            Parking notes
            <Input
              name="parking"
              maxLength={150}
              defaultValue={criteria.parking_requirements ?? ""}
              placeholder="EV charger, carport"
            />
          </Label>
          <Label>
            Commute to
            <Input
              name="destination"
              maxLength={150}
              defaultValue={criteria.commute_destination ?? ""}
              placeholder="Downtown Dallas"
            />
          </Label>
          <Label>
            Max commute (minutes)
            <Input
              name="minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={180}
              defaultValue={criteria.maximum_commute_minutes ?? ""}
            />
          </Label>
          <Label className="sm:col-span-2">
            Amenities
            <Input
              name="amenities"
              maxLength={300}
              defaultValue={criteria.amenities.join(", ")}
              placeholder="Gym, pool, in-unit laundry"
            />
          </Label>
          <Label className="sm:col-span-2">
            Other needs
            <Textarea
              name="other"
              maxLength={800}
              defaultValue={criteria.additional_requirements ?? ""}
            />
          </Label>
        </div>
      </details>
      <Button className="w-full" size="lg">
        <Search size={17} />
        Find apartments
      </Button>
    </form>
  );
}

function layout(plan: RenterChoice["plans"][number]) {
  return [
    plan.beds === 0 ? "Studio" : plan.beds + " bed",
    plan.baths + " bath",
    plan.sqft && plan.sqft + " sq ft",
  ]
    .filter(Boolean)
    .join(" · ");
}

function Compare({ picks }: { picks: RenterChoice[] }) {
  const rows: [string, (p: RenterChoice) => React.ReactNode][] = [
    ["Base rent", (p) => <GroundedValue value={p.plans[0].rent} verifiedAt={p.verification_date} />],
    ["Layout", (p) => layout(p.plans[0])],
    ["Location", (p) => p.address + ", " + p.city],
    ["Parking", (p) => p.parking || "Confirm with locator"],
    ["Pets", (p) => p.pets || "Confirm with locator"],
    ["Amenities", (p) => p.amenities.join(", ") || "Confirm with locator"],
  ];
  return (
    <div className="overflow-x-auto rounded-xl border" tabIndex={0}>
      <table className="w-full text-left text-xs">
        <caption className="text-left font-semibold p-3">
          Your picks · lowest matching base rent
        </caption>
        <thead className="bg-brand-gray">
          <tr>
            <th className="p-3">Compare</th>
            {picks.map((p) => (
              <th key={p.id} className="p-3 min-w-32">
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-t align-top">
              <th scope="row" className="p-3">
                {label}
              </th>
              {picks.map((p) => (
                <td key={p.id} className="p-3">
                  {value(p)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RenterStretchToggle({
  showStretch,
  budgetSoft,
  onToggle,
  disabled,
}: {
  showStretch: boolean;
  budgetSoft: number | null | undefined;
  onToggle: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Label className="mb-0 inline-flex cursor-pointer items-center gap-2 font-medium text-brand-charcoal">
      <Checkbox
        checked={showStretch}
        disabled={disabled}
        onChange={(e) => onToggle(e.currentTarget.checked)}
      />
      <span>
        Show stretch
        {budgetSoft != null ? (
          <span className="ml-1 font-normal text-brand-slate">
            (up to {formatCurrency(budgetSoft)}/mo)
          </span>
        ) : null}
      </span>
    </Label>
  );
}

export function RenterChoiceCard({
  choice: p,
  showStretch,
  saved,
  disablePick,
  tourSelected,
  onTogglePick,
  onToggleTour,
}: {
  choice: RenterChoice;
  showStretch: boolean;
  saved: boolean;
  disablePick: boolean;
  tourSelected: boolean;
  onTogglePick: () => void;
  onToggleTour: () => void;
}) {
  const visiblePlans = showStretch
    ? p.plans
    : p.plans.filter((plan) => !plan.is_stretch);
  const hasPlanChip = visiblePlans.some(
    (plan) => plan.is_stretch && plan.stretch_over_by != null,
  );

  return (
    <article
      className={
        "space-y-3 rounded-xl border p-4 " +
        (saved ? "border-brand-blue bg-blue-50/40" : "")
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span data-match-tier={p.match_tier} className="inline-flex">
              {p.match_tier === "verified" ? (
                <StatusBadge
                  label="Confirmed this week"
                  variant="emerald"
                  status="verified"
                  icon={<CheckCircle2 className="h-3 w-3" />}
                />
              ) : (
                <StatusBadge
                  label="Unconfirmed — confirm rate"
                  variant="amber"
                  status="unconfirmed"
                  icon={<Clock className="h-3 w-3" />}
                />
              )}
            </span>
          </div>
          <MatchRankAndChips rank={p.rank} chips={p.reason_chips} />
          <h2 className="text-lg font-bold">
            {p.name} {p.demo && "· Demo"}
          </h2>
          <p className="text-xs text-brand-slate">
            {p.address}, {p.city}
          </p>
        </div>
        {showStretch && p.is_stretch && p.stretch_over_by != null && !hasPlanChip && (
          <Badge variant="amber">
            {formatStretchChipLabel(p.stretch_over_by)}
          </Badge>
        )}
      </div>
      {visiblePlans.map((plan, index) => (
        <div
          key={index}
          className="flex flex-wrap justify-between gap-2 border-t pt-3"
        >
          <div>
            <strong>{plan.name}</strong>
            <p className="text-xs text-brand-slate">{layout(plan)}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <strong>
              <GroundedValue value={plan.rent} verifiedAt={p.verification_date} />
            </strong>
            {showStretch && plan.is_stretch && plan.stretch_over_by != null && (
              <Badge variant="amber">
                {formatStretchChipLabel(plan.stretch_over_by)}
              </Badge>
            )}
          </div>
        </div>
      ))}
      {p.amenities.length > 0 && (
        <p className="text-xs text-brand-slate">
          {p.amenities.slice(0, 5).join(" · ")}
        </p>
      )}
      <MatchRationaleSection rationale={p.rationale} compact />
      {(p.warnings.length > 0 || p.pets || p.parking) && (
        <details className="text-xs leading-5">
          <summary className="cursor-pointer font-medium">
            Details to confirm
          </summary>
          {p.pets && <p>Pets · {p.pets}</p>}
          {p.parking && <p>Parking · {p.parking}</p>}
          {p.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={saved ? "default" : "outline"}
          aria-pressed={saved}
          disabled={disablePick}
          onClick={onTogglePick}
        >
          <Heart size={15} fill={saved ? "currentColor" : "none"} />
          {saved ? "Picked" : "Pick home"}
        </Button>
        <Button
          size="sm"
          variant={tourSelected ? "dark" : "outline"}
          aria-pressed={tourSelected}
          onClick={onToggleTour}
        >
          <CalendarDays size={15} />
          {tourSelected ? "Remove tour" : "Request tour"}
        </Button>
      </div>
    </article>
  );
}

export function RenterConciergeExperience({
  agent,
  initialSession = null,
  sessionExpired = false,
}: {
  agent: PublicAgentProfile;
  initialSession?: RenterInitialSession | null;
  sessionExpired?: boolean;
}) {
  const startCriteria = initialSession?.criteria ?? emptyCriteria;
  const [step, setStep] = useState<number>(initialSession?.step ?? 0);
  const [chat, setChat] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [criteria, setCriteria] = useState<ExtractedSearchCriteria>(startCriteria);
  const [showStretch, setShowStretch] = useState(() =>
    initialSession
      ? initialSession.showStretch
      : defaultShowStretch(startCriteria.budget_soft),
  );
  const [gatePrompt, setGatePrompt] = useState<string | null>(null);
  const [matches, setMatches] = useState<RenterChoice[]>(
    initialSession?.matches ?? [],
  );
  const [matchCounts, setMatchCounts] = useState<MatchCounts | null>(
    initialSession?.matchCounts ?? null,
  );
  const [noResultsMessage, setNoResultsMessage] = useState<string | null>(
    initialSession?.noResultsMessage ?? null,
  );
  const [selected, setSelected] = useState<string[]>(
    initialSession?.shortlistIds ?? [],
  );
  const [tour, setTour] = useState("");
  const [date, setDate] = useState("");
  const [contact, setContact] = useState({
    fullName: "",
    email: "",
    phone: "",
  });
  const [resumeToken, setResumeToken] = useState<string | null>(
    initialSession?.resumeToken ?? null,
  );
  const [resumeExpiresAt, setResumeExpiresAt] = useState<string | null>(
    initialSession?.resumeExpiresAt ?? null,
  );
  const [resumeLinkUrl, setResumeLinkUrl] = useState<string | null>(null);
  const [resumeNotice, setResumeNotice] = useState<string>("");
  const [optionalSavedOnly, setOptionalSavedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const main = useRef<HTMLElement>(null);
  const consentText =
    DEFAULT_CONSENT_COPY +
    (messages.length
      ? " I also agree to share this chat with my locator."
      : "");
  const first = agent.full_name.split(" ")[0];
  const visibleMatches = showStretch
    ? matches
    : matches.filter((p) => !p.is_stretch);
  const picks = selected.flatMap((id) => matches.filter((p) => p.id === id));
  const requested = matches.find((p) => p.id === tour);
  const isTourRequest = Boolean(requested);
  const summary = summarizeLeadIntake({}, criteria);
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Chicago",
  }).format(new Date());
  const formResetKey = [
    resumeToken ?? "local",
    criteria.preferred_cities.join(","),
    criteria.preferred_neighborhoods.join(","),
    criteria.budget_max ?? "",
    criteria.bedroom_count ?? "",
    criteria.move_in_month ?? "",
    criteria.move_in_year ?? "",
    criteria.pets_required ?? "unknown",
  ].join("|");

  function syncSessionUrl(token: string) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("session", token);
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  async function saveAndCopyResumeLink(overrides?: {
    criteria?: ExtractedSearchCriteria;
    shortlistIds?: string[];
    showStretch?: boolean;
  }) {
    const data = await post("session", {
      criteria: overrides?.criteria ?? criteria,
      shortlistIds: overrides?.shortlistIds ?? selected,
      showStretch: overrides?.showStretch ?? showStretch,
    });
    if (data.token) {
      setResumeToken(data.token);
      setResumeExpiresAt(data.expiresAt ?? null);
      syncSessionUrl(data.token);
      const absoluteUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${data.urlPath}`
          : String(data.urlPath);
      setResumeLinkUrl(absoluteUrl);
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(absoluteUrl);
          setResumeNotice("Resume link copied · valid for 7 days (no personal info in link).");
          return;
        }
      } catch {
        // Fallback below keeps the URL visible for manual copy.
      }
      setResumeNotice("7-day resume link ready below (no personal info in link).");
    }
  }
  function go(n: number) {
    setStep(n);
    setError("");
    requestAnimationFrame(() => {
      main.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }
  function requestTour(id: string) {
    setTour(id);
    setDate("");
  }
  async function post(path: string, body: object) {
    const response = await fetch(
      "/api/concierge/" + encodeURIComponent(agent.agent_slug) + "/" + path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const data = await response.json();
    if (!response.ok)
      throw Error(data.error || "We couldn't complete that request.");
    return data;
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof SyntaxError)
          ? e.message
          : "Please check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function search(input?: ExtractedSearchCriteria) {
    void run(async () => {
      const data = await post(
        "chat",
        input
          ? { mode: "guided", criteria: input }
          : {
              message,
              history: messages.slice(-20),
              currentCriteria: criteria,
            },
      );
      if (!input) {
        setMessages([
          ...messages,
          { role: "renter", content: message },
          { role: "assistant", content: data.assistantReply },
        ]);
        setMessage("");
      }
      setCriteria(data.criteria);
      setShowStretch(defaultShowStretch(data.criteria.budget_soft));
      if (data.resumeToken) {
        setResumeToken(data.resumeToken);
        setResumeExpiresAt(data.resumeExpiresAt ?? null);
        syncSessionUrl(data.resumeToken);
      }
      if (data.gated) {
        setMatches([]);
        setMatchCounts(null);
        setNoResultsMessage(null);
        setSelected([]);
        requestTour("");
        setGatePrompt(
          data.followUpQuestions?.[0] ||
            "Please share the missing required details before viewing matches.",
        );
        return;
      }
      setGatePrompt(null);
      setMatches(data.matches);
      setMatchCounts(data.matchCounts ?? null);
      setNoResultsMessage(data.noResultsMessage ?? null);
      const ids = data.matches.map((p: RenterChoice) => p.id);
      setSelected(selected.filter((id) => ids.includes(id)));
      if (!ids.includes(tour)) requestTour("");
      go(1);
    });
  }
  function handleStretchToggle(next: boolean) {
    if (!next) {
      setShowStretch(false);
      const hiddenStretchIds = new Set(
        matches.filter((m) => m.is_stretch).map((m) => m.id),
      );
      if (hiddenStretchIds.size > 0) {
        setSelected((prev) => prev.filter((id) => !hiddenStretchIds.has(id)));
        if (tour && hiddenStretchIds.has(tour)) {
          requestTour("");
        }
      }
      return;
    }
    if (criteria.budget_soft !== null && criteria.budget_soft !== undefined) {
      setShowStretch(true);
    } else if (criteria.budget_max !== null && criteria.budget_max !== undefined) {
      search({
        ...criteria,
        budget_soft: computeSoftBudget(criteria.budget_max),
      });
    } else {
      setShowStretch(true);
    }
  }
  function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const consentGranted = new FormData(e.currentTarget).has("consent");
    const hasAnyContact = Boolean(
      contact.fullName.trim() || contact.email.trim() || contact.phone.trim(),
    );

    if (!isTourRequest && !hasAnyContact) {
      void run(async () => {
        await saveAndCopyResumeLink();
        setOptionalSavedOnly(true);
      });
      return;
    }

    if (!contact.fullName.trim() || contact.fullName.trim().length < 2) {
      setError(
        isTourRequest
          ? "Your full name is required to request a tour."
          : "Enter your full name to share contact details, or leave contact blank to save a 7-day link.",
      );
      return;
    }
    if (!contact.email.trim()) {
      setError(
        isTourRequest
          ? "Your email is required to request a tour."
          : "Enter your email to share contact details, or leave contact blank to save a 7-day link.",
      );
      return;
    }
    if (isTourRequest && !date) {
      setError("Choose a preferred tour date to request a tour.");
      return;
    }
    if (!consentGranted) {
      setError(
        "Explicit consent is required before saving your contact information.",
      );
      return;
    }

    void run(async () => {
      const data = await post("lead", {
        ...contact,
        consentGranted,
        consentText,
        criteria,
        shortlistIds: selected,
        requestedTourPropertyId: tour || null,
        preferredTourDate: tour ? date : null,
        transcript:
          messages
            .map(
              (m) =>
                (m.role === "renter" ? "Renter: " : "AI Assistant: ") +
                m.content,
            )
            .join("\n")
            .slice(-12000) || null,
      });
      setOptionalSavedOnly(false);
      setEmailSent(!!data.confirmationEmail?.sent);
      go(3);
    });
  }
  const tabs = ["Your search", "Choose homes", "Get in touch"];
  return (
    <div className="min-h-screen bg-[#F5F7FB] text-sm text-brand-charcoal">
      <SkipToContentLink />
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-brand-blue p-2.5 text-white">
              <Building2 size={23} />
            </span>
            <div>
              <strong className="text-base">
                {agent.business_name || agent.full_name}
              </strong>
              <p className="text-xs text-brand-slate">
                {agent.market_focus} · Apartment locating
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-semibold text-brand-blue">
            {agent.phone && (
              <a className="flex gap-2" href={"tel:" + agent.phone}>
                <Phone size={15} />
                {agent.phone}
              </a>
            )}
            <a className="flex gap-2" href={"mailto:" + agent.email}>
              <Mail size={15} />
              Email {first}
            </a>
          </div>
        </div>
      </header>
      <main
        ref={main}
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl px-4 py-6 outline-none sm:px-6 sm:py-10"
      >
        <ol className="mb-6 grid grid-cols-3 gap-2 sm:gap-5">
          {tabs.map((label, i) => (
            <li
              key={label}
              aria-current={step === i ? "step" : undefined}
              className={
                "border-t-[3px] pt-2 text-xs font-semibold sm:text-sm " +
                (step >= i
                  ? "border-brand-blue text-brand-blue"
                  : "border-slate-200 text-brand-slate")
              }
            >
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Card className="min-w-0 p-5 sm:p-7">
            <fieldset className="min-w-0 space-y-5" disabled={busy}>
              {step === 0 && (
                <>
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight">
                      Find your next apartment
                    </h1>
                    <p className="mt-1 text-brand-slate">
                      Start with a city or a budget. No account needed.
                    </p>
                  </div>
                  <div className="flex rounded-xl bg-brand-gray p-1">
                    {["Quick search", "AI chat"].map((label, i) => (
                      <button
                        type="button"
                        key={label}
                        aria-pressed={chat === !!i}
                        onClick={() => {
                          setChat(!!i);
                          setError("");
                        }}
                        className={
                          "flex-1 rounded-lg p-2 font-semibold " +
                          (chat === !!i
                            ? "bg-white text-brand-blue shadow-sm"
                            : "text-brand-slate")
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {sessionExpired ? (
                    <div
                      role="status"
                      aria-live="polite"
                      data-testid="expired-session-notice"
                      className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm font-medium text-amber-950"
                    >
                      Your saved search link expired or is invalid. Start a fresh search below.
                    </div>
                  ) : null}
                  <div hidden={chat} className="space-y-4">
                    <div
                      role="status"
                      aria-live="polite"
                      aria-atomic="true"
                      className="empty:hidden"
                    >
                      {gatePrompt ? (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm font-medium text-amber-950">
                          {gatePrompt}
                        </div>
                      ) : null}
                    </div>
                    <RenterPreferencesForm
                      key={formResetKey}
                      criteria={criteria}
                      onSearch={search}
                    />
                  </div>
                  {chat && (
                    <form
                      className="space-y-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        search();
                      }}
                    >
                      {messages.length > 0 && (
                        <details>
                          <summary className="cursor-pointer text-brand-blue">
                            Previous messages
                          </summary>
                          {messages.map((m, i) => (
                            <p
                              key={i}
                              className="my-3 whitespace-pre-wrap break-words"
                            >
                              <strong>
                                {m.role === "renter" ? "You" : "AI assistant"}{" "}
                                ·{" "}
                              </strong>
                              {m.content}
                            </p>
                          ))}
                        </details>
                      )}
                      <div
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                        className="empty:hidden"
                      >
                        {gatePrompt ? (
                          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm font-medium text-amber-950">
                            {gatePrompt}
                          </div>
                        ) : null}
                      </div>
                      <Label>
                        Tell the AI assistant what you need
                        <Textarea
                          className="mt-2 min-h-32"
                          placeholder="I need a one-bedroom in Dallas under $1,600 with covered parking."
                          required
                          maxLength={2500}
                          value={message}
                          onChange={(e) => setMessage(e.target.value)}
                        />
                      </Label>
                      <p className="text-xs text-brand-slate">
                        Leave out personal contact details. Review the AI’s
                        interpretation before sharing it.
                      </p>
                      <Button className="w-full" disabled={!message.trim()}>
                        Send and see results <Send size={15} />
                      </Button>
                    </form>
                  )}
                </>
              )}
              {step === 1 && (
                <>
                  <button
                    className="flex items-center gap-2 font-semibold text-brand-blue"
                    onClick={() => {
                      setChat(false);
                      go(0);
                    }}
                  >
                    <ArrowLeft size={16} />
                    Edit search
                  </button>
                  {chat && messages.length > 0 && (
                    <div
                      role="status"
                      aria-live="polite"
                      aria-atomic="true"
                      className="rounded-xl bg-blue-50 p-4"
                    >
                      <p className="whitespace-pre-wrap break-words">
                        {messages.at(-1)?.content}
                      </p>
                      <button
                        className="mt-2 font-semibold text-brand-blue"
                        onClick={() => go(0)}
                      >
                        Continue chat
                      </button>
                    </div>
                  )}
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight">
                      {visibleMatches.length
                        ? "Which homes stand out?"
                        : matches.length === 0 && noResultsMessage
                          ? noResultsMessage
                          : "No matching homes yet"}
                    </h1>
                    {matchCounts && criteria.budget_max !== null && (
                      <p className="mt-2 font-semibold" aria-live="polite">
                        {formatMatchDenominator(matchCounts)}
                      </p>
                    )}
                    <p className="mt-2 text-brand-slate">
                      {visibleMatches.length
                        ? "Pick up to three to compare and share. Rent shown excludes fees. Your locator can confirm pricing and availability."
                        : "We don’t have a current floor plan that fits this search. Send your preferences to " +
                          first +
                          " for a personal search."}
                    </p>
                    {(criteria.budget_max !== null ||
                      criteria.budget_soft !== null) && (
                      <div className="mt-3">
                        <RenterStretchToggle
                          showStretch={showStretch}
                          budgetSoft={criteria.budget_soft}
                          disabled={busy}
                          onToggle={handleStretchToggle}
                        />
                      </div>
                    )}
                  </div>
                  {visibleMatches.map((p) => {
                    const saved = selected.includes(p.id);
                    return (
                      <RenterChoiceCard
                        key={p.id}
                        choice={p}
                        showStretch={showStretch}
                        saved={saved}
                        disablePick={!saved && picks.length === 3}
                        tourSelected={tour === p.id}
                        onTogglePick={() =>
                          setSelected(
                            saved
                              ? selected.filter((id) => id !== p.id)
                              : [...selected, p.id],
                          )
                        }
                        onToggleTour={() =>
                          requestTour(tour === p.id ? "" : p.id)
                        }
                      />
                    );
                  })}
                  {picks.length > 1 && <Compare picks={picks} />}
                  {requested && (
                    <p>
                      Tour preference · <strong>{requested.name}</strong>.
                      Choose your preferred date next.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void run(() => saveAndCopyResumeLink())}
                    >
                      <Link2 size={15} />
                      Copy 7-day resume link
                    </Button>
                    {resumeExpiresAt ? (
                      <span className="text-xs text-brand-slate">
                        No account or contact required · expires in 7 days
                      </span>
                    ) : null}
                  </div>
                  <div
                    role="status"
                    aria-live="polite"
                    className="space-y-2 empty:hidden"
                  >
                    {resumeNotice ? (
                      <p className="text-xs font-medium text-emerald-800">
                        {resumeNotice}
                      </p>
                    ) : null}
                    {resumeLinkUrl ? (
                      <Input
                        readOnly
                        aria-label="Resumable 7-day search link"
                        value={resumeLinkUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        className="text-xs"
                      />
                    ) : null}
                  </div>
                  <Button size="lg" className="w-full" onClick={() => go(2)}>
                    {tour
                      ? "Request tour — add contact details"
                      : "Share picks or save link (contact optional)"}
                    <ArrowRight size={17} />
                  </Button>
                </>
              )}
              {step === 2 && (
                <>
                  <button
                    className="flex items-center gap-2 font-semibold text-brand-blue"
                    onClick={() => go(1)}
                  >
                    <ArrowLeft size={16} />
                    Back to results
                  </button>
                  <h1 className="text-2xl font-bold tracking-tight">
                    {isTourRequest
                      ? `Request a tour with ${agent.full_name}`
                      : `Save your search or share with ${agent.full_name}`}
                  </h1>
                  <p className="text-xs text-brand-slate">
                    {isTourRequest
                      ? `Contact details are required so ${first} can confirm your tour time.`
                      : `Contact details are optional. Copy your 7-day resume link below with no personal info, or enter your details if you want ${first} to follow up.`}
                  </p>
                  {!isTourRequest ? (
                    <div className="space-y-2.5 rounded-xl border border-brand-blue-border bg-brand-blue-subtle/60 p-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void run(() => saveAndCopyResumeLink())}
                      >
                        <Copy size={15} />
                        Copy 7-day resume link (no contact needed)
                      </Button>
                      <div
                        role="status"
                        aria-live="polite"
                        className="space-y-2 empty:hidden"
                      >
                        {resumeNotice ? (
                          <p className="text-xs font-medium text-emerald-800">
                            {resumeNotice}
                          </p>
                        ) : null}
                        {resumeLinkUrl ? (
                          <Input
                            readOnly
                            aria-label="Resumable 7-day search link"
                            value={resumeLinkUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="bg-white text-xs"
                          />
                        ) : null}
                        {optionalSavedOnly ? (
                          <p className="text-xs font-medium text-brand-charcoal">
                            Your search link is ready — no contact details were shared.
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  <form onSubmit={send} className="space-y-4">
                    {picks.length > 0 && (
                      <p>
                        Your picks ·{" "}
                        <strong>{picks.map((p) => p.name).join(", ")}</strong>
                      </p>
                    )}
                    {requested && (
                      <div className="space-y-2 rounded-xl bg-blue-50 p-4">
                        <Label>
                          Preferred tour date at {requested.name} *
                          <Input
                            className="mt-2"
                            type="date"
                            min={today}
                            required
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                          />
                        </Label>
                        <p className="text-xs">
                          This is a request. {first} will need to confirm a
                          time.
                        </p>
                      </div>
                    )}
                    {["fullName", "email", "phone"].map((k, i) => {
                      const isFieldRequired = isTourRequest && i !== 2;
                      const labelText = isTourRequest
                        ? ["Full name *", "Email *", "Phone (optional)"][i]
                        : [
                            "Full name (optional)",
                            "Email (optional)",
                            "Phone (optional)",
                          ][i];
                      return (
                        <Label key={k}>
                          {labelText}
                          <Input
                            className="mt-1.5 text-base sm:text-sm"
                            type={["text", "email", "tel"][i]}
                            autoComplete={["name", "email", "tel"][i]}
                            required={isFieldRequired}
                            aria-required={isFieldRequired}
                            minLength={i === 0 && isFieldRequired ? 2 : undefined}
                            maxLength={[120, 254, 30][i]}
                            value={contact[k as keyof typeof contact]}
                            onChange={(e) =>
                              setContact({ ...contact, [k]: e.target.value })
                            }
                          />
                        </Label>
                      );
                    })}
                    <Label className="flex items-start gap-3 font-normal leading-5">
                      <Checkbox
                        name="consent"
                        required={isTourRequest}
                        aria-required={isTourRequest}
                        className="mt-0.5"
                      />
                      <span>{consentText}</span>
                    </Label>
                    <Button size="lg" className="w-full">
                      {isTourRequest ? "Send tour request" : "Save or send"}{" "}
                      <Send size={16} />
                    </Button>
                  </form>
                  {(picks.length > 0 || tour) && (
                    <button
                      onClick={() => {
                        setSelected([]);
                        requestTour("");
                        setError("");
                      }}
                      className="text-brand-blue"
                    >
                      Clear picks and tour
                    </button>
                  )}
                </>
              )}
              {step === 3 && (
                <>
                  <CheckCircle2 size={38} className="text-brand-blue" />
                  <h1 className="text-2xl font-bold">Request received</h1>
                  <p>
                    Your search is in {first}’s inbox.
                    {emailSent && " Check your email for a copy."}
                  </p>
                  {requested && (
                    <p className="rounded-xl bg-blue-50 p-4">
                      You requested a tour of {requested.name} for {date}.{" "}
                      <strong>No tour is booked yet.</strong> Wait for {first}{" "}
                      to confirm the date and time.
                    </p>
                  )}
                  <div className="space-y-2 border-t pt-4">
                    <h2 className="font-bold">Plan your move</h2>
                    {[
                      ["move-in-checklist", "Move-in checklist"],
                      ["total-rent-budget", "Estimate your monthly costs"],
                      ["leasing-specials", "Understand leasing specials"],
                    ].map(([slug, label]) => (
                      <Link
                        className="block text-brand-blue"
                        key={slug}
                        href={"/guides/" + slug}
                      >
                        {label} →
                      </Link>
                    ))}
                  </div>
                </>
              )}
            </fieldset>
            {busy && (
              <p role="status" className="mt-3">
                {step === 2 ? "Sending request…" : "Checking floor plans…"}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-3 font-medium text-red-700">
                {error}
              </p>
            )}
          </Card>
          <aside className="min-w-0 space-y-4">
            <div className="rounded-2xl bg-brand-charcoal p-6 text-white">
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-blue-200">
                {step === 0 ? "Your locator" : "Your search"}
              </p>
              {step === 0 ? (
                <>
                  <h2 className="text-xl font-semibold">{agent.full_name}</h2>
                  <p className="mt-3 leading-6 text-slate-200">
                    {agent.bio ||
                      "Compare current floor plans and send me your favorites. I can check details and coordinate tours with each community."}
                  </p>
                </>
              ) : (
                <dl className="space-y-3">
                  {summary.map((item) => (
                    <div key={item.label}>
                      <dt className="text-xs text-slate-300">{item.label}</dt>
                      <dd className="break-words font-semibold">
                        {item.value}
                      </dd>
                    </div>
                  ))}
                  {picks.length > 0 && (
                    <div>
                      <dt className="text-xs text-slate-300">
                        Your picks · {picks.length}/3
                      </dt>
                      <dd>{picks.map((p) => p.name).join(", ")}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
            <p className="px-2 text-xs leading-5 text-brand-slate">
              Verified results were confirmed this week; unconfirmed options show their last check date and should be confirmed with leasing. Outdated records are excluded. You can ask{" "}
              {first} to search for more options even if you don’t pick a home.
            </p>
          </aside>
        </div>
      </main>
      <TrecComplianceFooter agent={agent} />
    </div>
  );
}
