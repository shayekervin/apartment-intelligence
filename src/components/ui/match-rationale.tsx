import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { MatchRationale } from "@/types/domain";
import { cn } from "@/lib/utils";

const CRITERION_LABELS: Record<string, string> = {
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  budget: "Budget",
  city: "City",
  neighborhood: "Neighborhood",
  commute: "Commute",
  amenities: "Amenities",
  parking: "Parking",
  pets: "Pets",
  move_in: "Move-in",
};

export function MatchRationaleSection({
  rationale,
  compact = false,
  className,
}: {
  rationale: MatchRationale;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "space-y-2.5 text-brand-slate",
        compact ? "text-xs" : "text-xs sm:text-[13px]",
        className
      )}
    >
      {/* 1. Per-criterion pass/fail with actual recorded value */}
      {rationale.criterion_results.length > 0 ? (
        <section aria-label="Criteria check">
          <p className="font-semibold text-brand-charcoal mb-1.5">
            Criteria check
          </p>
          <ul className="space-y-1">
            {rationale.criterion_results.map((item, idx) => (
              <li
                key={`${item.field}-${idx}`}
                data-source-field={item.source_field}
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 leading-snug"
              >
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-semibold shrink-0",
                    item.pass
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-red-200 bg-red-50 text-red-900"
                  )}
                >
                  {item.pass ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  {item.pass ? "Pass" : "Fail"}
                </span>
                <span className="font-medium text-brand-charcoal">
                  {CRITERION_LABELS[item.field] ?? item.field}:
                </span>
                <span>{item.actual}</span>
                {!compact || !item.pass ? (
                  <span className="text-muted-foreground">
                    (requested: {item.required})
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 2. Differentiators (2-3 set-aware items) */}
      {rationale.differentiators.length > 0 ? (
        <section aria-label="What sets this community apart">
          <p className="font-semibold text-brand-charcoal flex items-center gap-1.5 mb-1">
            <Sparkles
              className="h-3.5 w-3.5 text-brand-blue-hover shrink-0"
              aria-hidden="true"
            />
            What sets this community apart
          </p>
          <ul className="list-disc pl-4 space-y-0.5 leading-snug">
            {rationale.differentiators.map((diff, idx) => (
              <li
                key={`${diff.source_field}-${idx}`}
                data-source-field={diff.source_field}
              >
                {diff.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 3. Real-gap caveats (1-2 items when gaps exist) */}
      {rationale.caveats.length > 0 ? (
        <section
          aria-label="Caveats to confirm"
          className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-amber-950"
        >
          <p className="font-semibold flex items-center gap-1.5 mb-1">
            <AlertTriangle
              className="h-3.5 w-3.5 text-amber-700 shrink-0"
              aria-hidden="true"
            />
            Caveats to confirm
          </p>
          <ul className="list-disc pl-4 space-y-0.5 leading-snug">
            {rationale.caveats.map((caveat, idx) => (
              <li
                key={`${caveat.source_field}-${idx}`}
                data-source-field={caveat.source_field}
              >
                {caveat.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function StrengthsHighlightsSection({
  items,
  className,
}: {
  items: readonly string[];
  className?: string;
}) {
  const cleaned = items.map((item) => item.trim()).filter(Boolean);
  return (
    <div className={className}>
      <p className="font-semibold text-emerald-900 flex items-center gap-1.5 mb-1.5">
        <CheckCircle2
          className="h-3.5 w-3.5 text-emerald-700 shrink-0"
          aria-hidden="true"
        />
        Strengths &amp; Highlights
      </p>
      {cleaned.length > 0 ? (
        <ul className="list-disc pl-4 space-y-1 text-brand-slate">
          {cleaned.map((pro, i) => (
            <li key={i}>{pro}</li>
          ))}
        </ul>
      ) : (
        <p className="text-brand-slate">No recorded amenities on file</p>
      )}
    </div>
  );
}

export function ComparisonUpdatedNotice({
  updatedFields,
  scope = "card",
  className,
}: {
  updatedFields?: readonly string[];
  scope?: "report" | "card";
  className?: string;
}) {
  const fieldText =
    updatedFields && updatedFields.length > 0
      ? ` (${updatedFields.join(", ")})`
      : "";
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950",
        className
      )}
    >
      <RefreshCw
        className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <p className="leading-snug">
        <strong className="font-semibold">Updated since shared:</strong>{" "}
        {scope === "report"
          ? "One or more communities in this report have newer records on file than when this link was created. Saved summary notes below reflect the original share and were not regenerated."
          : `Current community records differ from when this report was shared${fieldText}. Saved notes below reflect the original share and were not regenerated.`}
      </p>
    </div>
  );
}
