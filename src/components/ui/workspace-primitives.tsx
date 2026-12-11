import React from "react";
import Link from "next/link";
import { ArrowLeft, AlertCircle, CheckCircle2, Info, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";

export function SkipToContentLink({
  href = "#main-content",
}: {
  href?: string;
}) {
  return (
    <a
      href={href}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:inline-flex focus:items-center focus:rounded-lg focus:bg-brand-charcoal focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-elevated focus:ring-2 focus:ring-brand-blue"
    >
      Skip to main content
    </a>
  );
}

export function PageHeader({
  title,
  description,
  eyebrow,
  backHref,
  backLabel,
  badges,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  eyebrow?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  badges?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between",
        className
      )}
    >
      <div className="min-w-0 space-y-1">
        {backHref ? (
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-brand-blue transition-colors mb-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {backLabel || "Back"}
          </Link>
        ) : null}
        {eyebrow ? (
          <div className="text-xs font-semibold uppercase tracking-wider text-brand-blue-hover">
            {eyebrow}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="type-page-title">{title}</h1>
          {badges}
        </div>
        {description ? (
          <p className="type-body max-w-3xl">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  href,
  badge,
  valueClassName,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  href?: string;
  badge?: React.ReactNode;
  valueClassName?: string;
}) {
  const inner = (
    <Card
      className={cn(
        "h-full transition-colors",
        href && "group-hover:border-brand-blue/50 group-hover:bg-white"
      )}
    >
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {label}
          </span>
          {icon ? (
            <span className="text-muted-foreground group-hover:text-brand-blue transition-colors">
              {icon}
            </span>
          ) : null}
        </div>
        <div className="mt-2.5 flex items-baseline justify-between gap-2">
          <div
            className={cn(
              "text-2xl sm:text-3xl type-data",
              valueClassName
            )}
          >
            {value}
          </div>
          {badge}
        </div>
        {hint ? <p className="mt-1.5 type-supporting">{hint}</p> : null}
      </CardContent>
    </Card>
  );

  if (href) {
    return (
      <Link href={href} className="group block h-full rounded-xl">
        {inner}
      </Link>
    );
  }
  return inner;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardContent className="py-12 px-6 text-center">
        {icon ? (
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-gray text-brand-slate">
            {icon}
          </div>
        ) : null}
        <h3 className="text-base font-semibold text-brand-charcoal">{title}</h3>
        <p className="mt-1.5 text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
          {description}
        </p>
        {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
      </CardContent>
    </Card>
  );
}

export function StatusBanner({
  variant = "info",
  title,
  children,
  className,
}: {
  variant?: "info" | "success" | "warning" | "error";
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: "border-brand-blue-border bg-brand-blue-subtle text-brand-charcoal",
    success: "border-emerald-200 bg-emerald-50 text-emerald-950",
    warning: "border-amber-200 bg-amber-50 text-amber-950",
    error: "border-red-200 bg-red-50 text-red-900",
  };
  const icons = {
    info: <Info className="h-4 w-4 text-brand-blue shrink-0 mt-0.5" />,
    success: (
      <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
    ),
    warning: (
      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
    ),
    error: <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />,
  };

  const isAlert = variant === "error" || variant === "warning";

  return (
    <div
      role={isAlert ? "alert" : "status"}
      aria-live={isAlert ? "assertive" : "polite"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs sm:text-sm",
        styles[variant],
        className
      )}
    >
      {icons[variant]}
      <div className="min-w-0 flex-1 space-y-0.5">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
