import { withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import type {
  InteractionRecord,
  LeadRecord,
  TaskRecord,
  TourRecord,
} from "@/types/domain";

export interface DashboardOverviewData {
  counts: {
    activeLeads: number;
    activeClients: number;
    searchesInProgress: number;
    followUpsDue: number;
    upcomingTours: number;
    sharedPropertiesCatalog: number;
  };
  recentLeads: LeadRecord[];
  dueTasks: TaskRecord[];
  upcomingTours: TourRecord[];
  recentActivity: InteractionRecord[];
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
        },
        recentLeads: [],
        dueTasks: [],
        upcomingTours: [],
        recentActivity: [],
      };
    }

    const [
      leadsCountRes,
      clientsCountRes,
      searchesCountRes,
      tasksCountRes,
      toursCountRes,
      propsCountRes,
      recentLeadsRes,
      dueTasksRes,
      upcomingToursRes,
      recentActivityRes,
    ] = await Promise.all([
      supabase
        .from("leads")
        .select("id", { count: "exact", head: true })
        .in("status", ["NEW", "CONTACTED", "QUALIFIED"]),
      supabase
        .from("clients")
        .select("id", { count: "exact", head: true })
        .eq("is_archived", false)
        .not("status", "in", '("Lost","Inactive")'),
      supabase
        .from("searches")
        .select("id", { count: "exact", head: true })
        .eq("status", "ACTIVE"),
      supabase
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .neq("status", "COMPLETED"),
      supabase
        .from("tours")
        .select("id", { count: "exact", head: true })
        .in("status", ["REQUESTED", "CONFIRMED"]),
      supabase
        .from("properties")
        .select("id", { count: "exact", head: true })
        .in("property_status", ["ACTIVE", "LEASE_UP"]),
      supabase
        .from("leads")
        .select("*, clients(full_name, email, phone)")
        .order("created_at", { ascending: false })
        .limit(5),
      supabase
        .from("tasks")
        .select("*, clients(full_name)")
        .neq("status", "COMPLETED")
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
    ]);

    return {
      counts: {
        activeLeads: leadsCountRes.count ?? 0,
        activeClients: clientsCountRes.count ?? 0,
        searchesInProgress: searchesCountRes.count ?? 0,
        followUpsDue: tasksCountRes.count ?? 0,
        upcomingTours: toursCountRes.count ?? 0,
        sharedPropertiesCatalog: propsCountRes.count ?? 0,
      },
      recentLeads: (recentLeadsRes.data ?? []).map((r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string; email?: string; phone?: string } | null;
        return {
          ...(r as unknown as LeadRecord),
          client_name: c?.full_name ?? null,
          client_email: c?.email ?? null,
          client_phone: c?.phone ?? null,
        };
      }),
      dueTasks: (dueTasksRes.data ?? []).map((r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string } | null;
        return {
          ...(r as unknown as TaskRecord),
          client_name: c?.full_name ?? null,
        };
      }),
      upcomingTours: (upcomingToursRes.data ?? []).map((r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string } | null;
        const p = r.properties as { property_name?: string } | null;
        return {
          ...(r as unknown as TourRecord),
          client_name: c?.full_name ?? null,
          property_name: p?.property_name ?? null,
        };
      }),
      recentActivity: (recentActivityRes.data ?? []).map((r: Record<string, unknown>) => {
        const c = r.clients as { full_name?: string } | null;
        return {
          ...(r as unknown as InteractionRecord),
          client_name: c?.full_name ?? null,
        };
      }),
    };
  }

  return withTenantDb(authUserId, async (tx) => {
    const countsRes = await tx.query<{
      active_leads: string;
      active_clients: string;
      searches_in_progress: string;
      follow_ups_due: string;
      upcoming_tours: string;
      shared_properties: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM public.leads WHERE status IN ('NEW', 'CONTACTED', 'QUALIFIED'))::text AS active_leads,
        (SELECT COUNT(*) FROM public.clients WHERE is_archived = FALSE AND status NOT IN ('Lost', 'Inactive'))::text AS active_clients,
        (SELECT COUNT(*) FROM public.searches WHERE status = 'ACTIVE')::text AS searches_in_progress,
        (SELECT COUNT(*) FROM public.tasks WHERE status != 'COMPLETED')::text AS follow_ups_due,
        (SELECT COUNT(*) FROM public.tours WHERE status IN ('REQUESTED', 'CONFIRMED'))::text AS upcoming_tours,
        (SELECT COUNT(*) FROM public.properties WHERE property_status IN ('ACTIVE', 'LEASE_UP'))::text AS shared_properties
    `);

    const c = countsRes.rows[0];

    const recentLeadsRes = await tx.query<LeadRecord>(`
      SELECT l.*, c.full_name AS client_name, c.email AS client_email, c.phone AS client_phone
      FROM public.leads l
      JOIN public.clients c ON c.id = l.client_id
      ORDER BY l.created_at DESC
      LIMIT 5
    `);

    const dueTasksRes = await tx.query<TaskRecord>(`
      SELECT t.*, c.full_name AS client_name
      FROM public.tasks t
      LEFT JOIN public.clients c ON c.id = t.client_id
      WHERE t.status != 'COMPLETED'
      ORDER BY t.due_date ASC NULLS LAST, t.created_at DESC
      LIMIT 5
    `);

    const upcomingToursRes = await tx.query<TourRecord>(`
      SELECT tr.*, c.full_name AS client_name, p.property_name
      FROM public.tours tr
      JOIN public.clients c ON c.id = tr.client_id
      JOIN public.properties p ON p.id = tr.property_id
      WHERE tr.status IN ('REQUESTED', 'CONFIRMED')
      ORDER BY tr.scheduled_at ASC
      LIMIT 5
    `);

    const recentActivityRes = await tx.query<InteractionRecord>(`
      SELECT i.*, c.full_name AS client_name
      FROM public.interactions i
      JOIN public.clients c ON c.id = i.client_id
      ORDER BY i.interaction_date DESC
      LIMIT 8
    `);

    return {
      counts: {
        activeLeads: Number(c?.active_leads || 0),
        activeClients: Number(c?.active_clients || 0),
        searchesInProgress: Number(c?.searches_in_progress || 0),
        followUpsDue: Number(c?.follow_ups_due || 0),
        upcomingTours: Number(c?.upcoming_tours || 0),
        sharedPropertiesCatalog: Number(c?.shared_properties || 0),
      },
      recentLeads: recentLeadsRes.rows,
      dueTasks: dueTasksRes.rows,
      upcomingTours: upcomingToursRes.rows,
      recentActivity: recentActivityRes.rows,
    };
  });
}
