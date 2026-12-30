"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, CheckSquare, Inbox, ShieldCheck } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Select, Input } from "@/components/ui/primitives";
import { EmptyState, PageHeader } from "@/components/ui/workspace-primitives";
import { formatDateShort } from "@/lib/utils";
import type { LeadListItem } from "@/lib/services/lead-intake";
import type { LeadStatus } from "@/types/domain";

const LEAD_STATUSES: LeadStatus[] = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "CONVERTED",
  "ARCHIVED",
];
const SOURCES = {
  RENTER_CONCIERGE: "Concierge",
  MANUAL: "Manual",
  REFERRAL: "Referral",
  WEBSITE: "Website",
};
const CONSENT = {
  GRANTED: "Consent recorded",
  PENDING: "Consent pending",
  DECLINED: "Consent declined",
};
const STATUS = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  CONVERTED: "Converted",
  ARCHIVED: "Archived",
};

function IntakeDetails({ id, concierge }: { id: string; concierge: boolean }) {
  const [details, setDetails] = useState<{
    transcript: string | null;
    consentText: string | null;
  } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setError(false);
    fetch(`/api/leads/${encodeURIComponent(id)}/intake`, {
      cache: "no-store",
      signal: request.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!request.signal.aborted) setDetails(body);
      })
      .catch(() => {
        if (!request.signal.aborted) setError(true);
      });
    return () => request.abort();
  }, [id, attempt]);

  if (error)
    return (
      <div role="alert" className="mt-2 text-sm">
        Couldn’t load intake details.{" "}
        <button
          type="button"
          className="font-semibold underline"
          onClick={() => setAttempt((a) => a + 1)}
        >
          Try again
        </button>
      </div>
    );
  if (!details)
    return (
      <p role="status" className="mt-2 text-sm text-muted-foreground">
        Loading intake details…
      </p>
    );

  return (
    <div className="mt-3 space-y-2 text-sm">
      {concierge ? (
        details.transcript ? (
          <pre
            tabIndex={0}
            aria-label="Intake transcript"
            className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-brand-gray-canvas p-3 font-sans text-xs"
          >
            {details.transcript}
          </pre>
        ) : (
          <p className="text-muted-foreground">
            No transcript was saved for this intake.
          </p>
        )
      ) : null}
      {details.consentText ? (
        <p className="text-xs text-muted-foreground">
          <strong>Recorded consent:</strong> {details.consentText}
        </p>
      ) : !concierge ? (
        <p className="text-muted-foreground">No consent wording was saved.</p>
      ) : null}
    </div>
  );
}

