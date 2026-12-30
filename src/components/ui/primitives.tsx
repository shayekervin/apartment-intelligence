import * as React from "react";
import { CheckCircle2, AlertTriangle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VerificationStatus } from "@/types/domain";

const fieldControlClasses =
  "flex w-full rounded-lg border border-input bg-white px-3 py-2 text-sm text-brand-charcoal placeholder:text-muted-foreground/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/25 focus-visible:border-brand-blue disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Neighborhood field styling per T10: empty placeholder states render dashed
 * and italic; entered values render solid and non-italic.
 */
export function getNeighborhoodInputClassName(hasValue: boolean): string {
  return hasValue
    ? "border-solid not-italic placeholder:italic"
    : "border-dashed italic placeholder:italic [&:placeholder-shown]:border-dashed";
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => {
  return (
    <input
      ref={ref}
      className={cn(fieldControlClasses, "h-10", className)}
      {...props}
    />
  );
});
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => {
  return (
    <textarea
      ref={ref}
      className={cn(fieldControlClasses, "min-h-[88px]", className)}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => {
  return (
    <select
      ref={ref}
      className={cn(fieldControlClasses, "h-10", className)}
      {...props}
    />
  );
});
Select.displayName = "Select";

export const Checkbox = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => {
  return (
    <input
      ref={ref}
      type="checkbox"
      className={cn(
        "h-4 w-4 shrink-0 rounded border-input bg-white accent-[#2864F0] text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
});
Checkbox.displayName = "Checkbox";

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "block text-xs font-medium text-brand-charcoal mb-1.5",
        className
      )}
      {...props}
    />
  );
}

export type BadgeVariant =
  | "default"
  | "blue"
  | "charcoal"
  | "emerald"
  | "amber"
  | "red"
  | "slate"
  | "teal";

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: BadgeVariant;
}) {
  const styles = {
    default: "bg-brand-gray text-brand-charcoal border-brand-gray-border",
    blue: "bg-brand-blue-subtle text-brand-blue-hover border-brand-blue-border",
    teal: "bg-brand-blue-subtle text-brand-blue-hover border-brand-blue-border",
    charcoal: "bg-brand-charcoal text-white border-brand-charcoal",
    emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
    amber: "bg-amber-50 text-amber-900 border-amber-200",
    red: "bg-red-50 text-red-800 border-red-200",
    slate: "bg-brand-gray/70 text-brand-slate border-brand-gray-border",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium",
        styles[variant],
        className
      )}
      {...props}
    />
  );
}

/**
 * Accessible status badge that always renders an explicit human-readable text
 * label (never color-only) alongside an optional decorative icon and detail.
 */
export function StatusBadge({
  label,
  detail,
  variant = "default",
  icon,
  status,
  className,
}: {
  label: string;
  detail?: string | null;
  variant?: BadgeVariant;
  icon?: React.ReactNode;
  status?: string;
  className?: string;
}) {
  return (
    <Badge
      variant={variant}
      data-status={status ?? label}
      data-status-label={label}
      className={className}
    >
      {icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center">
          {icon}
        </span>
      ) : null}
      <span>{label}</span>
      {detail ? (
        <span className="font-normal opacity-85">· {detail}</span>
      ) : null}
    </Badge>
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
        data-status-label="VERIFIED"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800",
          className
        )}
        title="Recently confirmed by an authorized source within the 14-day verification window."
      >
        <CheckCircle2
          aria-hidden="true"
          className="h-3.5 w-3.5 text-emerald-700 shrink-0"
        />
        <span className="sr-only">Verification status: </span>
        VERIFIED
        {typeof daysSinceVerified === "number" ? (
          <span className="font-normal text-emerald-700/85">
            ({daysSinceVerified === 0 ? "today" : `${daysSinceVerified}d ago`})
          </span>
        ) : null}
      </span>
    );
  }

  if (status === "OUTDATED") {
    return (
      <span
        data-status-label="OUTDATED"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800",
          className
        )}
        title="Information is past its 30-day verification window. Re-confirm before quoting."
      >
        <AlertTriangle
          aria-hidden="true"
          className="h-3.5 w-3.5 text-red-700 shrink-0"
        />
        <span className="sr-only">Verification status: </span>
        OUTDATED
        {typeof daysSinceVerified === "number" ? (
          <span className="font-normal text-red-700/85">
            ({daysSinceVerified}d old)
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span
      data-status-label="NEEDS CONFIRMATION"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900",
        className
      )}
      title="Information exists in database, but current accuracy requires confirmation."
    >
      <Clock
        aria-hidden="true"
        className="h-3.5 w-3.5 text-amber-700 shrink-0"
      />
      <span className="sr-only">Verification status: </span>
      NEEDS CONFIRMATION
      {typeof daysSinceVerified === "number" ? (
        <span className="font-normal text-amber-800/85">
          ({daysSinceVerified}d ago)
        </span>
      ) : null}
    </span>
  );
}
