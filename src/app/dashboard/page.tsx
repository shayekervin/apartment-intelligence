import React from "react";
import Link from "next/link";
import {
  Inbox,
  Users,
  Sparkles,
  CheckSquare,
  CalendarClock,
  ArrowUpRight,
  Building,
  Plus,
  ExternalLink,
  Activity,
  DollarSign,
  RefreshCw,
} from "lucide-react";
import { requireAgentSession } from "@/lib/auth/service";
import { getDashboardOverview } from "@/lib/services/dashboard";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { formatCurrency, formatDateShort } from "@/lib/utils";

export default async function DashboardOverviewPage() {
  const { authUserId, profile } = await requireAgentSession();
  const overview = await getDashboardOverview(authUserId);
  const { counts } = overview;

  const isFreshAccount =
    counts.activeClients === 0 &&
    counts.activeLeads === 0 &&
    counts.searchesInProgress === 0;

  const statCards = [
    {
      label: "Active Leads",
      value: counts.activeLeads,
      href: "/dashboard/leads",
      icon: Inbox,
      hint: "Inbound & unarchived leads",
    },
    {
      label: "Active Clients",
      value: counts.activeClients,
      href: "/dashboard/clients",
      icon: Users,
      hint: "In active locating pipeline",
    },
    {
      label: "Searches in Progress",
      value: counts.searchesInProgress,
      href: "/dashboard/search",
      icon: Sparkles,
      hint: "AI & criteria searches",
    },
    {
      label: "Follow-ups Due",
      value: counts.followUpsDue,
      href: "/dashboard/tasks",
      icon: CheckSquare,
      hint: "Open follow-up tasks",
    },
    {
      label: "Upcoming Tours",
      value: counts.upcomingTours,
      href: "/dashboard/tours",
      icon: CalendarClock,
      hint: "Requested & confirmed tours",
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Welcome back, {profile.full_name.split(" ")[0]}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {profile.business_name
              ? `${profile.business_name} · ${profile.market_focus}`
              : `${profile.market_focus} Apartment Locating Desk`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href={`/search/${profile.agent_slug}`}
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Preview Renter Concierge
            <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
          </Link>
          <Link
            href="/dashboard/search"
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-800 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-900 shadow-sm"
          >
            <Sparkles className="h-4 w-4" />
            New AI Search
          </Link>
        </div>
      </div>

      {/* Live Database Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {statCards.map((stat) => {
          const Icon = stat.icon;
          return (
            <Link key={stat.label} href={stat.href} className="group">
              <Card className="h-full transition-colors group-hover:border-teal-700/40">
                <CardContent className="p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {stat.label}
                    </span>
                    <Icon className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
                  </div>
                  <div className="mt-3 text-3xl font-semibold tabular-nums text-slate-900">
                    {stat.value}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{stat.hint}</p>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Useful Onboarding State for Empty Account */}
      {isFreshAccount ? (
        <Card className="border-teal-800/20 bg-gradient-to-br from-white to-teal-50/40">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Badge variant="teal">Getting Started</Badge>
              <span className="text-xs text-slate-500">
                {counts.sharedPropertiesCatalog} shared DFW communities pre-loaded for testing
              </span>
            </div>
            <CardTitle className="text-lg mt-1">
              Your private workspace is live — run your first locating workflow
            </CardTitle>
            <CardDescription>
              All counters above reflect real PostgreSQL records scoped exclusively to your account. Complete any of these actions to populate your pipeline:
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Link
                href={`/search/${profile.agent_slug}`}
                target="_blank"
                className="rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-700/50 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                  <span>1. Test your Renter Concierge</span>
                  <ArrowUpRight className="h-4 w-4 text-teal-700" />
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Open <code className="text-teal-900 font-mono">/search/{profile.agent_slug}</code> and submit a conversational DFW apartment inquiry to watch the lead & preferences land here automatically.
                </p>
              </Link>

              <Link
                href="/dashboard/clients"
                className="rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-700/50 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                  <span>2. Add a Client in CRM</span>
                  <Plus className="h-4 w-4 text-teal-700" />
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Create a client record directly, log call notes, schedule follow-up tasks, and track status from New Lead to Leased.
                </p>
              </Link>

              <Link
                href="/dashboard/properties"
                className="rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-700/50 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                  <span>3. Inspect DFW Properties</span>
                  <Building className="h-4 w-4 text-teal-700" />
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Review shared Dallas–Fort Worth property records, verification dates, and floor plans — or add new communities.
                </p>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Commission Pipeline & Upcoming Lease Renewals */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-teal-800" />
                Commission Pipeline (Agent Net)
              </CardTitle>
              <CardDescription>
                Real deal revenue across move-in, invoicing &amp; paid payouts
              </CardDescription>
            </div>
            <Link
              href="/dashboard/commissions"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              Open Ledger
            </Link>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <span className="text-[11px] font-semibold uppercase text-slate-500 block">
                Pending
              </span>
              <strong className="text-base font-semibold tabular-nums text-slate-900">
                {formatCurrency(overview.commissionSummary.pendingAmount)}
              </strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <span className="text-[11px] font-semibold uppercase text-slate-500 block">
                Invoiced
              </span>
              <strong className="text-base font-semibold tabular-nums text-teal-800">
                {formatCurrency(overview.commissionSummary.invoicedAmount)}
              </strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-emerald-50/70 p-3">
              <span className="text-[11px] font-semibold uppercase text-emerald-800 block">
                Paid Net
              </span>
              <strong className="text-base font-semibold tabular-nums text-emerald-800">
                {formatCurrency(overview.commissionSummary.paidAmount)}
              </strong>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 text-teal-800" />
                Upcoming Lease Renewals (120 Days)
              </CardTitle>
              <CardDescription>
                Repeat locating &amp; home-buyer conversion opportunities
              </CardDescription>
            </div>
            <Link
              href="/dashboard/clients"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              All Clients
            </Link>
          </CardHeader>
          <CardContent>
            {overview.upcomingRenewals.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                Record a client&apos;s lease end date to track renewals and trigger 75-day reminders.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {overview.upcomingRenewals.map((cl) => (
                  <li
                    key={cl.id}
                    className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                  >
                    <div>
                      <Link
                        href={`/dashboard/clients/${cl.id}`}
                        className="font-semibold text-slate-900 hover:text-teal-800 hover:underline"
                      >
                        {cl.full_name}
                      </Link>
                      {cl.leased_property_name ? (
                        <span className="text-slate-500 block">
                          {cl.leased_property_name}
                        </span>
                      ) : null}
                    </div>
                    <Badge variant="amber">
                      Ends {cl.lease_end_date ? String(cl.lease_end_date).slice(0, 10) : ""}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Operational Queues */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Follow-ups Due */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Follow-ups Due</CardTitle>
              <CardDescription>Open tasks across your clients</CardDescription>
            </div>
            <Link
              href="/dashboard/tasks"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {overview.dueTasks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                No open follow-up tasks due.{" "}
                <Link href="/dashboard/tasks" className="font-semibold text-teal-800 hover:underline">
                  Create a task
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {overview.dueTasks.map((task) => (
                  <li key={task.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {task.title}
                        </p>
                        {task.client_name ? (
                          <p className="text-xs text-slate-500">
                            Client: {task.client_name}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant="amber">
                        {task.due_date ? formatDateShort(task.due_date) : "No date"}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Upcoming Tours */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Upcoming Tours</CardTitle>
              <CardDescription>Requested & confirmed showings</CardDescription>
            </div>
            <Link
              href="/dashboard/tours"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              Manage
            </Link>
          </CardHeader>
          <CardContent>
            {overview.upcomingTours.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                No upcoming tours scheduled yet.{" "}
                <Link href="/dashboard/tours" className="font-semibold text-teal-800 hover:underline">
                  Schedule tour
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {overview.upcomingTours.map((tour) => (
                  <li key={tour.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {tour.property_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {tour.client_name} · {formatDateShort(tour.scheduled_at)}
                        </p>
                      </div>
                      <Badge
                        variant={
                          tour.status === "CONFIRMED" ? "teal" : "amber"
                        }
                      >
                        {tour.status}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Recent Activity */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Recent Activity</CardTitle>
              <CardDescription>Latest intakes, notes & outreach</CardDescription>
            </div>
            <Activity className="h-4 w-4 text-slate-400" />
          </CardHeader>
          <CardContent>
            {overview.recentActivity.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                Client intakes, comparison shares, and logged calls will appear here automatically.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {overview.recentActivity.map((act) => (
                  <li key={act.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {act.client_name}
                      </span>
                      <span>{formatDateShort(act.interaction_date)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                      <span className="font-medium text-teal-900">
                        [{act.interaction_type}]
                      </span>{" "}
                      {act.content}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
