import {isOverdue, type Payout} from "@/lib/tour-time";
import { withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import { computeVerificationSummary } from "@/lib/services/properties";
import type {
  ClientRecord,
  InteractionRecord,
  LeadRecord,
  PropertySourceRecord,
  TaskRecord,
  TourRecord,
  VerificationStatus,
} from "@/types/domain";

export interface PropertyActivityItem {
  id: string;
  property_id: string;
  property_name: string;
  city: string;
  source_name: string;
  source_type: string;
  verification_status: VerificationStatus;
  last_checked_at: string;
}

export interface DashboardRecommendedAction {
  id: string;
  priority: "HIGH" | "MEDIUM" | "NORMAL";
  title: string;
  reason: string;
  ctaLabel: string;
  href: string;
}

type OverviewLead = Omit<LeadRecord, "intake_transcript" | "consent_text">;

export interface DashboardOverviewData {
  counts: {
    activeLeads: number;
    activeClients: number;
    searchesInProgress: number;
    followUpsDue: number;
    upcomingTours: number;
    sharedPropertiesCatalog: number;
    propertyMatches: number;
    overdueTasks: number;
    unverifiedProperties: number;
  };
  conversionMetrics: {
    totalClients: number;
    touringClients: number;
    appliedClients: number;
    leasedClients: number;
    leaseConversionRatePct: number | null;
  };
  commissionSummary: {
    pendingAmount: number;
    invoicedAmount: number;
    paidAmount: number;
    overdueCount: number;
  };
  upcomingRenewals: ClientRecord[];
  recentLeads: OverviewLead[];
  dueTasks: TaskRecord[];
  overdueTasks: TaskRecord[];
  priorityClients: ClientRecord[];
  upcomingTours: TourRecord[];
  recentActivity: InteractionRecord[];
  propertyActivity: PropertyActivityItem[];
  recommendedActions: DashboardRecommendedAction[];
}

function buildRecommendedActions(input: {
  overdueTasks: TaskRecord[];
  commissionOverdueCount: number;
  upcomingTours: TourRecord[];
  recentLeads: OverviewLead[];
  upcomingRenewals: ClientRecord[];
  priorityClients: ClientRecord[];
  unverifiedProperties: number;
}): DashboardRecommendedAction[] {
  const actions: DashboardRecommendedAction[] = [];

  if (input.overdueTasks.length > 0) {
    const first = input.overdueTasks[0];
    actions.push({
      id: "overdue-tasks",
      priority: "HIGH",
      title: `Resolve ${input.overdueTasks.length} overdue follow-up ${
        input.overdueTasks.length === 1 ? "task" : "tasks"
      }`,
      reason: first.client_name
        ? `Earliest overdue: "${first.title}" for ${first.client_name}.`
        : `Earliest overdue: "${first.title}".`,
      ctaLabel: "Review Tasks",
      href: "/dashboard/tasks",
    });
  }

  if (input.commissionOverdueCount > 0) {
    actions.push({
      id: "overdue-commissions",
      priority: "HIGH",
      title: `Follow up on ${input.commissionOverdueCount} overdue commission ${
        input.commissionOverdueCount === 1 ? "invoice" : "invoices"
      }`,
      reason: "Accounting payout window exceeded — nudge property AP desk.",
      ctaLabel: "Open Ledger",
      href: "/dashboard/commissions",
    });
  }

  const unconfirmedTours = input.upcomingTours.filter(
    (t) => !t.guest_card_registered
  );
  if (unconfirmedTours.length > 0) {
    const firstTour = unconfirmedTours[0];
    actions.push({
      id: "unconfirmed-guest-cards",
      priority: "HIGH",
      title: `Register guest card for ${unconfirmedTours.length} upcoming ${
        unconfirmedTours.length === 1 ? "tour" : "tours"
      }`,
      reason: `${firstTour.client_name || "Client"} at ${
        firstTour.property_name || "DFW property"
      } needs guest-card confirmation to protect commission attribution.`,
      ctaLabel: "Confirm Tour",
      href: "/dashboard/tours",
    });
  }

  const newLeads = input.recentLeads.filter((l) => l.status === "NEW");
  if (newLeads.length > 0) {
    const latest = newLeads[0];
    actions.push({
      id: "new-leads",
      priority: "HIGH",
      title: `Respond to ${newLeads.length} new inbound ${
        newLeads.length === 1 ? "inquiry" : "inquiries"
      }`,
      reason: `${latest.client_name || "Renter"} is awaiting initial locator contact.`,
      ctaLabel: "Open Leads",
      href: "/dashboard/leads",
    });
  }

  if (input.upcomingRenewals.length > 0) {
    const nextRenewal = input.upcomingRenewals[0];
    actions.push({
      id: "lease-renewals",
      priority: "MEDIUM",
      title: `Reach out on ${input.upcomingRenewals.length} upcoming lease ${
        input.upcomingRenewals.length === 1 ? "renewal" : "renewals"
      }`,
      reason: `${nextRenewal.full_name} has a lease ending within 120 days — confirm renewal or new tour.`,
      ctaLabel: "Open Client",
      href: `/dashboard/clients/${nextRenewal.id}`,
    });
  }

  const needsMatchClient = input.priorityClients.find(
    (c) => c.status === "New Lead" || c.status === "Contacted"
  );
  if (needsMatchClient) {
    actions.push({
      id: `match-${needsMatchClient.id}`,
      priority: "MEDIUM",
      title: `Run AI match search for ${needsMatchClient.full_name}`,
      reason: `Client is in "${needsMatchClient.status}" — generate grounded property matches and a comparison shortlist.`,
      ctaLabel: "Run AI Match",
      href: `/dashboard/search?clientId=${needsMatchClient.id}`,
    });
  }

  if (input.unverifiedProperties > 0) {
    actions.push({
      id: "verify-properties",
      priority: "NORMAL",
      title: `Audit ${input.unverifiedProperties} DFW ${
        input.unverifiedProperties === 1 ? "community" : "communities"
      } needing verification`,
      reason: "Some shared listings are outside the 14-day verification window.",
      ctaLabel: "Open Catalog",
      href: "/dashboard/properties",
    });
  }

  return actions.slice(0, 5);
}

export async function getDashboardOverview(
  authUserId: string
): Promise<DashboardOverviewData> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return {
        counts: {
          activeLeads: 0,
          activeClients: 0,
          searchesInProgress: 0,
          followUpsDue: 0,
          upcomingTours: 0,
          sharedPropertiesCatalog: 0,
          propertyMatches: 0,
          overdueTasks: 0,
          unverifiedProperties: 0,
        },
        conversionMetrics: {
          totalClients: 0,
          touringClients: 0,
          appliedClients: 0,
          leasedClients: 0,
          leaseConversionRatePct: null,
        },
        commissionSummary: {
          pendingAmount: 0,
          invoicedAmount: 0,
          paidAmount: 0,
          overdueCount: 0,
        },
        upcomingRenewals: [],
        recentLeads: [],
        dueTasks: [],
        overdueTasks: [],
        priorityClients: [],
        upcomingTours: [],
        recentActivity: [],
        propertyActivity: [],
        recommendedActions: [],
      };
    }

    const nowIso = new Date().toISOString();
    const renewalCutoff = new Date(
      Date.now() + 120 * 24 * 60 * 60 * 1000
    )
      .toISOString()
      .slice(0, 10);

    const [
      leadsCountRes,
      allNonArchivedClientsRes,
      searchesCountRes,
      tasksCountRes,
      overdueCountRes,
      toursCountRes,
      matchesCountRes,
      activePropsRes,
      propSourcesRes,
      recentLeadsRes,
      dueTasksRes,
      overdueTasksRes,
      upcomingToursRes,
      recentActivityRes,
      commissionsRes,
      renewalsRes,
    ] = await Promise.all([
      supabase
        .from("leads")
        .select("id", { count: "exact", head: true })
        .in("status", ["NEW", "CONTACTED", "QUALIFIED"]),
      supabase
        .from("clients")
        .select("*")
        .eq("is_archived", false)
        .order("updated_at", { ascending: false }),
      supabase
        .from("searches")
        .select("id", { count: "exact", head: true })
        .eq("status", "ACTIVE"),
      supabase
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .neq("status", "COMPLETED"),
      supabase
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .neq("status", "COMPLETED")
        .lt("due_date", nowIso),
      supabase
        .from("tours")
        .select("id", { count: "exact", head: true })
        .in("status", ["REQUESTED", "CONFIRMED"]),
      supabase
        .from("matches")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("properties")
        .select("id, property_name, city")
        .in("property_status", ["ACTIVE", "LEASE_UP"]),
      supabase
        .from("property_sources")
        .select("*")
        .order("last_checked_at", { ascending: false }),
      supabase
        .from("leads")
        .select("id, agent_id, client_id, source, status, consent_status, created_at, clients(full_name, email, phone)")
        .in("status", ["NEW", "CONTACTED", "QUALIFIED"])
        .order("created_at", { ascending: false })
        .limit(5),
      supabase
        .from("tasks")
        .select("*, clients(full_name)")
        .neq("status", "COMPLETED")
        .order("due_date", { ascending: true })
        .limit(5),
      supabase
        .from("tasks")
        .select("*, clients(full_name)")
        .neq("status", "COMPLETED")
        .lt("due_date", nowIso)
        .order("due_date", { ascending: true })
        .limit(5),
      supabase
        .from("tours")
        .select("*, clients(full_name), properties(property_name)")
        .in("status", ["REQUESTED", "CONFIRMED"])
        .order("scheduled_at", { ascending: true })
        .limit(5),
      supabase
        .from("interactions")
        .select("*, clients(full_name)")
        .order("interaction_date", { ascending: false })
        .limit(8),
      supabase
        .from("commissions")
        .select("status, move_in_date, invoice_sent_at, expected_payout_days, agent_net_amount"),
      supabase
        .from("clients")
        .select("*, leased_property:properties!clients_leased_property_id_fkey(property_name)")
        .eq("is_archived", false)
        .not("lease_end_date", "is", null)
        .lte("lease_end_date", renewalCutoff)
        .order("lease_end_date", { ascending: true })
        .limit(5),
    ]);

    const nonArchivedClients = (allNonArchivedClientsRes.data ?? []) as ClientRecord[];
    const activeClientsList = nonArchivedClients.filter(
      (cl) => cl.status !== "Lost" && cl.status !== "Inactive"
    );
    const priorityStatuses = new Set([
      "New Lead",
      "Tour Scheduled",
      "Applied",
      "Shortlist Sent",
      "Searching",
      "Contacted",
    ]);
    const priorityClients = activeClientsList
      .filter((cl) => priorityStatuses.has(cl.status))
      .slice(0, 5);

    const totalClients = nonArchivedClients.length;
    const touringClients = nonArchivedClients.filter((cl) =>
      ["Tour Scheduled", "Applied", "Leased"].includes(cl.status)
    ).length;
    const appliedClients = nonArchivedClients.filter((cl) =>
      ["Applied", "Leased"].includes(cl.status)
    ).length;
    const leasedClients = nonArchivedClients.filter(
      (cl) => cl.status === "Leased"
    ).length;

    const activeProps = (activePropsRes.data ?? []) as Array<{
      id: string;
      property_name: string;
      city: string;
    }>;
    const propMap = new Map(activeProps.map((p) => [p.id, p]));
    const allSources = (propSourcesRes.data ?? []) as PropertySourceRecord[];
    const sourcesByProp = new Map<string, PropertySourceRecord[]>();
    for (const s of allSources) {
      const arr = sourcesByProp.get(s.property_id) ?? [];
      arr.push(s);
      sourcesByProp.set(s.property_id, arr);
    }

    let unverifiedProperties = 0;
    for (const prop of activeProps) {
      const summary = computeVerificationSummary(sourcesByProp.get(prop.id) ?? []);
      if (summary.status !== "VERIFIED") {
        unverifiedProperties++;
      }
    }

    const propertyActivity: PropertyActivityItem[] = allSources
      .slice(0, 5)
      .map((s) => {
        const prop = propMap.get(s.property_id);
        return {
          id: s.id,
          property_id: s.property_id,
          property_name: prop?.property_name || "DFW Community",
          city: prop?.city || "DFW",
          source_name: s.source_name,
          source_type: s.source_type,
          verification_status: s.verification_status,
          last_checked_at: s.last_checked_at,
        };
      });

    const commRows = (commissionsRes.data ?? []) as Array<Payout & {
      agent_net_amount: number;
    }>;
    const commissionSummary = {
      pendingAmount: commRows
        .filter((r) => r.status === "PENDING_MOVE_IN")
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      invoicedAmount: commRows
        .filter(
          (r) =>
            r.status === "INVOICE_SENT" ||
            r.status === "OVERDUE" ||
            r.status === "DISPUTED"
        )
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      paidAmount: commRows
        .filter((r) => r.status === "PAID")
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      overdueCount: commRows.filter((r) => isOverdue(r)).length,
    };

    const upcomingRenewals = (renewalsRes.data ?? []).map(
      (r: Record<string, unknown>) => {
        const lp = r.leased_property as { property_name?: string } | null;
        return {
          ...(r as unknown as ClientRecord),
          leased_property_name: lp?.property_name ?? null,
        };
      }
    );

    const recentLeads = (recentLeadsRes.data ?? []).map(
      (r: Record<string, unknown>) => {
        const c = r.clients as {
          full_name?: string;
          email?: string;
          phone?: string;
        } | null;
        return {
          ...(r as unknown as OverviewLead),
          client_name: c?.full_name ?? null,
          client_email: c?.email ?? null,
          client_phone: c?.phone ?? null,
        };
      }
    );

    const mapTask = (r: Record<string, unknown>): TaskRecord => {
      const c = r.clients as { full_name?: string } | null;
      return {
        ...(r as unknown as TaskRecord),
        client_name: c?.full_name ?? null,
      };
    };
    const dueTasks = (dueTasksRes.data ?? []).map(mapTask);
    const overdueTasks = (overdueTasksRes.data ?? []).map(mapTask);

    const upcomingTours = (upcomingToursRes.data ?? []).map(
      (r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string } | null;
        const p = r.properties as { property_name?: string } | null;
        return {
          ...(r as unknown as TourRecord),
          client_name: c?.full_name ?? null,
          property_name: p?.property_name ?? null,
        };
      }
    );

    const recentActivity = (recentActivityRes.data ?? []).map(
      (r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string } | null;
        return {
          ...(r as unknown as InteractionRecord),
          client_name: c?.full_name ?? null,
        };
      }
    );

    const recommendedActions = buildRecommendedActions({
      overdueTasks,
      commissionOverdueCount: commissionSummary.overdueCount,
      upcomingTours,
      recentLeads,
      upcomingRenewals,
      priorityClients,
      unverifiedProperties,
    });

    return {
      counts: {
        activeLeads: leadsCountRes.count ?? 0,
        activeClients: activeClientsList.length,
        searchesInProgress: searchesCountRes.count ?? 0,
        followUpsDue: tasksCountRes.count ?? 0,
        upcomingTours: toursCountRes.count ?? 0,
        sharedPropertiesCatalog: activeProps.length,
        propertyMatches: matchesCountRes.count ?? 0,
        overdueTasks: overdueCountRes.count ?? 0,
        unverifiedProperties,
      },
      conversionMetrics: {
        totalClients,
        touringClients,
        appliedClients,
        leasedClients,
        leaseConversionRatePct:
          totalClients > 0
            ? Math.round((leasedClients / totalClients) * 100)
            : null,
      },
      commissionSummary,
      upcomingRenewals,
      recentLeads,
      dueTasks,
      overdueTasks,
      priorityClients,
      upcomingTours,
      recentActivity,
      propertyActivity,
      recommendedActions,
    };
  }

  return withTenantDb(authUserId, async (tx) => {
    const countsRes = await tx.query<{
      active_leads: string;
      active_clients: string;
      searches_in_progress: string;
      follow_ups_due: string;
      overdue_tasks: string;
      upcoming_tours: string;
      shared_properties: string;
      property_matches: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM public.leads WHERE status IN ('NEW', 'CONTACTED', 'QUALIFIED'))::text AS active_leads,
        (SELECT COUNT(*) FROM public.clients WHERE is_archived = FALSE AND status NOT IN ('Lost', 'Inactive'))::text AS active_clients,
        (SELECT COUNT(*) FROM public.searches WHERE status = 'ACTIVE')::text AS searches_in_progress,
        (SELECT COUNT(*) FROM public.tasks WHERE status != 'COMPLETED')::text AS follow_ups_due,
        (SELECT COUNT(*) FROM public.tasks WHERE status != 'COMPLETED' AND due_date IS NOT NULL AND due_date < NOW())::text AS overdue_tasks,
        (SELECT COUNT(*) FROM public.tours WHERE status IN ('REQUESTED', 'CONFIRMED'))::text AS upcoming_tours,
        (SELECT COUNT(*) FROM public.properties WHERE property_status IN ('ACTIVE', 'LEASE_UP'))::text AS shared_properties,
        (SELECT COUNT(*) FROM public.matches)::text AS property_matches
    `);

    const c = countsRes.rows[0];

    const conversionRes = await tx.query<{
      total_clients: string;
      touring_clients: string;
      applied_clients: string;
      leased_clients: string;
    }>(`
      SELECT
        COUNT(*) FILTER (WHERE is_archived = FALSE)::text AS total_clients,
        COUNT(*) FILTER (WHERE is_archived = FALSE AND status IN ('Tour Scheduled', 'Applied', 'Leased'))::text AS touring_clients,
        COUNT(*) FILTER (WHERE is_archived = FALSE AND status IN ('Applied', 'Leased'))::text AS applied_clients,
        COUNT(*) FILTER (WHERE is_archived = FALSE AND status = 'Leased')::text AS leased_clients
      FROM public.clients
    `);
    const conv = conversionRes.rows[0];
    const totalClients = Number(conv?.total_clients || 0);
    const touringClients = Number(conv?.touring_clients || 0);
    const appliedClients = Number(conv?.applied_clients || 0);
    const leasedClients = Number(conv?.leased_clients || 0);

    const [
      recentLeadsRes,
      dueTasksRes,
      overdueTasksRes,
      priorityClientsRes,
      upcomingToursRes,
      recentActivityRes,
      commSummaryRes,
      upcomingRenewalsRes,
      activePropsRes,
      propSourcesRes,
      propertyActivityRes,
    ] = await Promise.all([
      tx.query<OverviewLead>(`
        SELECT l.id, l.agent_id, l.client_id, l.source, l.status, l.consent_status, l.created_at,
          c.full_name AS client_name, c.email AS client_email, c.phone AS client_phone
        FROM public.leads l
        JOIN public.clients c ON c.id = l.client_id
        WHERE l.status IN ('NEW', 'CONTACTED', 'QUALIFIED')
        ORDER BY l.created_at DESC
        LIMIT 5
      `),
      tx.query<TaskRecord>(`
        SELECT t.*, c.full_name AS client_name
        FROM public.tasks t
        LEFT JOIN public.clients c ON c.id = t.client_id
        WHERE t.status != 'COMPLETED'
        ORDER BY t.due_date ASC NULLS LAST, t.created_at DESC
        LIMIT 5
      `),
      tx.query<TaskRecord>(`
        SELECT t.*, c.full_name AS client_name
        FROM public.tasks t
        LEFT JOIN public.clients c ON c.id = t.client_id
        WHERE t.status != 'COMPLETED' AND t.due_date IS NOT NULL AND t.due_date < NOW()
        ORDER BY t.due_date ASC
        LIMIT 5
      `),
      tx.query<ClientRecord>(`
        SELECT *
        FROM public.clients
        WHERE is_archived = FALSE
          AND status IN ('New Lead', 'Contacted', 'Searching', 'Shortlist Sent', 'Tour Scheduled', 'Applied')
        ORDER BY updated_at DESC
        LIMIT 5
      `),
      tx.query<TourRecord>(`
        SELECT tr.*, c.full_name AS client_name, p.property_name
        FROM public.tours tr
        LEFT JOIN public.clients c ON c.id = tr.client_id
        LEFT JOIN public.properties p ON p.id = tr.property_id
        WHERE tr.status IN ('REQUESTED', 'CONFIRMED')
        ORDER BY tr.scheduled_at ASC
        LIMIT 5
      `),
      tx.query<InteractionRecord>(`
        SELECT i.*, c.full_name AS client_name
        FROM public.interactions i
        JOIN public.clients c ON c.id = i.client_id
        ORDER BY i.interaction_date DESC
        LIMIT 8
      `),
      tx.query<Payout & { agent_net_amount: number }>(
        `SELECT status, move_in_date::text, invoice_sent_at, expected_payout_days, agent_net_amount FROM public.commissions`
      ),
      tx.query<ClientRecord>(`
        SELECT cl.*, p.property_name AS leased_property_name
        FROM public.clients cl
        LEFT JOIN public.properties p ON p.id = cl.leased_property_id
        WHERE cl.is_archived = FALSE
          AND cl.lease_end_date IS NOT NULL
          AND cl.lease_end_date <= (CURRENT_DATE + INTERVAL '120 days')
        ORDER BY cl.lease_end_date ASC
        LIMIT 5
      `),
      tx.query<{ id: string }>(
        `SELECT id FROM public.properties WHERE property_status IN ('ACTIVE', 'LEASE_UP')`
      ),
      tx.query<PropertySourceRecord>(
        `SELECT * FROM public.property_sources ORDER BY last_checked_at DESC`
      ),
      tx.query<PropertyActivityItem>(`
        SELECT ps.id, ps.property_id,
               COALESCE(p.property_name, 'DFW Community') AS property_name,
               COALESCE(p.city, 'DFW') AS city,
               ps.source_name, ps.source_type, ps.verification_status, ps.last_checked_at
        FROM public.property_sources ps
        LEFT JOIN public.properties p ON p.id = ps.property_id
        ORDER BY ps.last_checked_at DESC
        LIMIT 5
      `),
    ]);

    const sourcesByProp = new Map<string, PropertySourceRecord[]>();
    for (const s of propSourcesRes.rows) {
      const arr = sourcesByProp.get(s.property_id) ?? [];
      arr.push(s);
      sourcesByProp.set(s.property_id, arr);
    }
    let unverifiedProperties = 0;
    for (const prop of activePropsRes.rows) {
      const summary = computeVerificationSummary(sourcesByProp.get(prop.id) ?? []);
      if (summary.status !== "VERIFIED") {
        unverifiedProperties++;
      }
    }

    const commissionSummary = {
      pendingAmount: commSummaryRes.rows
        .filter((r) => r.status === "PENDING_MOVE_IN")
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      invoicedAmount: commSummaryRes.rows
        .filter(
          (r) =>
            r.status === "INVOICE_SENT" ||
            r.status === "OVERDUE" ||
            r.status === "DISPUTED"
        )
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      paidAmount: commSummaryRes.rows
        .filter((r) => r.status === "PAID")
        .reduce((acc, r) => acc + Number(r.agent_net_amount || 0), 0),
      overdueCount: commSummaryRes.rows.filter((r) => isOverdue(r))
        .length,
    };

    const recommendedActions = buildRecommendedActions({
      overdueTasks: overdueTasksRes.rows,
      commissionOverdueCount: commissionSummary.overdueCount,
      upcomingTours: upcomingToursRes.rows,
      recentLeads: recentLeadsRes.rows,
      upcomingRenewals: upcomingRenewalsRes.rows,
      priorityClients: priorityClientsRes.rows,
      unverifiedProperties,
    });

    return {
      counts: {
        activeLeads: Number(c?.active_leads || 0),
        activeClients: Number(c?.active_clients || 0),
        searchesInProgress: Number(c?.searches_in_progress || 0),
        followUpsDue: Number(c?.follow_ups_due || 0),
        upcomingTours: Number(c?.upcoming_tours || 0),
        sharedPropertiesCatalog: Number(c?.shared_properties || 0),
        propertyMatches: Number(c?.property_matches || 0),
        overdueTasks: Number(c?.overdue_tasks || 0),
        unverifiedProperties,
      },
      conversionMetrics: {
        totalClients,
        touringClients,
        appliedClients,
        leasedClients,
        leaseConversionRatePct:
          totalClients > 0
            ? Math.round((leasedClients / totalClients) * 100)
            : null,
      },
      commissionSummary,
      upcomingRenewals: upcomingRenewalsRes.rows,
      recentLeads: recentLeadsRes.rows,
      dueTasks: dueTasksRes.rows,
      overdueTasks: overdueTasksRes.rows,
      priorityClients: priorityClientsRes.rows,
      upcomingTours: upcomingToursRes.rows,
      recentActivity: recentActivityRes.rows,
      propertyActivity: propertyActivityRes.rows,
      recommendedActions,
    };
  });
}
