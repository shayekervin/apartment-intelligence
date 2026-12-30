import React from "react";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { MatchReasonChip, MatchScoreBreakdown } from "@/types/domain";

const SCORE_COMPONENTS: Array<{
  key: keyof MatchScoreBreakdown;
  label: string;
  max: number;
}> = [
  { key: "budget", label: "Budget", max: 25 },
  { key: "geography", label: "Geography", max: 20 },
  { key: "bedrooms", label: "Bedrooms", max: 20 },
  { key: "bathrooms", label: "Bathrooms", max: 10 },
  { key: "amenities", label: "Amenities", max: 10 },
  { key: "parking", label: "Parking", max: 5 },
  { key: "pets", label: "Pets", max: 5 },
  { key: "moveIn", label: "Move-in", max: 5 },
];

export function MatchRankAndChips({
  rank,
  chips,
  className,
}: {
  rank: number;
  chips: readonly MatchReasonChip[];
  className?: string;
}) {
  const visibleChips = chips.slice(0, 3);

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      <Badge
        variant="charcoal"
        className="tabular-nums font-semibold shrink-0"
        data-match-rank={rank}
        aria-label={`Rank ${rank}`}
      >
        #{rank}
      </Badge>
      {visibleChips.length > 0 ? (
        <ul
          aria-label="Match reasons"
          className="flex flex-wrap items-center gap-1.5"
        >
          {visibleChips.map((chip, idx) => (
            <li key={`${chip.label}-${idx}`}>
              <Badge
                variant={
                  chip.kind === "delta"
                    ? "blue"
                    : chip.kind === "criterion"
                      ? "default"
                      : "slate"
                }
                data-source-field={chip.source_field}
                data-chip-kind={chip.kind}
              >
                {chip.label}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ScoreDebugBreakdown({
  matchScore,
  breakdown,
  className,
}: {
  matchScore: number;
  breakdown: MatchScoreBreakdown;
  className?: string;
}) {
  return (
    <div
      data-testid="score-debug-breakdown"
      role="region"
      aria-label="Score debug breakdown"
      className={cn(
        "rounded-lg border border-brand-gray-border bg-brand-gray-canvas/80 px-3 py-2 text-xs text-brand-charcoal space-y-1.5",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 font-semibold">
        <span>Score debug breakdown</span>
        <span className="tabular-nums">{matchScore}/100</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        {SCORE_COMPONENTS.map(({ key, label, max }) => (
          <div key={key} className="flex items-center justify-between gap-1">
            <dt className="text-brand-slate">{label}</dt>
            <dd className="tabular-nums font-medium">
              {breakdown[key]}/{max}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
