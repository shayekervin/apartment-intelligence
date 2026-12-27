import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  CheckSquare,
  ExternalLink,
  Inbox,
  Sparkles,
  Users,
} from "lucide-react";
import { requireAgentSession } from "@/lib/auth/service";
import { getDashboardOverview } from "@/lib/services/dashboard";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/workspace-primitives";
import { formatCurrency } from "@/lib/utils";

const day = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Chicago",
});
const time = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
});
const dateLabel = (date: string) =>
  day.format(new Date(date.length === 10 ? date + "T12:00:00Z" : date));
type Row = {
  title: string;
  detail: string;
  href: string;
  flag?: string;
  urgent?: boolean;
};

function Queue({
  title,
  href,
  rows,
  empty,
}: {
  title: string;
  href: string;
  rows: Row[];
  empty: string;
}) {
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        <Link
          aria-label={"View all " + title.toLowerCase()}
          href={href}
          className="flex items-center gap-1 text-xs font-semibold text-brand-blue"
        >
          View all <ArrowRight size={14} />
        </Link>
      </div>
      {rows.length ? (
        <ul className="divide-y">
          {rows.map((row, i) => {
            // Native navigation keeps the browser's :target highlight on task and tour rows.
            const RowLink = row.href.includes("#") ? "a" : Link;
            return (
              <li key={row.href + i}>
                <RowLink
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 hover:bg-brand-gray-canvas"
                  href={row.href}
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="break-words text-sm font-semibold">
                      {row.title}
                    </p>
                    <p className="mt-1 break-words text-xs text-brand-slate">
                      {row.detail}
                    </p>
                  </div>
                  {row.flag && (
                    <span
                      className={
                        "rounded-md px-2 py-1 text-xs font-medium " +
                        (row.urgent
                          ? "bg-amber-50 text-amber-900"
                          : "bg-blue-50 text-brand-blue-hover")
                      }
                    >
                      {row.flag}
                    </span>
                  )}
                </RowLink>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 py-5 text-sm text-brand-slate">{empty}</p>
      )}
    </Card>
  );
}

export default async function DashboardOverviewPage() {
  const { authUserId, profile } = await requireAgentSession();
  const o = await getDashboardOverview(authUserId);
  const {
    counts: c,
    commissionSummary: money,
    conversionMetrics: conversion,
  } = o;
  const now = Date.now();
  const stats = [
    { label: "Open leads", value: c.activeLeads, icon: Inbox, path: "leads" },
    {
      label: "Overdue tasks",
      value: c.overdueTasks,
      icon: CheckSquare,
      path: "tasks",
    },
    {
      label: "Open tours",
      value: c.upcomingTours,
      icon: CalendarDays,
      path: "tours",
    },
    {
      label: "Active clients",
      value: c.activeClients,
      icon: Users,
      path: "clients",
    },
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        title={"Today · " + dateLabel(new Date(now).toISOString())}
        actions={
          <>
            <Link
              href={"/search/" + profile.agent_slug}
              target="_blank"
              className={buttonVariants({ variant: "outline" })}
            >
              Renter page <ExternalLink size={15} />
            </Link>
            <Link href="/dashboard/search" className={buttonVariants()}>
              <Sparkles size={16} />
              New search
            </Link>
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(({ label, value, icon: Icon, path }) => (
          <Link
            href={"/dashboard/" + path}
            key={path}
            className="rounded-xl border bg-white p-4 shadow-subtle hover:border-brand-blue"
          >
            <div className="flex items-center justify-between gap-1 text-xs font-medium text-brand-slate">
              <span>{label}</span>
              <Icon size={16} className="text-brand-blue" />
            </div>
            <div
              className={
                "mt-2 text-2xl font-bold tabular-nums " +
                (path === "tasks" && value
                  ? "text-amber-800"
                  : "text-brand-charcoal")
              }
            >
              {value}
            </div>
          </Link>
        ))}
      </div>
      {money.overdueCount > 0 && (
        <Link
          href="/dashboard/commissions?view=overdue"
          className="block rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-900"
        >
          Review overdue commission invoices ({money.overdueCount}) →
        </Link>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          <Queue
            title="Lead inbox"
            href="/dashboard/leads"
            empty="No open leads."
            rows={o.recentLeads.map((l) => ({
              title: l.client_name || "Renter",
              detail: [
                dateLabel(l.created_at),
                l.consent_status !== "GRANTED"
                  ? "Check consent"
                  : l.client_phone || l.client_email,
              ]
                .filter(Boolean)
                .join(" · "),
              flag:
                l.status === "NEW"
                  ? "New"
                  : l.status === "CONTACTED"
                    ? "Contacted"
                    : "Qualified",
              href: "/dashboard/leads?lead=" + l.id,
            }))}
          />
          <Queue
            title="Follow-ups"
            href="/dashboard/tasks"
            empty="No open tasks."
            rows={o.dueTasks.map((t) => {
              const overdue =
                !!t.due_date && new Date(t.due_date).getTime() < now;
              return {
                title: t.title,
                detail: [
                  t.client_name && !t.title.includes(t.client_name)
                    ? t.client_name
                    : null,
                  t.due_date
                    ? dateLabel(t.due_date) +
                      " · " +
                      time.format(new Date(t.due_date)) +
                      " CT"
                    : "No due date",
                ]
                  .filter(Boolean)
                  .join(" · "),
                href: "/dashboard/tasks#task-" + t.id,
                flag: overdue ? "Overdue" : undefined,
                urgent: overdue,
              };
            })}
          />
        </div>
        <div className="grid min-w-0 gap-5">
          <Queue
            title="Tour queue"
            href="/dashboard/tours"
            empty="No requested or confirmed tours."
            rows={o.upcomingTours.map((t) => {
              const request = t.status === "REQUESTED";
              return {
                title: t.property_name || "Tour",
                detail: [
                  t.client_name,
                  dateLabel(t.scheduled_at),
                  !request && time.format(new Date(t.scheduled_at)) + " CT",
                  !request && t.referral_method === "SEND" && !t.guest_card_registered && "Check guest card",
                ]
                  .filter(Boolean)
                  .join(" · "),
                flag: request
                  ? "Requested"
                  : new Date(t.scheduled_at).getTime() < now
                    ? "Update outcome"
                    : "Confirmed",
                urgent: request,
                href: "/dashboard/tours#tour-" + t.id,
              };
            })}
          />
          <Queue
            title="Client pipeline"
            href="/dashboard/clients"
            empty="No active searches or applications."
            rows={o.priorityClients.map((cl) => ({
              title: cl.full_name,
              detail: [
                cl.budget_max && formatCurrency(cl.budget_max) + "/mo",
                cl.move_in_date,
                cl.preferred_locations?.slice(0, 2).join(", "),
              ]
                .filter(Boolean)
                .join(" · "),
              flag: cl.status,
              href: "/dashboard/clients/" + cl.id,
            }))}
          />
        </div>
      </div>
      <Card>
        <details>
          <summary className="cursor-pointer p-5 text-sm font-semibold">
            Performance and commissions
          </summary>
          <div className="grid grid-cols-2 gap-4 px-5 pb-5 md:grid-cols-3">
            {[
              ["Matches", c.propertyMatches, "search"],
              ["Active searches", c.searchesInProgress, "search"],
              [
                "Lease conversion",
                conversion.leaseConversionRatePct === null
                  ? "—"
                  : conversion.leaseConversionRatePct + "%",
                "clients",
              ],
              ["Pending", formatCurrency(money.pendingAmount), "commissions"],
              ["Invoiced", formatCurrency(money.invoicedAmount), "commissions"],
              ["Paid net", formatCurrency(money.paidAmount), "commissions"],
            ].map(([key, value, path]) => (
              <Link
                key={key}
                href={"/dashboard/" + path}
                className="text-xs text-brand-slate"
              >
                {key}
                <strong className="block text-lg text-brand-charcoal">
                  {value}
                </strong>
              </Link>
            ))}
            <p className="col-span-full text-xs text-brand-slate">
              {conversion.touringClients} touring or further ·{" "}
              {conversion.appliedClients} applied or leased ·{" "}
              {conversion.leasedClients} leased out of {conversion.totalClients}{" "}
              clients
            </p>
          </div>
        </details>
        <details className="border-t">
          <summary className="cursor-pointer p-5 text-sm font-semibold">
            Renewals and recent activity
          </summary>
          <div className="grid gap-4 px-4 pb-4 xl:grid-cols-2">
            <Queue
              title="Renewals"
              href="/dashboard/clients"
              empty="No renewals coming up."
              rows={o.upcomingRenewals.map((cl) => ({
                title: cl.full_name,
                detail: cl.lease_end_date || "",
                href: "/dashboard/clients/" + cl.id,
              }))}
            />
            <Queue
              title="Client updates"
              href="/dashboard/clients"
              empty="No recent updates."
              rows={o.recentActivity.map((a) => ({
                title: a.client_name || "Client",
                detail:
                  dateLabel(a.created_at) +
                  " · " +
                  a.interaction_type.replaceAll("_", " ").toLowerCase(),
                href: "/dashboard/clients/" + a.client_id,
              }))}
            />
            <Queue
              title="Property checks"
              href="/dashboard/properties"
              empty="No recent checks."
              rows={o.propertyActivity.map((p) => ({
                title: p.property_name,
                detail:
                  dateLabel(p.last_checked_at) +
                  " · " +
                  p.verification_status.replaceAll("_", " ").toLowerCase(),
                href: "/dashboard/properties/" + p.property_id,
              }))}
            />
          </div>
        </details>
      </Card>
    </div>
  );
}
