import React from "react";
import { AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import {
  calculateSmsSegments,
  dropNumberFromDraft,
  lintDraftNumbers,
} from "@/lib/services/draft-hardening";
import { cn } from "@/lib/utils";
import type {
  DraftFieldCitation,
  FollowUpClientContext,
  FollowUpMatchRecord,
  UngroundedNumberFlag,
} from "@/types/domain";

function renderHighlightedPreview(
  draft: string,
  flags: readonly UngroundedNumberFlag[]
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (const flag of flags) {
    if (flag.start < cursor || flag.end > draft.length) continue;
    if (flag.start > cursor) {
      nodes.push(
        <React.Fragment key={`t-${cursor}`}>
          {draft.slice(cursor, flag.start)}
        </React.Fragment>
      );
    }
    nodes.push(
      <mark
        key={flag.id}
        data-ungrounded-number={flag.raw}
        className="rounded bg-amber-200 px-1 font-semibold text-amber-950"
      >
        {draft.slice(flag.start, flag.end)}
      </mark>
    );
    cursor = flag.end;
  }

  if (cursor < draft.length) {
    nodes.push(
      <React.Fragment key={`t-end-${cursor}`}>
        {draft.slice(cursor)}
      </React.Fragment>
    );
  }

  return nodes;
}

export function DraftHardeningPanel({
  draft,
  channel,
  clientContext,
  allowedRecords = [],
  citations = [],
  onDropNumber,
  className,
}: {
  draft: string;
  channel: "sms" | "email";
  clientContext?: FollowUpClientContext | null;
  allowedRecords?: readonly FollowUpMatchRecord[];
  citations?: readonly DraftFieldCitation[];
  onDropNumber?: (nextDraft: string, droppedFlag: UngroundedNumberFlag) => void;
  className?: string;
}) {
  const metrics = channel === "sms" ? calculateSmsSegments(draft) : null;
  const hasLintContext = Boolean(clientContext) || allowedRecords.length > 0;
  const lint =
    draft.trim().length > 0 && hasLintContext
      ? lintDraftNumbers(draft, clientContext, allowedRecords)
      : { clean: true, flags: [] };

  if (!metrics && draft.trim().length === 0 && citations.length === 0) {
    return null;
  }

  return (
    <div className={cn("space-y-2.5 text-xs", className)}>
      {metrics ? (
        <div className="space-y-1.5">
          <div
            data-testid="sms-metrics"
            className="flex flex-wrap items-center justify-between gap-2 text-brand-slate"
          >
            <span className="tabular-nums">
              {metrics.charCount} chars · {metrics.segmentCount}{" "}
              {metrics.segmentCount === 1 ? "segment" : "segments"} ·{" "}
              {metrics.encoding}
            </span>
            <Badge
              variant={metrics.warnsAboveLimit ? "amber" : "slate"}
              className="tabular-nums"
            >
              {metrics.unitCount}/{metrics.perSegmentLimit} units/seg
            </Badge>
          </div>
          {metrics.warnsAboveLimit ? (
            <div
              role="alert"
              data-testid="sms-segment-warning"
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950"
            >
              <AlertTriangle
                className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="leading-snug">
                Warning: {metrics.segmentCount} SMS segments (
                {metrics.charCount} chars, {metrics.encoding}) exceeds the
                2-segment target. Shorten before texting.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {draft.trim().length > 0 && hasLintContext ? (
        lint.flags.length > 0 ? (
          <div
            role="alert"
            data-testid="draft-number-lint-warning"
            className="rounded-lg border border-amber-300 bg-amber-50/90 p-3 space-y-2 text-amber-950"
          >
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle
                className="h-3.5 w-3.5 text-amber-700 shrink-0"
                aria-hidden="true"
              />
              {lint.flags.length} ungrounded{" "}
              {lint.flags.length === 1 ? "number" : "numbers"} flagged
            </p>
            <div className="rounded border border-amber-200 bg-white px-2.5 py-2 whitespace-pre-wrap break-words text-brand-charcoal leading-relaxed">
              {renderHighlightedPreview(draft, lint.flags)}
            </div>
            <ul className="space-y-1.5">
              {lint.flags.map((flag) => (
                <li
                  key={flag.id}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="leading-snug">
                    <strong className="font-semibold">{flag.raw}</strong> —{" "}
                    {flag.reason}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Drop number ${flag.raw}`}
                    onClick={() =>
                      onDropNumber?.(dropNumberFromDraft(draft, flag), flag)
                    }
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Drop number
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p
            data-testid="draft-number-lint-clean"
            className="flex items-center gap-1.5 text-emerald-800"
          >
            <CheckCircle2
              className="h-3.5 w-3.5 text-emerald-700 shrink-0"
              aria-hidden="true"
            />
            All numbers verified against selected records.
          </p>
        )
      ) : null}

      {citations.length > 0 ? (
        <div
          aria-label="Draft field citations"
          className="rounded-lg border border-border bg-brand-gray-canvas/70 px-3 py-2 space-y-1"
        >
          <p className="font-semibold text-brand-charcoal">
            Cited record fields
          </p>
          <ul className="space-y-0.5 text-brand-slate">
            {citations.map((c, idx) => (
              <li
                key={`${c.source_field}-${idx}`}
                data-source-field={c.source_field}
                className="flex flex-wrap items-baseline gap-x-1.5"
              >
                <span className="font-medium text-brand-charcoal">
                  {c.property_name ? `${c.property_name} — ` : ""}
                  {c.label}:
                </span>
                <span className="tabular-nums">{c.formatted_value}</span>
                <span className="text-[11px] text-muted-foreground">
                  [{c.source_field}]
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
