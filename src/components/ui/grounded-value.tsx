import React from "react";
import { formatCurrencyRange, provenanceMarker } from "@/lib/provenance";

export interface GroundedValueProps {
  value: number | null | undefined;
  max?: number | null;
  verifiedAt?: string | null;
  label?: string;
  unit?: string;
}

export function GroundedValue({
  value, max, verifiedAt, label, unit = "/mo",
}: GroundedValueProps) {
  if (value == null || !Number.isFinite(value)) return <span>Call for pricing</span>;
  const marker = provenanceMarker(verifiedAt);
  const recorded = marker.startsWith("recorded");
  const caption = label
    ? `${recorded ? "Recorded" : "Estimated"} ${label}${recorded ? ` · ${marker.slice(9)}` : ""}`
    : marker;

  return (
    <span className="inline-flex flex-col tabular-nums">
      <span>{formatCurrencyRange(value, max)}{unit}</span>
      <span className="type-supporting font-normal normal-case tracking-normal">
        {caption}
      </span>
    </span>
  );
}
