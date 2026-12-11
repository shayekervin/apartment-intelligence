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
  TrendingUp,
  Target,
  AlertCircle,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import { requireAgentSession } from "@/lib/auth/service";
import { getDashboardOverview } from "@/lib/services/dashboard";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge, VerificationBadge } from "@/components/ui/primitives";
import { PageHeader, StatCard } from "@/components/ui/workspace-primitives";
import { formatCurrency, formatDateShort } from "@/lib/utils";

export default async function DashboardOverviewPage() {
  const { authUserId, profile } = await requireAgentSession();
  const overview = await getDashboardOverview(authUserId);
  const { counts, conversionMetrics, commissionSummary } = overview;

  const isFreshAccount =
    counts.activeClients === 0 &&
    counts.activeLeads === 0 &&
    counts.searchesInProgress === 0;

  return (
    <div className="space-y-8">
      <PageHeader
        title={`Welcome back, ${profile.full_name.split(" ")[0]}`}
        description={
          profile.business_name
            ? `${profile.business_name} · ${profile.market_focus}`
            : `${profile.market_focus} Apartment Locating Workspace`
        }
        actions={
          <>
            <Link
              href={`/search/${profile.agent_slug}`}
              target="_blank"
              className={buttonVariants({ variant: "outline", size: "default" })}
            >
              Preview Renter Concierge
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
            </Link>
            <Link
              href="/dashboard/search"
              className={buttonVariants({ variant: "default", size: "default" })}
            >
              <Sparkles className="h-4 w-4" />
              New AI Search
            </Link>
          </>
        }
      />

      {/* A. BUSINESS PERFORMANCE */}
      <section aria-labelledby="performance-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="performance-heading" className="type-section-heading">
              Business Performance
            </h2>
            <p className="type-supporting">
              Live pipeline, property matches, conversion funnel, and earned net commissions
            </p>
          </div>
          <Link
            href="/dashboard/commissions"
            className="text-xs font-medium text-brand-blue-hover hover:underline inline-flex items-center gap-1"
          >
            View Commission Ledger
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard
            label="Active Clients"
            value={counts.activeClients}
            hint={`${counts.activeLeads} active inbound ${
              counts.activeLeads === 1 ? "lead" : "leads"
            }`}
            icon={<Users className="h-4 w-4" />}
            href="/dashboard/clients"
          />
          <StatCard
            label="Property Matches"
            value={counts.propertyMatches}
            hint={`Across ${counts.searchesInProgress} active ${
              counts.searchesInProgress === 1 ? "search" : "searches"
            }`}
            icon={<Sparkles className="h-4 w-4" />}
            href="/dashboard/search"
          />
          <StatCard
            label="Scheduled Tours"
            value={counts.upcomingTours}
            hint="Requested & confirmed showings"
            icon={<CalendarClock className="h-4 w-4" />}
            href="/dashboard/tours"
          />
          <StatCard
            label="Lease Conversion"
            value={
              conversionMetrics.leaseConversionRatePct !== null
                ? `${conversionMetrics.leaseConversionRatePct}%`
                : "—"
            }
            hint={
              conversionMetrics.totalClients > 0
                ? `${conversionMetrics.leasedClients} leased · ${conversionMetrics.touringClients} touring+ of ${conversionMetrics.totalClients}`
                : "Tracks conversion as clients lease"
            }
            icon={<TrendingUp className="h-4 w-4" />}
            href="/dashboard/clients"
          />
          <StatCard
            label="Paid Net Commission"
            value={formatCurrency(commissionSummary.paidAmount)}
            hint={`Pending ${formatCurrency(commissionSummary.pendingAmount)} · Invoiced ${formatCurrency(commissionSummary.invoicedAmount)}`}
            icon={<DollarSign className="h-4 w-4" />}
            valueClassName="text-emerald-700"
            href="/dashboard/commissions"
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-4 w-4 text-brand-blue" />
                  Commission Pipeline (Agent Net)
                </CardTitle>
                <CardDescription>
                  Deal revenue across pending move-ins, invoicing, and cleared payouts
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {commissionSummary.overdueCount > 0 ? (
                  <Badge variant="red">
                    {commissionSummary.overdueCount} Overdue
                  </Badge>
                ) : null}
                <Link
                  href="/dashboard/commissions"
                  className="text-xs font-medium text-brand-blue-hover hover:underline"
                >
                  Open Ledger
                </Link>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-center">
              <div className="rounded-lg border border-border bg-brand-gray-canvas p-3">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Pending Move-In
                </span>
                <strong className="mt-1 block text-base type-data">
                  {formatCurrency(commissionSummary.pendingAmount)}
                </strong>
              </div>
              <div className="rounded-lg border border-brand-blue-border bg-brand-blue-subtle/60 p-3">
                <span className="text-[11px] font-medium text-brand-blue-hover block">
                  Invoiced / Awaiting
                </span>
                <strong className="mt-1 block text-base tabular-nums font-semibold text-brand-blue-hover">
                  {formatCurrency(commissionSummary.invoicedAmount)}
                </strong>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-3">
                <span className="text-[11px] font-medium text-emerald-800 block">
                  Paid Net Take-Home
                </span>
                <strong className="mt-1 block text-base tabular-nums font-semibold text-emerald-800">
                  {formatCurrency(commissionSummary.paidAmount)}
                </strong>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-brand-blue" />
                  Conversion Funnel &amp; 120-Day Renewals
                </CardTitle>
                <CardDescription>
                  Client progression and repeat locating opportunities
                </CardDescription>
              </div>
              <Link
                href="/dashboard/clients"
                className="text-xs font-medium text-brand-blue-hover hover:underline"
              >
                All Clients
              </Link>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-lg border border-border bg-brand-gray-canvas px-2 py-2">
                  <span className="text-[11px] text-muted-foreground block">
                    Total
                  </span>
                  <strong className="text-sm type-data">
                    {conversionMetrics.totalClients}
                  </strong>
                </div>
                <div className="rounded-lg border border-border bg-brand-gray-canvas px-2 py-2">
                  <span className="text-[11px] text-muted-foreground block">
                    Touring+
                  </span>
                  <strong className="text-sm type-data">
                    {conversionMetrics.touringClients}
                  </strong>
                </div>
                <div className="rounded-lg border border-border bg-brand-gray-canvas px-2 py-2">
                  <span className="text-[11px] text-muted-foreground block">
                    Applied+
                  </span>
                  <strong className="text-sm type-data">
                    {conversionMetrics.appliedClients}
                  </strong>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2 py-2">
                  <span className="text-[11px] text-emerald-800 block">
                    Leased
                  </span>
                  <strong className="text-sm tabular-nums font-semibold text-emerald-800">
                    {conversionMetrics.leasedClients}
                  </strong>
                </div>
              </div>

              {overview.upcomingRenewals.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  Record a client&apos;s lease end date to track 120-day renewals and trigger 75-day reminders.
                </div>
              ) : (
                <ul className="divide-y divide-border/70 text-xs">
                  {overview.upcomingRenewals.map((cl) => (
                    <li
                      key={cl.id}
                      className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                    >
                      <div>
                        <Link
                          href={`/dashboard/clients/${cl.id}`}
                          className="font-semibold text-brand-charcoal hover:text-brand-blue hover:underline"
                        >
                          {cl.full_name}
                        </Link>
                        {cl.leased_property_name ? (
                          <span className="text-muted-foreground block">
                            {cl.leased_property_name}
                          </span>
                        ) : null}
                      </div>
                      <Badge variant="amber">
                        Ends{" "}
                        {cl.lease_end_date
                          ? String(cl.lease_end_date).slice(0, 10)
                          : ""}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Onboarding state when account has no records yet */}
      {isFreshAccount ? (
        <Card className="border-brand-blue-border bg-gradient-to-br from-white to-brand-blue-subtle/60">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="blue">Getting Started</Badge>
              <span className="text-xs text-muted-foreground">
                {counts.sharedPropertiesCatalog} shared DFW communities pre-loaded and ready
              </span>
            </div>
            <CardTitle className="text-lg mt-1">
              Your private workspace is live — run your first locating workflow
            </CardTitle>
            <CardDescription>
              Every metric above reflects real PostgreSQL records scoped exclusively to your account. Complete any step below to start populating your pipeline:
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Link
                href={`/search/${profile.agent_slug}`}
                target="_blank"
                className="rounded-xl border border-border bg-white p-4 hover:border-brand-blue/60 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-brand-charcoal">
                  <span>1. Test your Renter Concierge</span>
                  <ArrowUpRight className="h-4 w-4 text-brand-blue" />
                </div>
                <p className="mt-1.5 text-xs text-brand-slate leading-relaxed">
                  Open{" "}
                  <code className="text-brand-blue-hover font-mono">
                    /search/{profile.agent_slug}
                  </code>{" "}
                  and submit a DFW apartment inquiry to watch the lead &amp; preferences land in your CRM automatically.
                </p>
              </Link>

              <Link
                href="/dashboard/clients"
                className="rounded-xl border border-border bg-white p-4 hover:border-brand-blue/60 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-brand-charcoal">
                  <span>2. Add a Client in CRM</span>
                  <Plus className="h-4 w-4 text-brand-blue" />
                </div>
                <p className="mt-1.5 text-xs text-brand-slate leading-relaxed">
                  Create a client record directly, log call notes, schedule follow-up tasks, and track status from New Lead to Leased.
                </p>
              </Link>

              <Link
                href="/dashboard/properties"
                className="rounded-xl border border-border bg-white p-4 hover:border-brand-blue/60 transition-colors"
              >
                <div className="flex items-center justify-between text-sm font-semibold text-brand-charcoal">
                  <span>3. Inspect DFW Properties</span>
                  <Building className="h-4 w-4 text-brand-blue" />
                </div>
                <p className="mt-1.5 text-xs text-brand-slate leading-relaxed">
                  Review shared Dallas–Fort Worth communities, verification windows, floor plans, and private locator payout notes.
                </p>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* C. ACTIONABLE PRIORITIES */}
      <section aria-labelledby="priorities-heading" className="space-y-4">
        <div>
          <h2 id="priorities-heading" className="type-section-heading">
            Actionable Priorities
          </h2>
          <p className="type-supporting">
            What needs your attention right now and recommended next steps
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Recommended Next Actions */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-brand-blue" />
                  Recommended Next Actions
                </CardTitle>
                <CardDescription>
                  Explainable priorities derived from live CRM &amp; verification state
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {overview.recommendedActions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                  No urgent recommendations right now. Add a client or run an AI Apartment Search to generate next steps.
                </div>
              ) : (
                <ul className="space-y-3">
                  {overview.recommendedActions.map((act) => (
                    <li
                      key={act.id}
                      className="rounded-lg border border-border bg-brand-gray-canvas/60 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-brand-charcoal leading-snug">
                          {act.title}
                        </p>
                        <Badge
                          variant={
                            act.priority === "HIGH"
                              ? "red"
                              : act.priority === "MEDIUM"
                              ? "amber"
                              : "blue"
                          }
                          className="shrink-0"
                        >
                          {act.priority}
                        </Badge>
                      </div>
                      <p className="text-xs text-brand-slate">{act.reason}</p>
                      <Link
                        href={act.href}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue-hover hover:underline"
                      >
                        {act.ctaLabel}
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Overdue Follow-ups & Incomplete Tasks */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <CheckSquare className="h-4 w-4 text-brand-blue" />
                  Overdue &amp; Incomplete Tasks
                </CardTitle>
                <CardDescription>
                  {counts.overdueTasks > 0
                    ? `${counts.overdueTasks} overdue · ${counts.followUpsDue} open total`
                    : `${counts.followUpsDue} open follow-up tasks`}
                </CardDescription>
              </div>
              <Link
                href="/dashboard/tasks"
                className="text-xs font-medium text-brand-blue-hover hover:underline"
              >
                View all
              </Link>
            </CardHeader>
            <CardContent className="space-y-3">
              {overview.overdueTasks.length > 0 ? (
                <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 space-y-2">
                  <p className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 text-red-700" />
                    Overdue Follow-ups ({counts.overdueTasks})
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {overview.overdueTasks.map((task) => (
                      <li
                        key={task.id}
                        className="flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-brand-charcoal truncate">
                            {task.title}
                          </p>
                          {task.client_name ? (
                            <p className="text-[11px] text-brand-slate">
                              {task.client_name}
                            </p>
                          ) : null}
                        </div>
                        <Badge variant="red" className="shrink-0">
                          {task.due_date ? formatDateShort(task.due_date) : "Overdue"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {overview.dueTasks.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                  No open follow-up tasks due.{" "}
                  <Link
                    href="/dashboard/tasks"
                    className="font-semibold text-brand-blue-hover hover:underline"
                  >
                    Create a task
                  </Link>
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {overview.dueTasks.map((task) => (
                    <li key={task.id} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-brand-charcoal">
                            {task.title}
                          </p>
                          {task.client_name ? (
                            <p className="text-xs text-muted-foreground">
                              Client: {task.client_name}
                            </p>
                          ) : null}
                        </div>
                        <Badge variant="amber" className="shrink-0">
                          {task.due_date ? formatDateShort(task.due_date) : "No date"}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Priority Clients */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-brand-blue" />
                  Priority Clients
                </CardTitle>
                <CardDescription>
                  Active renters currently moving through your pipeline
                </CardDescription>
              </div>
              <Link
                href="/dashboard/clients"
                className="text-xs font-medium text-brand-blue-hover hover:underline"
              >
                Open CRM
              </Link>
            </CardHeader>
            <CardContent>
              {overview.priorityClients.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                  Active clients in New Lead, Searching, Shortlist Sent, Tour Scheduled, or Applied will appear here.
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {overview.priorityClients.map((cl) => (
                    <li
                      key={cl.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/dashboard/clients/${cl.id}`}
                          className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline block truncate"
                        >
                          {cl.full_name}
                        </Link>
                        <p className="text-xs text-muted-foreground truncate">
                          {cl.budget_max
                            ? `Up to ${formatCurrency(cl.budget_max)}/mo`
                            : "Budget TBD"}
                          {cl.move_in_date ? ` · ${cl.move_in_date}` : ""}
                        </p>
                      </div>
                      <Badge
                        variant={
                          cl.status === "Applied"
                            ? "emerald"
                            : cl.status === "Tour Scheduled" ||
                              cl.status === "Shortlist Sent"
                            ? "blue"
                            : "default"
                        }
                        className="shrink-0"
                      >
                        {cl.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* B. ACTIVITY */}
      <section aria-labelledby="activity-heading" className="space-y-4">
        <div>
          <h2 id="activity-heading" className="type-section-heading">
            Recent Activity &amp; Appointments
          </h2>
          <p className="type-supporting">
            Inbound inquiries, client timeline updates, upcoming tours, and property verification audits
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* New Inquiries */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Inbox className="h-4 w-4 text-brand-blue" />
                  New Inquiries
                </CardTitle>
                <CardDescription>
                  Latest consented leads from Concierge &amp; manual entry
                </CardDescription>
              </div>
              <Link
                href="/dashboard/leads"
                className="text-xs font-medium text-brand-blue-hover hover:underline"
              >
                All Leads
              </Link>
            </CardHeader>
            <CardContent>
              {overview.recentLeads.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                  Inbound renter inquiries will appear here with verifiable consent status.
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {overview.recentLeads.map((lead) => (
                    <li
                      key={lead.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/dashboard/clients/${lead.client_id}`}
                          className="text-sm font-semibold text-brand-charcoal hover:text-brand-blue hover:underline block truncate"
                        >
                          {lead.client_name || "Renter Lead"}
                        </Link>
                        <p className="text-xs text-muted-foreground truncate">
                          {lead.source} · {formatDateShort(lead.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {lead.consent_status === "GRANTED" ? (
                          <span
                            title="Consent Granted"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                          </span>
                        ) : null}
                        <Badge
                          variant={lead.status === "NEW" ? "blue" : "default"}
                        >
                          {lead.status}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Recent Client Updates */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-brand-blue" />
                  Client Updates
                </CardTitle>
                <CardDescription>
                  Calls, texts, intakes, comparison shares &amp; tour notes
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {overview.recentActivity.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                  Client intakes, comparison shares, and logged calls will appear here automatically.
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {overview.recentActivity.slice(0, 6).map((act) => (
                    <li key={act.id} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <Link
                          href={`/dashboard/clients/${act.client_id}`}
                          className="font-semibold text-brand-charcoal hover:text-brand-blue hover:underline truncate"
                        >
                          {act.client_name}
                        </Link>
                        <span className="shrink-0">
                          {formatDateShort(act.interaction_date)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-brand-slate">
                        <span className="font-medium text-brand-blue-hover">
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

          {/* Upcoming Appointments & Property Activity */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-brand-blue" />
                  Appointments &amp; Properties
                </CardTitle>
                <CardDescription>
                  Upcoming tours and latest catalog verification activity
                </CardDescription>
              </div>
              <Link
                href="/dashboard/tours"
                className="text-xs font-medium text-brand-blue-hover hover:underline"
              >
                Tours
              </Link>
            </CardHeader>
            <CardContent className="space-y-4">
              {overview.upcomingTours.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  No upcoming tours scheduled.{" "}
                  <Link
                    href="/dashboard/tours"
                    className="font-semibold text-brand-blue-hover hover:underline"
                  >
                    Schedule tour
                  </Link>
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {overview.upcomingTours.map((tour) => (
                    <li key={tour.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-brand-charcoal truncate">
                            {tour.property_name}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {tour.client_name} · {formatDateShort(tour.scheduled_at)}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <Badge
                            variant={
                              tour.status === "CONFIRMED" ? "blue" : "amber"
                            }
                          >
                            {tour.status}
                          </Badge>
                          {!tour.guest_card_registered ? (
                            <span className="text-[10px] font-medium text-amber-800">
                              Guest card pending
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {overview.propertyActivity.length > 0 ? (
                <div className="border-t border-border pt-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-brand-charcoal">
                      Recent Property Audits
                    </span>
                    <Link
                      href="/dashboard/properties"
                      className="font-medium text-brand-blue-hover hover:underline"
                    >
                      Catalog
                    </Link>
                  </div>
                  <ul className="space-y-2 text-xs">
                    {overview.propertyActivity.slice(0, 3).map((pa) => (
                      <li
                        key={pa.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/dashboard/properties/${pa.property_id}`}
                            className="font-medium text-brand-charcoal hover:text-brand-blue hover:underline block truncate"
                          >
                            {pa.property_name}
                          </Link>
                          <span className="text-[11px] text-muted-foreground block truncate">
                            {pa.source_name} · {formatDateShort(pa.last_checked_at)}
                          </span>
                        </div>
                        <VerificationBadge
                          status={pa.verification_status}
                          className="shrink-0 text-[10px] px-2"
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
