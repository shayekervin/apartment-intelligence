import * as React from "react";
import { CheckCircle2, AlertTriangle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VerificationStatus } from "@/types/domain";

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "flex h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 focus-visible:border-teal-700 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "flex min-h-[88px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 focus-visible:border-teal-700 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "flex h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 focus-visible:border-teal-700 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5", className)}
      {...props}
    />
  );
}

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: "default" | "teal" | "emerald" | "amber" | "red" | "slate";
}) {
  const styles = {
    default: "bg-slate-100 text-slate-800 border-slate-200",
    teal: "bg-teal-50 text-teal-800 border-teal-200",
    emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    red: "bg-red-50 text-red-800 border-red-200",
    slate: "bg-slate-100 text-slate-700 border-slate-200",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        styles[variant],
        className
      )}
      {...props}
    />
  );
}

export function VerificationBadge({
  status,
  daysSinceVerified,
  className,
}: {
  status: VerificationStatus;
  daysSinceVerified?: number | null;
  className?: string;
}) {
  if (status === "VERIFIED") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800",
          className
        )}
        title="Recently confirmed by an authorized source within the 14-day verification window."
      >
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
        VERIFIED
        {typeof daysSinceVerified === "number" ? (
          <span className="font-normal text-emerald-700/80">
            ({daysSinceVerified === 0 ? "today" : `${daysSinceVerified}d ago`})
          </span>
        ) : null}
      </span>
    );
  }

  if (status === "OUTDATED") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800",
          className
        )}
        title="Information is past its 30-day verification window. Re-confirm before quoting."
      >
        <AlertTriangle className="h-3.5 w-3.5 text-red-700 shrink-0" />
        OUTDATED
        {typeof daysSinceVerified === "number" ? (
          <span className="font-normal text-red-700/80">
            ({daysSinceVerified}d old)
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800",
        className
      )}
      title="Information exists in database, but current accuracy requires confirmation."
    >
      <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
      NEEDS CONFIRMATION
      {typeof daysSinceVerified === "number" ? (
        <span className="font-normal text-amber-700/80">
          ({daysSinceVerified}d ago)
        </span>
      ) : null}
    </span>
  );
}