function LeadCard({
  lead,
  statusChanged,
}: {
  lead: LeadListItem;
  statusChanged: (id: string, status: LeadStatus) => Promise<void>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskCreated, setTaskCreated] = useState(false);
  const [taskError, setTaskError] = useState(false);
  const [openTasks, setOpenTasks] = useState(lead.openTaskCount ?? 0);
  const name = lead.client_name || "Renter lead";
  const concierge = lead.source === "RENTER_CONCIERGE";
  const nextAction = lead.suggestedNextAction ?? null;
  async function change(status: LeadStatus) {
    setSaving(true);
    setStatusError(false);
    try {
      await statusChanged(lead.id, status);
    } catch {
      setStatusError(true);
    } finally {
      setSaving(false);
    }
  }
  async function createSuggestedTask() {
    if (!nextAction || creatingTask) return;
    setCreatingTask(true);
    setTaskError(false);
    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: lead.client_id,
          title: nextAction.taskTitle,
          description: nextAction.taskDescription,
          due_date: nextAction.dueDateIso,
        }),
      });
      if (!response.ok) throw new Error();
      setTaskCreated(true);
      setOpenTasks((count) => count + 1);
      router.refresh();
    } catch {
      setTaskError(true);
    } finally {
      setCreatingTask(false);
    }
  }
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 p-4 pb-2 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="break-words text-base">{name}</CardTitle>
            <Badge variant="blue">{SOURCES[lead.source]}</Badge>
            <Badge
              variant={
                lead.consent_status === "GRANTED" ? "emerald" : "default"
              }
            >
              {lead.consent_status === "GRANTED" ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : null}
              {CONSENT[lead.consent_status]}
            </Badge>
            {openTasks > 0 ? (
              <Badge variant="slate" className="tabular-nums">
                <CheckSquare className="h-3 w-3" aria-hidden="true" />
                {openTasks} open {openTasks === 1 ? "task" : "tasks"}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {formatDateShort(lead.created_at)}
            {lead.consent_status === "GRANTED" ? (
              <>
                {lead.client_phone && (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      className="text-brand-blue"
                      href={"tel:" + lead.client_phone}
                    >
                      {lead.client_phone}
                    </a>
                  </>
                )}
                {lead.client_email && (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      className="text-brand-blue"
                      href={"mailto:" + lead.client_email}
                    >
                      {lead.client_email}
                    </a>
                  </>
                )}
              </>
            ) : (
              [lead.client_email, lead.client_phone]
                .filter(Boolean)
                .map((v, i) => <span key={i}> · {v}</span>)
            )}
          </p>
        </div>
        <div>
          <Select
            className="h-9 w-full text-xs sm:w-36"
            value={lead.status}
            disabled={saving}
            onChange={(e) => void change(e.target.value as LeadStatus)}
            aria-label={`Lead status for ${name}`}
          >
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS[s]}
              </option>
            ))}
          </Select>
          {statusError ? (
            <p className="mt-1 text-xs" role="alert">
              Status wasn’t saved.
            </p>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="rounded-lg border border-border bg-brand-gray-canvas p-3 text-sm">
          <h2 className="sr-only">Intake summary</h2>
          {lead.summary.length ? (
            <dl className="flex flex-wrap gap-x-5 gap-y-1">
              {lead.summary.map(({ label, value }) => (
                <div key={label} className="min-w-0">
                  <dt className="inline text-xs text-muted-foreground">
                    {label}{" "}
                  </dt>
                  <dd className="inline break-words text-sm font-medium">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-muted-foreground">
              No search criteria recorded.
            </p>
          )}
          {lead.tourStatus ? (
            <p className="mt-2 text-xs font-semibold">
              {lead.tourStatus === "REQUESTED"
                ? "Tour requested"
                : "Tour confirmed"}
              {lead.tourPropertyName ? ` · ${lead.tourPropertyName}` : ""}
              {lead.tourStatus === "REQUESTED" ? " · needs confirmation" : ""}
            </p>
          ) : null}
        </div>
        {nextAction ? (
          <div
            data-testid="lead-next-action"
            data-rule-id={nextAction.ruleId}
            data-source-field={nextAction.source_field}
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-blue-border bg-brand-blue-subtle/70 px-3 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Badge
                variant={
                  nextAction.ruleId === "unverified_rate"
                    ? "amber"
                    : nextAction.ruleId === "renter_picked"
                      ? "blue"
                      : "charcoal"
                }
                className="shrink-0"
              >
                {nextAction.actionLabel}
              </Badge>
              <span className="text-brand-charcoal break-words">
                {nextAction.reason}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {taskCreated ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-800"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Task created
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  disabled={creatingTask}
                  aria-label={`Create task: ${nextAction.actionLabel} for ${name}`}
                  onClick={() => void createSuggestedTask()}
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  {creatingTask
                    ? "Creating task…"
                    : `Create task: ${nextAction.actionLabel}`}
                </Button>
              )}
              {taskError ? (
                <span role="alert" className="font-medium text-red-700">
                  Couldn’t create task.
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link
            href={`/dashboard/search?clientId=${lead.client_id}`}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Open search
          </Link>
          <Link
            href={`/dashboard/clients/${lead.client_id}`}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Client profile
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`intake-${lead.id}`}
            onClick={() => setOpen((value) => !value)}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {concierge
              ? open
                ? "Hide transcript"
                : "View transcript"
              : open
                ? "Hide consent"
                : "View consent"}
          </button>
        </div>
        <div id={`intake-${lead.id}`} hidden={!open}>
          {open ? <IntakeDetails id={lead.id} concierge={concierge} /> : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function LeadsManager({
  initialLeads,
  focusId,
}: {
  initialLeads: LeadListItem[];
  focusId?: string;
}) {
  const router = useRouter();
  const [leads, setLeads] = useState(initialLeads);
  useEffect(() => setLeads(initialLeads), [initialLeads]);
  async function handleStatusChange(id: string, status: LeadStatus) {
    const response = await fetch("/api/leads", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    if (!response.ok) throw new Error();
    setLeads((prev) =>
      prev.map((lead) => (lead.id === id ? { ...lead, status } : lead)),
    );
    router.refresh();
  }
  const [filter, setFilter] = useState("Open");
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const open = (l: LeadListItem) =>
    !["CONVERTED", "ARCHIVED"].includes(l.status);
  const groups: Record<string, (l: LeadListItem) => boolean> = {
    Open: open,
    New: (l) => l.status === "NEW",
    "Tour requests": (l) => open(l) && l.tourStatus === "REQUESTED",
    Contacted: (l) => l.status === "CONTACTED",
    Qualified: (l) => l.status === "QUALIFIED",
    Converted: (l) => l.status === "CONVERTED",
    Archived: (l) => l.status === "ARCHIVED",
    All: () => true,
  };
  const visible = leads.filter((l) =>
    focusId
      ? l.id === focusId
      : groups[filter](l) &&
        [
          l.client_name,
          l.client_phone,
          l.client_email,
          l.tourPropertyName,
          ...l.summary.map((s) => s.value),
        ]
          .join(" ")
          .toLowerCase()
          .includes(term),
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Inbound leads"
        actions={
          focusId ? (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/dashboard/leads"
            >
              All open leads
            </Link>
          ) : undefined
        }
      />
      {!focusId && leads.length > 0 && (
        <div className="flex flex-wrap gap-3">
          <Input
            aria-label="Search leads"
            className="min-w-0 flex-1 basis-56"
            placeholder="Search renters, areas or properties"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            aria-label="Lead view"
            className="sm:w-52"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {Object.entries(groups).map(([name, test]) => (
              <option key={name} value={name}>
                {name} ({leads.filter(test).length})
              </option>
            ))}
          </Select>
        </div>
      )}
      {leads.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No inbound leads yet"
          description="Share your intake link or add a client."
          action={
            <Link
              href="/dashboard/clients"
              className={buttonVariants({ variant: "outline" })}
            >
              Add client <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : visible.length === 0 ? (
        <Card className="p-5 text-sm" role="status">
          {focusId ? "Lead unavailable." : "No leads in this view."}
          {!focusId && (
            <button
              className="ml-2 font-semibold text-brand-blue"
              onClick={() => {
                setFilter("All");
                setQuery("");
              }}
            >
              Show all leads
            </button>
          )}
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              statusChanged={handleStatusChange}
            />
          ))}
        </div>
      )}
    </div>
  );
}
