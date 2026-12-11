"use client";

import React, { useState } from "react";
import { Heart, ThumbsUp, XCircle, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import type { RenterReaction } from "@/types/domain";

export function ComparisonFeedbackControls({
  shareToken,
  comparisonPropertyId,
  initialReaction,
  initialComment,
}: {
  shareToken: string;
  comparisonPropertyId: string;
  initialReaction?: RenterReaction | null;
  initialComment?: string | null;
}) {
  const [reaction, setReaction] = useState<RenterReaction | null>(
    initialReaction ?? null
  );
  const [comment, setComment] = useState(initialComment ?? "");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveFeedback(
    nextReaction: RenterReaction | null,
    nextComment: string
  ) {
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await fetch(`/api/comparisons/${shareToken}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          comparison_property_id: comparisonPropertyId,
          renter_reaction: nextReaction,
          renter_comment: nextComment.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to save feedback.");
      } else {
        setReaction(data.feedback?.renter_reaction ?? nextReaction);
        setSavedMsg("Sent to your locator");
        setTimeout(() => setSavedMsg(null), 2500);
      }
    } catch {
      setError("Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  function handleSelectReaction(target: RenterReaction) {
    const toggled = reaction === target ? null : target;
    setReaction(toggled);
    void saveFeedback(toggled, comment);
  }

  return (
    <div className="rounded-lg border border-border bg-brand-gray/45 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-brand-charcoal">
          Your Reaction for Your Locator
        </span>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Property reaction">
          <button
            type="button"
            disabled={saving}
            aria-pressed={reaction === "LOVE"}
            onClick={() => handleSelectReaction("LOVE")}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
              reaction === "LOVE"
                ? "border-rose-600 bg-rose-600 text-white"
                : "border-border bg-white text-brand-charcoal hover:border-rose-400 hover:text-rose-700"
            }`}
          >
            <Heart className="h-3.5 w-3.5" />
            Love
          </button>
          <button
            type="button"
            disabled={saving}
            aria-pressed={reaction === "LIKE"}
            onClick={() => handleSelectReaction("LIKE")}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
              reaction === "LIKE"
                ? "border-brand-blue bg-brand-blue text-white"
                : "border-border bg-white text-brand-charcoal hover:border-brand-blue hover:text-brand-blue-hover"
            }`}
          >
            <ThumbsUp className="h-3.5 w-3.5" />
            Like
          </button>
          <button
            type="button"
            disabled={saving}
            aria-pressed={reaction === "PASS"}
            onClick={() => handleSelectReaction("PASS")}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
              reaction === "PASS"
                ? "border-brand-charcoal bg-brand-charcoal text-white"
                : "border-border bg-white text-brand-charcoal hover:border-brand-slate"
            }`}
          >
            <XCircle className="h-3.5 w-3.5" />
            Pass
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void saveFeedback(reaction, comment);
        }}
        className="flex flex-col sm:flex-row gap-2"
      >
        <Input
          aria-label="Add a note for your locator"
          className="h-9 bg-white text-xs"
          placeholder="Add a note for your locator (e.g., love the balcony, can we tour Saturday?)..."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          disabled={saving}
        />
        <Button type="submit" size="sm" variant="secondary" disabled={saving}>
          {saving ? "Saving..." : "Save Note"}
        </Button>
      </form>

      {savedMsg ? (
        <p
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700"
        >
          <Check className="h-3 w-3" />
          {savedMsg}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-[11px] text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
