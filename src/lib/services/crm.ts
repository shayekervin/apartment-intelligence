import { tourLabel } from "@/lib/tour-time";
import crypto from "node:crypto";
import { withAnonDb, withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import { type LeadListItem } from "@/lib/services/lead-intake";
import {
  buildLeadSummary,
  evaluateLeadNextAction,
  type LeadMatchVerificationInput,
} from "@/lib/services/lead-summary";
import {
  matchRationaleSchema,
  matchReasonChipsSchema,
} from "@/lib/validations/schemas";
import { deriveFallbackChipsFromRationale } from "@/lib/services/reason-chips";
import type {
  ClientRecord,
  ClientStatus,
  ComparisonReportRecord,
  ExtractedSearchCriteria,
  InteractionRecord,
  LeadReactionSummary,
  LeadRecord,
  LeadStatus,
  MatchRationale,
  MatchReasonChip,
  MatchScoreBreakdown,
  PublicTourPassport,
  RenterPreferencesRecord,
  RenterReaction,
  SearchRecord,
  TaskRecord,
  TaskStatus,
  TourRecord,
  TourStatus,
} from "@/types/domain";
import { assertSupabaseUpdateMatched, assertSupabaseWrite } from "@/lib/supabase/write-error";

export interface ListClientsOptions {
  search?: string;
  status?: string;
  includeArchived?: boolean;
}

export async function listClients(
  authUserId: string,
  options: ListClientsOptions = {}
): Promise<ClientRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];

    let query = supabase
      .from("clients")
      .select("*")
      .order("updated_at", { ascending: false });

    if (!options.includeArchived) {
      query = query.eq("is_archived", false);
    }
    if (options.status && options.status !== "ALL") {
      query = query.eq("status", options.status);
    }

    const { data, error } = await query;
    if (error || !data) return [];

    let rows = (data as ClientRecord[]).map((r) => ({
      ...r,
      bedroom_count: r.bedroom_count !== null ? Number(r.bedroom_count) : null,
      bathroom_count: r.bathroom_count !== null ? Number(r.bathroom_count) : null,
    }));

    if (options.search && options.search.trim()) {
      const q = options.search.trim().toLowerCase();
      rows = rows.filter((r) =>
        `${r.full_name} ${r.email || ""} ${r.phone || ""}`
          .toLowerCase()
          .includes(q)
      );
    }
    return rows;
  }

  return withTenantDb(authUserId, async (tx) => {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!options.includeArchived) {
      conditions.push("is_archived = FALSE");
    }
    if (options.status && options.status !== "ALL") {
      params.push(options.status);
      conditions.push(`status = $${params.length}`);
    }
    if (options.search && options.search.trim()) {
      params.push(`%${options.search.trim()}%`);
      conditions.push(
        `(full_name ILIKE $${params.length} OR COALESCE(email, '') ILIKE $${params.length} OR COALESCE(phone, '') ILIKE $${params.length})`
      );
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const res = await tx.query<ClientRecord>(
      `SELECT * FROM public.clients ${whereClause} ORDER BY updated_at DESC`,
      params
    );
    return res.rows.map((r) => ({
      ...r,
      bedroom_count: r.bedroom_count !== null ? Number(r.bedroom_count) : null,
      bathroom_count: r.bathroom_count !== null ? Number(r.bathroom_count) : null,
    }));
  });
}

export async function createClientRecord(
  authUserId: string,
  agentId: string,
  input: {
    full_name: string;
    email?: string | null;
    phone?: string | null;
    status?: string;
    move_in_date?: string | null;
    budget_min?: number | null;
    budget_max?: number | null;
    preferred_locations?: string[];
    bedroom_count?: number | null;
    bathroom_count?: number | null;
    notes?: string | null;
  }
): Promise<ClientRecord> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data: client } = assertSupabaseWrite(await supabase
      .from("clients")
      .insert({
        agent_id: agentId,
        full_name: input.full_name.trim(),
        email: input.email?.trim() || null,
        phone: input.phone?.trim() || null,
        status: input.status || "New Lead",
        move_in_date: input.move_in_date?.trim() || null,
        budget_min: input.budget_min ?? null,
        budget_max: input.budget_max ?? null,
        preferred_locations: input.preferred_locations ?? [],
        bedroom_count: input.bedroom_count ?? null,
        bathroom_count: input.bathroom_count ?? null,
        notes: input.notes?.trim() || null,
      })
      .select("*")
      .single(), "insert", "clients");

    if (!client) {
      throw new Error("Failed to create client.");
    }

    assertSupabaseWrite(await supabase.from("renter_preferences").upsert(
      {
        client_id: client.id,
        agent_id: agentId,
        preferred_neighborhoods: input.preferred_locations ?? [],
        budget_min: input.budget_min ?? null,
        budget_max: input.budget_max ?? null,
        bedroom_count: input.bedroom_count ?? null,
        bathroom_count: input.bathroom_count ?? null,
        move_in_date: input.move_in_date?.trim() || null,
        additional_requirements: input.notes?.trim() || null,
      },
      { onConflict: "client_id" }
    ), "upsert", "renter_preferences");

    assertSupabaseWrite(await supabase.from("leads").insert({
      agent_id: agentId,
      client_id: client.id,
      source: "MANUAL",
      status: "NEW",
      consent_status: "GRANTED",
      consent_text: "Agent direct CRM entry",
      intake_transcript: input.notes?.trim() || "Manual CRM client entry",
    }), "insert", "leads");

    if (input.notes?.trim()) {
      assertSupabaseWrite(await supabase.from("interactions").insert({
        agent_id: agentId,
        client_id: client.id,
        interaction_type: "NOTE",
        content: input.notes.trim(),
      }), "insert", "interactions");
    }

    const autoAction = evaluateLeadNextAction({
      clientName: client.full_name,
      leadStatus: "NEW",
      consentStatus: "GRANTED",
      createdAt: client.created_at ?? new Date().toISOString(),
    });
    if (autoAction) {
      assertSupabaseWrite(await supabase.from("tasks").insert({
        agent_id: agentId,
        client_id: client.id,
        title: autoAction.taskTitle,
        description: autoAction.taskDescription,
        due_date: autoAction.dueDateIso,
        status: "PENDING",
      }), "insert", "tasks");
    }

    return client as ClientRecord;
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<ClientRecord>(
      `INSERT INTO public.clients (
         agent_id, full_name, email, phone, status, move_in_date,
         budget_min, budget_max, preferred_locations, bedroom_count,
         bathroom_count, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        agentId,
        input.full_name.trim(),
        input.email?.trim() || null,
        input.phone?.trim() || null,
        input.status || "New Lead",
        input.move_in_date?.trim() || null,
        input.budget_min ?? null,
        input.budget_max ?? null,
        input.preferred_locations ?? [],
        input.bedroom_count ?? null,
        input.bathroom_count ?? null,
        input.notes?.trim() || null,
      ]
    );
    const client = res.rows[0];

    await tx.query(
      `INSERT INTO public.renter_preferences (
         client_id, agent_id, preferred_neighborhoods, budget_min, budget_max,
         bedroom_count, bathroom_count, move_in_date, additional_requirements
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (client_id) DO NOTHING`,
      [
        client.id,
        agentId,
        input.preferred_locations ?? [],
        input.budget_min ?? null,
        input.budget_max ?? null,
        input.bedroom_count ?? null,
        input.bathroom_count ?? null,
        input.move_in_date?.trim() || null,
        input.notes?.trim() || null,
      ]
    );

    await tx.query(
      `INSERT INTO public.leads (
         agent_id, client_id, source, status, consent_status, consent_text, intake_transcript
       ) VALUES ($1, $2, 'MANUAL', 'NEW', 'GRANTED', 'Agent direct CRM entry', $3)`,
      [agentId, client.id, input.notes?.trim() || "Manual CRM client entry"]
    );

    if (input.notes?.trim()) {
      await tx.query(
        `INSERT INTO public.interactions (
           agent_id, client_id, interaction_type, content
         ) VALUES ($1, $2, 'NOTE', $3)`,
        [agentId, client.id, input.notes.trim()]
      );
    }

    const autoAction = evaluateLeadNextAction({
      clientName: client.full_name,
      leadStatus: "NEW",
      consentStatus: "GRANTED",
      createdAt: client.created_at ?? new Date().toISOString(),
    });
    if (autoAction) {
      await tx.query(
        `INSERT INTO public.tasks (
           agent_id, client_id, title, description, due_date, status
         ) VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
        [
          agentId,
          client.id,
          autoAction.taskTitle,
          autoAction.taskDescription,
          autoAction.dueDateIso,
        ]
      );
    }

    return client;
  });
}

export interface ClientProfileBundle {
  client: ClientRecord;
  preferences: RenterPreferencesRecord | null;
  searches: Array<
    SearchRecord & {
      matches: Array<{
        id: string;
        property_id: string;
        property_name: string;
        city: string;
        neighborhood: string | null;
        match_rank: number;
        reason_chips: MatchReasonChip[];
        match_score: number;
        match_explanation: string;
        match_rationale?: MatchRationale | null;
        mismatch_reasons: string[];
        score_breakdown: MatchScoreBreakdown | null;
        verification_status: string;
      }>;
    }
  >;
  interactions: InteractionRecord[];
  tasks: TaskRecord[];
  tours: TourRecord[];
  comparisons: Array<
    Pick<
      ComparisonReportRecord,
      "id" | "title" | "share_token" | "status" | "created_at"
    >
  >;
}

function parseMatchRationale(raw: unknown): MatchRationale | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = matchRationaleSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseReasonChips(
  raw: unknown,
  rationale: MatchRationale | null
): MatchReasonChip[] {
  if (Array.isArray(raw)) {
    const parsed = matchReasonChipsSchema.safeParse(raw);
    if (parsed.success && parsed.data.length > 0) {
      return parsed.data;
    }
  }
  return deriveFallbackChipsFromRationale(rationale);
}

function parseScoreBreakdown(raw: unknown): MatchScoreBreakdown | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const keys = [
    "budget",
    "geography",
    "bedrooms",
    "bathrooms",
    "amenities",
    "parking",
    "pets",
    "moveIn",
  ] as const;
  for (const key of keys) {
    if (typeof obj[key] !== "number" || !Number.isFinite(obj[key])) {
      return null;
    }
  }
  return {
    budget: obj.budget as number,
    geography: obj.geography as number,
    bedrooms: obj.bedrooms as number,
    bathrooms: obj.bathrooms as number,
    amenities: obj.amenities as number,
    parking: obj.parking as number,
    pets: obj.pets as number,
    moveIn: obj.moveIn as number,
  };
}

function normalizeRenterPreferencesRow(
  row: RenterPreferencesRecord | null | undefined
): RenterPreferencesRecord | null {
  if (!row) return null;
  const rawSoft = row.budget_soft as unknown;
  const budgetSoft =
    rawSoft === null || rawSoft === undefined || rawSoft === ""
      ? null
      : Number.isFinite(Number(rawSoft))
        ? Number(rawSoft)
        : null;
  const rawProv = row.field_provenance as unknown;
  const fieldProvenance =
    rawProv && typeof rawProv === "object" && !Array.isArray(rawProv)
      ? (rawProv as RenterPreferencesRecord["field_provenance"])
      : {};
  return {
    ...row,
    budget_basis: row.budget_basis ?? "unknown",
    budget_soft: budgetSoft,
    move_in_month:
      row.move_in_month !== null && row.move_in_month !== undefined
        ? Number(row.move_in_month)
        : null,
    move_in_year:
      row.move_in_year !== null && row.move_in_year !== undefined
        ? Number(row.move_in_year)
        : null,
    move_in_flexible: Boolean(row.move_in_flexible),
    pets_required: row.pets_required ?? "unknown",
    parking_required:
      row.parking_required === null || row.parking_required === undefined
        ? null
        : Boolean(row.parking_required),
    field_provenance: fieldProvenance,
  };
}

export async function getClientProfileBundle(
  authUserId: string,
  clientId: string
): Promise<ClientProfileBundle | null> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;

    const { data: client } = await supabase
      .from("clients")
      .select("*")
      .eq("id", clientId)
      .maybeSingle();

    if (!client) return null;

    const [prefRes, searchesRes, interactionsRes, tasksRes, toursRes, compRes] =
      await Promise.all([
        supabase
          .from("renter_preferences")
          .select("*")
          .eq("client_id", clientId)
          .maybeSingle(),
        supabase
          .from("searches")
          .select("*")
          .eq("client_id", clientId)
          .order("created_at", { ascending: false }),
        supabase
          .from("interactions")
          .select("*")
          .eq("client_id", clientId)
          .order("interaction_date", { ascending: false }),
        supabase
          .from("tasks")
          .select("*")
          .eq("client_id", clientId)
          .order("status", { ascending: true })
          .order("due_date", { ascending: true }),
        supabase
          .from("tours")
          .select("*, properties(property_name)")
          .eq("client_id", clientId)
          .order("scheduled_at", { ascending: false }),
        supabase
          .from("comparisons")
          .select("id, title, share_token, status, created_at")
          .eq("client_id", clientId)
          .order("created_at", { ascending: false }),
      ]);

    const searchesWithMatches: ClientProfileBundle["searches"] = [];
    for (const s of (searchesRes.data ?? []) as SearchRecord[]) {
      const { data: mData } = await supabase
        .from("matches")
        .select(
          "id, property_id, match_rank, reason_chips, match_score, match_explanation, match_rationale, mismatch_reasons, score_breakdown, verification_status, properties(property_name, city, neighborhood)"
        )
        .eq("search_id", s.id)
        .order("match_rank", { ascending: true, nullsFirst: false })
        .order("match_score", { ascending: false });

      searchesWithMatches.push({
        ...s,
        matches: (mData ?? []).map((m: Record<string, unknown>, idx: number) => {
          const p = m.properties as {
            property_name?: string;
            city?: string;
            neighborhood?: string | null;
          } | null;
          const parsedRationale = parseMatchRationale(m.match_rationale);
          return {
            id: String(m.id),
            property_id: String(m.property_id),
            property_name: p?.property_name || "Apartment Community",
            city: p?.city || "DFW",
            neighborhood: p?.neighborhood ?? null,
            match_rank: m.match_rank != null ? Number(m.match_rank) : idx + 1,
            reason_chips: parseReasonChips(m.reason_chips, parsedRationale),
            match_score: Number(m.match_score),
            match_explanation: String(m.match_explanation),
            match_rationale: parsedRationale,
            mismatch_reasons: (m.mismatch_reasons as string[]) ?? [],
            score_breakdown: parseScoreBreakdown(m.score_breakdown),
            verification_status: String(m.verification_status),
          };
        }),
      });
    }

    return {
      client: {
        ...(client as ClientRecord),
        bedroom_count:
          client.bedroom_count !== null ? Number(client.bedroom_count) : null,
        bathroom_count:
          client.bathroom_count !== null ? Number(client.bathroom_count) : null,
      },
      preferences: normalizeRenterPreferencesRow(
        prefRes.data as RenterPreferencesRecord | null
      ),
      searches: searchesWithMatches,
      interactions: (interactionsRes.data ?? []) as InteractionRecord[],
      tasks: (tasksRes.data ?? []) as TaskRecord[],
      tours: (toursRes.data ?? []).map((tr: Record<string, unknown>) => {
        const p = tr.properties as { property_name?: string } | null;
        return {
          ...(tr as unknown as TourRecord),
          property_name: p?.property_name ?? null,
        };
      }),
      comparisons: (compRes.data ?? []) as ClientProfileBundle["comparisons"],
    };
  }

  return withTenantDb(authUserId, async (tx) => {
    const clientRes = await tx.query<ClientRecord>(
      "SELECT * FROM public.clients WHERE id = $1 LIMIT 1",
      [clientId]
    );
    const client = clientRes.rows[0];
    if (!client) return null;

    const prefRes = await tx.query<RenterPreferencesRecord>(
      "SELECT * FROM public.renter_preferences WHERE client_id = $1 LIMIT 1",
      [clientId]
    );

    const searchesRes = await tx.query<SearchRecord>(
      "SELECT * FROM public.searches WHERE client_id = $1 ORDER BY created_at DESC",
      [clientId]
    );

    const searchesWithMatches: ClientProfileBundle["searches"] = [];
    for (const s of searchesRes.rows) {
      const mRes = await tx.query<{
        id: string;
        property_id: string;
        property_name: string;
        city: string;
        neighborhood: string | null;
        match_rank: number | null;
        reason_chips: unknown;
        match_score: number;
        match_explanation: string;
        match_rationale: unknown;
        mismatch_reasons: string[];
        score_breakdown: unknown;
        verification_status: string;
      }>(
        `SELECT m.id, m.property_id,
                COALESCE(p.property_name, 'Apartment Community') AS property_name,
                COALESCE(p.city, 'DFW') AS city,
                p.neighborhood,
                m.match_rank, m.reason_chips,
                m.match_score, m.match_explanation, m.match_rationale, m.mismatch_reasons,
                m.score_breakdown, m.verification_status
         FROM public.matches m
         LEFT JOIN public.properties p ON p.id = m.property_id
         WHERE m.search_id = $1
         ORDER BY m.match_rank ASC NULLS LAST, m.match_score DESC`,
        [s.id]
      );
      searchesWithMatches.push({
        ...s,
        matches: mRes.rows.map((row, idx) => {
          const parsedRationale = parseMatchRationale(row.match_rationale);
          return {
            ...row,
            match_rank: row.match_rank != null ? Number(row.match_rank) : idx + 1,
            reason_chips: parseReasonChips(row.reason_chips, parsedRationale),
            match_rationale: parsedRationale,
            score_breakdown: parseScoreBreakdown(row.score_breakdown),
          };
        }),
      });
    }

    const interactionsRes = await tx.query<InteractionRecord>(
      "SELECT * FROM public.interactions WHERE client_id = $1 ORDER BY interaction_date DESC",
      [clientId]
    );

    const tasksRes = await tx.query<TaskRecord>(
      "SELECT * FROM public.tasks WHERE client_id = $1 ORDER BY status ASC, due_date ASC NULLS LAST",
      [clientId]
    );

    const toursRes = await tx.query<TourRecord>(
      `SELECT tr.*, p.property_name
       FROM public.tours tr
       LEFT JOIN public.properties p ON p.id = tr.property_id
       WHERE tr.client_id = $1
       ORDER BY tr.scheduled_at DESC`,
      [clientId]
    );

    const compRes = await tx.query<
      Pick<
        ComparisonReportRecord,
        "id" | "title" | "share_token" | "status" | "created_at"
      >
    >(
      `SELECT id, title, share_token, status, created_at
       FROM public.comparisons
       WHERE client_id = $1
       ORDER BY created_at DESC`,
      [clientId]
    );

    return {
      client: {
        ...client,
        bedroom_count:
          client.bedroom_count !== null ? Number(client.bedroom_count) : null,
        bathroom_count:
          client.bathroom_count !== null ? Number(client.bathroom_count) : null,
      },
      preferences: normalizeRenterPreferencesRow(prefRes.rows[0]),
      searches: searchesWithMatches,
      interactions: interactionsRes.rows,
      tasks: tasksRes.rows,
      tours: toursRes.rows,
      comparisons: compRes.rows,
    };
  });
}

export async function ensureLeaseRenewalTask(
  authUserId: string,
  agentId: string,
  clientId: string,
  clientName: string,
  leaseEndDate: string
): Promise<TaskRecord | null> {
  const endMs = Date.parse(leaseEndDate);
  if (Number.isNaN(endMs)) return null;
  const seventyFiveDaysMs = 75 * 24 * 60 * 60 * 1000;
  const targetMs = Math.max(Date.now() + 24 * 60 * 60 * 1000, endMs - seventyFiveDaysMs);
  const dueIso = new Date(targetMs).toISOString();
  const titlePrefix = "Lease renewal check-in";
  const taskTitle = `${titlePrefix} — ${clientName}`;
  const taskDesc = `Client lease expires ${leaseEndDate}. Reach out 60–90 days ahead to confirm renewal or line up next DFW tour / home-buyer consultation.`;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;

    const { data: existing } = await supabase
      .from("tasks")
      .select("*")
      .eq("client_id", clientId)
      .ilike("title", `${titlePrefix}%`)
      .neq("status", "COMPLETED")
      .limit(1);

    if (existing && existing.length > 0) {
      const { data: updated } = assertSupabaseWrite(await supabase
        .from("tasks")
        .update({ due_date: dueIso, description: taskDesc })
        .eq("id", existing[0].id)
        .select("*")
        .single(), "update", "tasks");
      return (updated as TaskRecord) ?? null;
    }

    const { data: inserted } = assertSupabaseWrite(await supabase
      .from("tasks")
      .insert({
        agent_id: agentId,
        client_id: clientId,
        title: taskTitle,
        description: taskDesc,
        due_date: dueIso,
        status: "PENDING",
      })
      .select("*")
      .single(), "insert", "tasks");
    return (inserted as TaskRecord) ?? null;
  }

  return withTenantDb(authUserId, async (tx) => {
    const existing = await tx.query<TaskRecord>(
      `SELECT * FROM public.tasks
       WHERE client_id = $1 AND title ILIKE $2 AND status != 'COMPLETED'
       LIMIT 1`,
      [clientId, `${titlePrefix}%`]
    );
    if (existing.rows.length > 0) {
      const upd = await tx.query<TaskRecord>(
        `UPDATE public.tasks SET due_date = $1, description = $2 WHERE id = $3 RETURNING *`,
        [dueIso, taskDesc, existing.rows[0].id]
      );
      return upd.rows[0] ?? null;
    }

    const ins = await tx.query<TaskRecord>(
      `INSERT INTO public.tasks (agent_id, client_id, title, description, due_date, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING')
       RETURNING *`,
      [agentId, clientId, taskTitle, taskDesc, dueIso]
    );
    return ins.rows[0] ?? null;
  });
}

export async function updateClientRecord(
  authUserId: string,
  clientId: string,
  updates: Partial<{
    full_name: string;
    email: string | null;
    phone: string | null;
    status: ClientStatus;
    move_in_date: string | null;
    budget_min: number | null;
    budget_max: number | null;
    preferred_locations: string[];
    bedroom_count: number | null;
    bathroom_count: number | null;
    notes: string | null;
    is_archived: boolean;
    leased_property_id: string | null;
    lease_start_date: string | null;
    lease_end_date: string | null;
    renewal_reminder_sent: boolean;
  }>
): Promise<ClientRecord | null> {
  const cleanLeasedPropId =
    updates.leased_property_id !== undefined
      ? updates.leased_property_id?.trim() || null
      : undefined;
  const cleanLeaseStart =
    updates.lease_start_date !== undefined
      ? updates.lease_start_date?.trim() || null
      : undefined;
  const cleanLeaseEnd =
    updates.lease_end_date !== undefined
      ? updates.lease_end_date?.trim() || null
      : undefined;

  let updatedClient: ClientRecord | null = null;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const patch: Record<string, unknown> = {};
    if (updates.full_name !== undefined)
      patch.full_name = updates.full_name.trim();
    if (updates.email !== undefined)
      patch.email = updates.email?.trim() || null;
    if (updates.phone !== undefined)
      patch.phone = updates.phone?.trim() || null;
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.move_in_date !== undefined)
      patch.move_in_date = updates.move_in_date?.trim() || null;
    if (updates.budget_min !== undefined) patch.budget_min = updates.budget_min;
    if (updates.budget_max !== undefined) patch.budget_max = updates.budget_max;
    if (updates.preferred_locations !== undefined)
      patch.preferred_locations = updates.preferred_locations;
    if (updates.bedroom_count !== undefined)
      patch.bedroom_count = updates.bedroom_count;
    if (updates.bathroom_count !== undefined)
      patch.bathroom_count = updates.bathroom_count;
    if (updates.notes !== undefined) patch.notes = updates.notes;
    if (updates.is_archived !== undefined)
      patch.is_archived = updates.is_archived;
    if (cleanLeasedPropId !== undefined)
      patch.leased_property_id = cleanLeasedPropId;
    if (cleanLeaseStart !== undefined)
      patch.lease_start_date = cleanLeaseStart;
    if (cleanLeaseEnd !== undefined)
      patch.lease_end_date = cleanLeaseEnd;
    if (updates.renewal_reminder_sent !== undefined)
      patch.renewal_reminder_sent = updates.renewal_reminder_sent;

    if (Object.keys(patch).length === 0) {
      const { data: existing, error: readError } = await supabase
        .from("clients")
        .select("*")
        .eq("id", clientId)
        .maybeSingle();
      if (readError) {
        console.error("Supabase read failed on clients", readError);
        throw new Error("Unable to read the existing record. Please try again.");
      }
      return (existing as ClientRecord) ?? null;
    }

    const { data } = assertSupabaseWrite(await supabase
      .from("clients")
      .update(patch)
      .eq("id", clientId)
      .select("*")
      .maybeSingle(), "update", "clients");
    updatedClient = (data as ClientRecord) ?? null;
  } else {
    updatedClient = await withTenantDb(authUserId, async (tx) => {
      const existingRes = await tx.query<ClientRecord>(
        "SELECT * FROM public.clients WHERE id = $1 LIMIT 1",
        [clientId]
      );
      const current = existingRes.rows[0];
      if (!current) return null;

      const res = await tx.query<ClientRecord>(
        `UPDATE public.clients
         SET full_name = $1,
             email = $2,
             phone = $3,
             status = $4,
             move_in_date = $5,
             budget_min = $6,
             budget_max = $7,
             preferred_locations = $8,
             bedroom_count = $9,
             bathroom_count = $10,
             notes = $11,
             is_archived = $12,
             leased_property_id = $13,
             lease_start_date = $14,
             lease_end_date = $15,
             renewal_reminder_sent = $16
         WHERE id = $17
         RETURNING *`,
        [
          updates.full_name?.trim() ?? current.full_name,
          updates.email !== undefined
            ? updates.email?.trim() || null
            : current.email,
          updates.phone !== undefined
            ? updates.phone?.trim() || null
            : current.phone,
          updates.status ?? current.status,
          updates.move_in_date !== undefined
            ? updates.move_in_date?.trim() || null
            : current.move_in_date,
          updates.budget_min !== undefined
            ? updates.budget_min
            : current.budget_min,
          updates.budget_max !== undefined
            ? updates.budget_max
            : current.budget_max,
          updates.preferred_locations ?? current.preferred_locations,
          updates.bedroom_count !== undefined
            ? updates.bedroom_count
            : current.bedroom_count,
          updates.bathroom_count !== undefined
            ? updates.bathroom_count
            : current.bathroom_count,
          updates.notes !== undefined ? updates.notes : current.notes,
          updates.is_archived !== undefined
            ? updates.is_archived
            : current.is_archived,
          cleanLeasedPropId !== undefined
            ? cleanLeasedPropId
            : current.leased_property_id ?? null,
          cleanLeaseStart !== undefined
            ? cleanLeaseStart
            : current.lease_start_date ?? null,
          cleanLeaseEnd !== undefined
            ? cleanLeaseEnd
            : current.lease_end_date ?? null,
          updates.renewal_reminder_sent !== undefined
            ? updates.renewal_reminder_sent
            : current.renewal_reminder_sent ?? false,
          clientId,
        ]
      );
      return res.rows[0] ?? null;
    });
  }

  if (updatedClient && cleanLeaseEnd) {
    await ensureLeaseRenewalTask(
      authUserId,
      updatedClient.agent_id,
      updatedClient.id,
      updatedClient.full_name,
      cleanLeaseEnd
    );
  }

  return updatedClient;
}

export async function deleteClientSafely(
  authUserId: string,
  clientId: string
): Promise<{ deleted: boolean; reason?: string }> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return { deleted: false, reason: "Supabase unavailable." };

    const { data: row } = await supabase
      .from("clients")
      .select("id, is_archived")
      .eq("id", clientId)
      .maybeSingle();

    if (!row) {
      return { deleted: false, reason: "Client not found." };
    }
    if (!row.is_archived) {
      return {
        deleted: false,
        reason:
          "Archive the client before permanently deleting to prevent accidental data loss.",
      };
    }
    assertSupabaseWrite(await supabase
      .from("clients")
      .delete()
      .eq("id", clientId), "delete", "clients");

    return { deleted: true };
  }

  return withTenantDb(authUserId, async (tx) => {
    const check = await tx.query<{ id: string; is_archived: boolean }>(
      "SELECT id, is_archived FROM public.clients WHERE id = $1 LIMIT 1",
      [clientId]
    );
    const row = check.rows[0];
    if (!row) {
      return { deleted: false, reason: "Client not found." };
    }
    if (!row.is_archived) {
      return {
        deleted: false,
        reason:
          "Archive the client before permanently deleting to prevent accidental data loss.",
      };
    }
    await tx.query("DELETE FROM public.clients WHERE id = $1", [clientId]);
    return { deleted: true };
  });
}

export async function upsertRenterPreferences(
  authUserId: string,
  agentId: string,
  clientId: string,
  criteria: ExtractedSearchCriteria
): Promise<RenterPreferencesRecord> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data } = assertSupabaseWrite(await supabase
      .from("renter_preferences")
      .upsert(
        {
          client_id: clientId,
          agent_id: agentId,
          preferred_cities: criteria.preferred_cities,
          preferred_neighborhoods: criteria.preferred_neighborhoods,
          commute_destination: criteria.commute_destination,
          maximum_commute_minutes: criteria.maximum_commute_minutes,
          budget_min: criteria.budget_min,
          budget_max: criteria.budget_max,
          budget_basis: criteria.budget_basis ?? "unknown",
          budget_soft: criteria.budget_soft ?? null,
          bedroom_count: criteria.bedroom_count,
          bathroom_count: criteria.bathroom_count,
          amenities: criteria.amenities,
          pet_requirements: criteria.pet_requirements,
          pets_required: criteria.pets_required ?? "unknown",
          parking_requirements: criteria.parking_requirements,
          parking_required: criteria.parking_required ?? null,
          lifestyle_preferences: criteria.lifestyle_preferences,
          move_in_date: criteria.move_in_date,
          move_in_month: criteria.move_in_month ?? null,
          move_in_year: criteria.move_in_year ?? null,
          move_in_flexible: criteria.move_in_flexible ?? false,
          additional_requirements: criteria.additional_requirements,
          field_provenance: criteria.field_provenance ?? {},
        },
        { onConflict: "client_id" }
      )
      .select("*")
      .single(), "upsert", "renter_preferences");

    if (!data) {
      throw new Error("Client not found or access denied.");
    }

    const locations = [
      ...criteria.preferred_neighborhoods,
      ...criteria.preferred_cities,
    ];
    const clientSync: Record<string, unknown> = {};
    if (criteria.budget_min !== null) clientSync.budget_min = criteria.budget_min;
    if (criteria.budget_max !== null) clientSync.budget_max = criteria.budget_max;
    if (criteria.bedroom_count !== null)
      clientSync.bedroom_count = criteria.bedroom_count;
    if (criteria.bathroom_count !== null)
      clientSync.bathroom_count = criteria.bathroom_count;
    if (criteria.move_in_date !== null)
      clientSync.move_in_date = criteria.move_in_date;
    if (locations.length > 0) clientSync.preferred_locations = locations;

    if (Object.keys(clientSync).length > 0) {
      assertSupabaseUpdateMatched(await supabase.from("clients").update(clientSync).eq("id", clientId).select("id"), "clients");
    }

    return normalizeRenterPreferencesRow(data as RenterPreferencesRecord)!;
  }

  return withTenantDb(authUserId, async (tx) => {
    const ownerCheck = await tx.query<{ id: string }>(
      "SELECT id FROM public.clients WHERE id = $1 LIMIT 1",
      [clientId]
    );
    if (ownerCheck.rows.length === 0) {
      throw new Error("Client not found or access denied.");
    }

    const res = await tx.query<RenterPreferencesRecord>(
      `INSERT INTO public.renter_preferences (
         client_id, agent_id, preferred_cities, preferred_neighborhoods,
         commute_destination, maximum_commute_minutes, budget_min, budget_max,
         budget_soft, bedroom_count, bathroom_count, amenities, pet_requirements,
         pets_required, parking_requirements, parking_required,
         lifestyle_preferences, move_in_date, move_in_month, move_in_year,
         move_in_flexible, additional_requirements, field_provenance, budget_basis
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::public.pets_required,
         $15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24
       )
       ON CONFLICT (client_id) DO UPDATE SET
         preferred_cities = EXCLUDED.preferred_cities,
         preferred_neighborhoods = EXCLUDED.preferred_neighborhoods,
         commute_destination = EXCLUDED.commute_destination,
         maximum_commute_minutes = EXCLUDED.maximum_commute_minutes,
         budget_min = EXCLUDED.budget_min,
         budget_max = EXCLUDED.budget_max,
         budget_basis = EXCLUDED.budget_basis,
         budget_soft = EXCLUDED.budget_soft,
         bedroom_count = EXCLUDED.bedroom_count,
         bathroom_count = EXCLUDED.bathroom_count,
         amenities = EXCLUDED.amenities,
         pet_requirements = EXCLUDED.pet_requirements,
         pets_required = EXCLUDED.pets_required,
         parking_requirements = EXCLUDED.parking_requirements,
         parking_required = EXCLUDED.parking_required,
         lifestyle_preferences = EXCLUDED.lifestyle_preferences,
         move_in_date = EXCLUDED.move_in_date,
         move_in_month = EXCLUDED.move_in_month,
         move_in_year = EXCLUDED.move_in_year,
         move_in_flexible = EXCLUDED.move_in_flexible,
         additional_requirements = EXCLUDED.additional_requirements,
         field_provenance = EXCLUDED.field_provenance
       RETURNING *`,
      [
        clientId,
        agentId,
        criteria.preferred_cities,
        criteria.preferred_neighborhoods,
        criteria.commute_destination,
        criteria.maximum_commute_minutes,
        criteria.budget_min,
        criteria.budget_max,
        criteria.budget_soft ?? null,
        criteria.bedroom_count,
        criteria.bathroom_count,
        criteria.amenities,
        criteria.pet_requirements,
        criteria.pets_required ?? "unknown",
        criteria.parking_requirements,
        criteria.parking_required ?? null,
        criteria.lifestyle_preferences,
        criteria.move_in_date,
        criteria.move_in_month ?? null,
        criteria.move_in_year ?? null,
        criteria.move_in_flexible ?? false,
        criteria.additional_requirements,
        JSON.stringify(criteria.field_provenance ?? {}),
        criteria.budget_basis ?? "unknown",
      ]
    );

    await tx.query(
      `UPDATE public.clients
       SET budget_min = COALESCE($1, budget_min),
           budget_max = COALESCE($2, budget_max),
           bedroom_count = COALESCE($3, bedroom_count),
           bathroom_count = COALESCE($4, bathroom_count),
           move_in_date = COALESCE($5, move_in_date),
           preferred_locations = CASE
             WHEN array_length($6::text[], 1) > 0 THEN $6::text[]
             ELSE preferred_locations
           END
       WHERE id = $7`,
      [
        criteria.budget_min,
        criteria.budget_max,
        criteria.bedroom_count,
        criteria.bathroom_count,
        criteria.move_in_date,
        [...criteria.preferred_neighborhoods, ...criteria.preferred_cities],
        clientId,
      ]
    );

    return normalizeRenterPreferencesRow(res.rows[0])!;
  });
}

/**
 * Throws unless `clientId` is empty or belongs to the signed-in agent.
 * The lookup runs under the agent's own RLS context, so another agent's
 * client is invisible and treated as not found.
 */
export async function assertClientOwnedByAgent(
  authUserId: string,
  clientId: string | null | undefined
): Promise<void> {
  const id = clientId?.trim();
  if (!id) return;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data } = await supabase
      .from("clients")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (!data) throw new Error("Client not found.");
    return;
  }

  const owned = await withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<{ id: string }>(
      "SELECT id FROM public.clients WHERE id = $1 LIMIT 1",
      [id]
    );
    return res.rows.length > 0;
  });
  if (!owned) throw new Error("Client not found.");
}

export async function addInteractionRecord(
  authUserId: string,
  agentId: string,
  input: {
    client_id: string;
    interaction_type: InteractionRecord["interaction_type"];
    content: string;
  }
): Promise<InteractionRecord> {
  await assertClientOwnedByAgent(authUserId, input.client_id);

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data } = assertSupabaseWrite(await supabase
      .from("interactions")
      .insert({
        agent_id: agentId,
        client_id: input.client_id,
        interaction_type: input.interaction_type,
        content: input.content.trim(),
      })
      .select("*")
      .single(), "insert", "interactions");
    if (!data) {
      throw new Error("Failed to save interaction.");
    }
    return data as InteractionRecord;
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<InteractionRecord>(
      `INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [agentId, input.client_id, input.interaction_type, input.content.trim()]
    );
    return res.rows[0];
  });
}

const leadListColumns = "id, agent_id, client_id, source, status, consent_status, created_at, shortlist_names";
const leadClientColumns = "full_name, email, phone, move_in_date, budget_min, budget_max, preferred_locations, bedroom_count, bathroom_count";
const leadPreferenceColumns = "preferred_cities, preferred_neighborhoods, budget_min, budget_max, budget_soft, budget_basis, bedroom_count, bathroom_count, move_in_date, move_in_month, move_in_year, move_in_flexible, commute_destination, maximum_commute_minutes, amenities, pet_requirements, pets_required, parking_requirements, parking_required, additional_requirements";

type LeadListTourRow = {
  status: string;
  created_at?: string | Date;
  properties?: { property_name?: string | null } | null;
};

type LeadListInteractionRow = {
  interaction_type: string;
  interaction_date: string | Date;
};

type LeadListReactionRow = {
  renter_reaction: RenterReaction | null;
  renter_reacted_at: string | Date | null;
  properties?: { property_name?: string | null } | null;
};

type LeadListMatchRow = {
  property_id?: string;
  verification_status: string;
  properties?: {
    property_name?: string | null;
    fee_schedule?: Record<string, unknown> | null;
    property_sources?: Array<{
      verification_status: string;
      last_checked_at: string | Date;
    }>;
  } | null;
};

type LeadListTaskRow = {
  id: string;
  status: string;
};

function toSortableMs(value: string | Date | null | undefined): number {
  if (!value) return 0;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function mapLeadListRow(row: Pick<LeadRecord, "id"|"agent_id"|"client_id"|"source"|"status"|"consent_status"|"created_at"> & {
  shortlist_names?: string[];
  client: (Pick<ClientRecord, "full_name"|"email"|"phone"> & Record<string, unknown>) | null;
  prefs: Record<string, unknown> | null | undefined;
  tours: LeadListTourRow[];
  interactions?: LeadListInteractionRow[];
  reactions?: LeadListReactionRow[];
  matches?: LeadListMatchRow[];
  tasks?: LeadListTaskRow[];
}): LeadListItem {
  const activeTour = row.tours
    .filter((t) => t.status === "REQUESTED" || t.status === "CONFIRMED")
    .sort((a, b) => toSortableMs(b.created_at) - toSortableMs(a.created_at))[0];
  const latestTour = [...row.tours].sort(
    (a, b) => toSortableMs(b.created_at) - toSortableMs(a.created_at)
  )[0];
  const latestInteraction = [...(row.interactions ?? [])].sort(
    (a, b) => toSortableMs(b.interaction_date) - toSortableMs(a.interaction_date)
  )[0];
  const reactions: LeadReactionSummary[] = (row.reactions ?? [])
    .filter(
      (r): r is LeadListReactionRow & { renter_reaction: RenterReaction } =>
        Boolean(r.renter_reaction && r.properties?.property_name)
    )
    .map((r) => ({
      property_name: r.properties!.property_name!,
      reaction: r.renter_reaction,
      reacted_at: r.renter_reacted_at
        ? r.renter_reacted_at instanceof Date
          ? r.renter_reacted_at.toISOString()
          : r.renter_reacted_at
        : null,
    }));
  const matches: LeadMatchVerificationInput[] = (row.matches ?? [])
    .filter((m) => Boolean(m.properties?.property_name))
    .map((m) => ({
      property_name: m.properties!.property_name!,
      verification_status: m.verification_status,
      sources: m.properties?.property_sources,
      fee_schedule: m.properties?.fee_schedule,
    }));

  const tasks = row.tasks ?? [];
  const openTaskCount = tasks.filter((t) => t.status !== "COMPLETED").length;

  const tourStatus: "REQUESTED" | "CONFIRMED" | null =
    activeTour?.status === "REQUESTED" || activeTour?.status === "CONFIRMED"
      ? activeTour.status
      : null;
  const tourPropertyName = activeTour?.properties?.property_name ?? null;

  const summaryInput = {
    clientName: row.client?.full_name ?? null,
    leadStatus: row.status,
    consentStatus: row.consent_status,
    createdAt: row.created_at,
    client: row.client ?? {},
    preferences: row.prefs ?? {},
    shortlistNames: row.shortlist_names ?? [],
    reactions,
    tourStatus,
    tourPropertyName,
    latestTourCreatedAt: latestTour?.created_at ?? null,
    lastInteractionType: latestInteraction?.interaction_type ?? null,
    lastInteractionAt: latestInteraction?.interaction_date ?? null,
    matches,
  };

  const built = buildLeadSummary(summaryInput);
  const suggestedNextAction = evaluateLeadNextAction(summaryInput);

  return {
    id: row.id,
    agent_id: row.agent_id,
    client_id: row.client_id,
    source: row.source,
    status: row.status,
    consent_status: row.consent_status,
    created_at: row.created_at,
    client_name: row.client?.full_name ?? null,
    client_email: row.client?.email ?? null,
    client_phone: row.client?.phone ?? null,
    summary: built.summary,
    structuredSummary: built.fields,
    suggestedNextAction,
    openTaskCount,
    lastActivityAt: built.lastActivityAt,
    lastActivityType: built.lastActivityType,
    verificationGaps: built.verificationGaps,
    tourStatus,
    tourPropertyName,
  };
}
type LeadListRow = Parameters<typeof mapLeadListRow>[0];

export async function listLeads(authUserId: string): Promise<LeadListItem[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("leads")
      .select(
        `${leadListColumns}, clients(${leadClientColumns}, renter_preferences(${leadPreferenceColumns}), tours(status, created_at, properties(property_name)), interactions(interaction_type, interaction_date), tasks(id, status), comparisons(created_at, comparison_properties(renter_reaction, renter_reacted_at, properties(property_name))), searches(created_at, matches(property_id, verification_status, properties(property_name, fee_schedule, property_sources(verification_status, last_checked_at)))))`
      )
      .order("created_at", { ascending: false });

    const items: LeadListItem[] = [];
    for (const row of data ?? []) {
      const r = row as unknown as LeadListRow & {
        clients: (NonNullable<LeadListRow["client"]> & {
          renter_preferences?: LeadListRow["prefs"] | LeadListRow["prefs"][];
          tours?: LeadListTourRow[];
          interactions?: LeadListInteractionRow[];
          tasks?: LeadListTaskRow[];
          comparisons?: Array<{
            created_at?: string;
            comparison_properties?: LeadListReactionRow[];
          }>;
          searches?: Array<{
            created_at?: string;
            matches?: LeadListMatchRow[];
          }>;
        }) | null;
      };
      const c = r.clients;
      const prefs = c?.renter_preferences;
      const latestSearch = [...(c?.searches ?? [])].sort(
        (a, b) => toSortableMs(b.created_at) - toSortableMs(a.created_at)
      )[0];
      const reactions = (c?.comparisons ?? []).flatMap(
        (comp) => comp.comparison_properties ?? []
      );
      const item = mapLeadListRow({
        ...r,
        client: c,
        prefs: Array.isArray(prefs) ? prefs[0] : prefs,
        tours: c?.tours ?? [],
        interactions: c?.interactions ?? [],
        reactions,
        matches: latestSearch?.matches ?? [],
        tasks: c?.tasks ?? [],
      });

      items.push(item);
    }
    return items;
  }

  return withTenantDb(authUserId, async (tx) => {
    const result = await tx.query<LeadListRow>(
      `SELECT ${leadListColumns.split(", ").map((col) => "l." + col).join(", ")},
        (SELECT to_jsonb(x) FROM (SELECT ${leadClientColumns}) x) AS client,
        (SELECT to_jsonb(x) FROM (SELECT ${leadPreferenceColumns} FROM public.renter_preferences WHERE client_id=c.id AND agent_id=l.agent_id LIMIT 1) x) AS prefs,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('status',t.status,'created_at',t.created_at,'properties',jsonb_build_object('property_name',p.property_name)))
          FROM public.tours t LEFT JOIN public.properties p ON p.id=t.property_id
          WHERE t.client_id=c.id AND t.agent_id=l.agent_id), '[]'::jsonb) AS tours,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('interaction_type',i.interaction_type,'interaction_date',i.interaction_date) ORDER BY i.interaction_date DESC)
          FROM (SELECT interaction_type, interaction_date FROM public.interactions WHERE client_id=c.id AND agent_id=l.agent_id ORDER BY interaction_date DESC LIMIT 1) i), '[]'::jsonb) AS interactions,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('renter_reaction',cp.renter_reaction,'renter_reacted_at',cp.renter_reacted_at,'properties',jsonb_build_object('property_name',p.property_name)))
          FROM public.comparisons comp
          JOIN public.comparison_properties cp ON cp.comparison_id=comp.id
          LEFT JOIN public.properties p ON p.id=cp.property_id
          WHERE comp.client_id=c.id AND comp.agent_id=l.agent_id AND cp.renter_reaction IS NOT NULL), '[]'::jsonb) AS reactions,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'property_id', m.property_id,
            'verification_status', m.verification_status,
            'properties', jsonb_build_object(
              'property_name', p.property_name,
              'fee_schedule', p.fee_schedule,
              'property_sources', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('verification_status', ps.verification_status, 'last_checked_at', ps.last_checked_at))
                FROM public.property_sources ps WHERE ps.property_id = p.id
              ), '[]'::jsonb)
            )
          ))
          FROM public.matches m
          LEFT JOIN public.properties p ON p.id=m.property_id
          WHERE m.search_id = (
            SELECT s.id FROM public.searches s
            WHERE s.client_id=c.id AND s.agent_id=l.agent_id
            ORDER BY s.created_at DESC LIMIT 1
          )), '[]'::jsonb) AS matches,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',tk.id,'status',tk.status))
          FROM public.tasks tk WHERE tk.client_id=c.id AND tk.agent_id=l.agent_id), '[]'::jsonb) AS tasks
       FROM public.leads l JOIN public.clients c ON c.id=l.client_id AND c.agent_id=l.agent_id ORDER BY l.created_at DESC`
    );

    const items: LeadListItem[] = [];
    for (const r of result.rows) {
      const item = mapLeadListRow({
        ...r,
        prefs: r.prefs ?? undefined,
      });

      items.push(item);
    }
    return items;
  });
}

// Raw conversation is retrieved only on the explicit detail path. Prefer the
// explicit leads.search_id link when present, falling back to the legacy
// same-transaction created_at match when search_id is null.
export async function getLeadIntakeDetails(authUserId: string, agentId: string, leadId: string) {
  type SearchText = { raw_conversation: string | null };
  type LinkedSearch = { agent_id: string; raw_conversation: string | null };
  type DetailLead = Pick<
    LeadRecord,
    "id" | "agent_id" | "client_id" | "search_id" | "created_at" | "source" | "consent_text"
  > & {
    search?: LinkedSearch | LinkedSearch[] | null;
  };
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Intake unavailable.");
    const { data: lead, error } = await supabase
      .from("leads")
      .select(
        "id,agent_id,client_id,search_id,created_at,source,consent_text,search:searches(agent_id,raw_conversation)"
      )
      .eq("id", leadId)
      .eq("agent_id", agentId)
      .maybeSingle<DetailLead>();
    if (error) throw new Error("Intake unavailable.");
    if (!lead) return null;
    if (lead.source !== "RENTER_CONCIERGE") {
      return { transcript: null, consentText: lead.consent_text };
    }
    if (lead.search_id) {
      const linked = Array.isArray(lead.search) ? lead.search[0] : lead.search;
      const transcript =
        linked && linked.agent_id === agentId
          ? (linked.raw_conversation ?? null)
          : null;
      return { transcript, consentText: lead.consent_text };
    }
    const { data: search, error: searchError } = await supabase
      .from("searches")
      .select("raw_conversation")
      .eq("agent_id", agentId)
      .eq("client_id", lead.client_id)
      .eq("created_at", lead.created_at)
      .like("search_name", "Concierge Intake%")
      .limit(1)
      .maybeSingle<SearchText>();
    if (searchError) throw new Error("Intake unavailable.");
    return { transcript: search?.raw_conversation ?? null, consentText: lead.consent_text };
  }
  return withTenantDb(authUserId, async (tx) => {
    const r = await tx.query<{ transcript: string | null; consentText: string | null }>(
      `SELECT l.consent_text AS "consentText",
          CASE
            WHEN l.source = 'RENTER_CONCIERGE' THEN
              CASE
                WHEN l.search_id IS NOT NULL THEN s_direct.raw_conversation
                ELSE (
                  SELECT s.raw_conversation
                  FROM public.searches s
                  WHERE s.agent_id = l.agent_id
                    AND s.client_id = l.client_id
                    AND s.created_at = l.created_at
                    AND s.search_name LIKE 'Concierge Intake%'
                  ORDER BY s.id
                  LIMIT 1
                )
              END
          END AS transcript
        FROM public.leads l
        LEFT JOIN public.searches s_direct
          ON s_direct.id = l.search_id
         AND s_direct.agent_id = l.agent_id
        WHERE l.id = $1 AND l.agent_id = $2`,
      [leadId, agentId]
    );
    return r.rows[0] ?? null;
  });
}

export async function updateLeadStatus(
  authUserId: string, leadId: string, status: LeadStatus
): Promise<Pick<LeadRecord,"id"|"status"> | null> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    if (status === undefined) {
      const { data: existing, error: readError } = await supabase
        .from("leads")
        .select("id,status")
        .eq("id", leadId)
        .maybeSingle();
      if (readError) {
        console.error("Supabase read failed on leads", readError);
        throw new Error("Unable to read the existing record. Please try again.");
      }
      return existing as Pick<LeadRecord,"id"|"status"> | null;
    }

    const { data } = assertSupabaseWrite(await supabase.from("leads").update({ status }).eq("id",leadId).select("id,status").maybeSingle(), "update", "leads");
    return data as Pick<LeadRecord,"id"|"status"> | null;
  }
  return withTenantDb(authUserId, async tx => {
    const res = await tx.query<Pick<LeadRecord,"id"|"status">>(
      "UPDATE public.leads SET status=$1 WHERE id=$2 RETURNING id,status", [status,leadId]
    );
    return res.rows[0] ?? null;
  });
}

export async function listTasks(authUserId: string): Promise<TaskRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("tasks")
      .select("*, clients(full_name)")
      .order("due_date", { ascending: true })
      .order("created_at", { ascending: false });

    const mapped = (data ?? []).map((r: Record<string, unknown>) => {
      const c = r.clients as { full_name?: string } | null;
      return {
        ...(r as unknown as TaskRecord),
        client_name: c?.full_name ?? null,
      };
    });
    return mapped.sort((a, b) => {
      const aDone = a.status === "COMPLETED" ? 1 : 0;
      const bDone = b.status === "COMPLETED" ? 1 : 0;
      return aDone - bDone;
    });
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<TaskRecord>(
      `SELECT t.*, c.full_name AS client_name
       FROM public.tasks t
       LEFT JOIN public.clients c ON c.id = t.client_id
       ORDER BY
         CASE WHEN t.status = 'COMPLETED' THEN 1 ELSE 0 END ASC,
         t.due_date ASC NULLS LAST,
         t.created_at DESC`
    );
    return res.rows;
  });
}

export async function createTaskRecord(
  authUserId: string,
  agentId: string,
  input: {
    client_id?: string | null;
    title: string;
    description?: string | null;
    due_date?: string | null;
    status?: TaskStatus;
  }
): Promise<TaskRecord> {
  let dueDate: string | null = null;
  if (input.due_date && input.due_date.trim()) {
    const parsedDue = new Date(input.due_date.trim());
    if (Number.isNaN(parsedDue.getTime())) {
      throw new Error("Invalid due date.");
    }
    dueDate = parsedDue.toISOString();
  }

  await assertClientOwnedByAgent(authUserId, input.client_id);

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data } = assertSupabaseWrite(await supabase
      .from("tasks")
      .insert({
        agent_id: agentId,
        client_id: input.client_id || null,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        due_date: dueDate,
        status: input.status || "PENDING",
      })
      .select("*")
      .single(), "insert", "tasks");
    if (!data) {
      throw new Error("Failed to create task.");
    }
    return data as TaskRecord;
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<TaskRecord>(
      `INSERT INTO public.tasks (agent_id, client_id, title, description, due_date, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        agentId,
        input.client_id || null,
        input.title.trim(),
        input.description?.trim() || null,
        dueDate,
        input.status || "PENDING",
      ]
    );
    return res.rows[0];
  });
}

export async function updateTaskStatus(
  authUserId: string,
  taskId: string,
  status: TaskStatus
): Promise<TaskRecord | null> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    if (status === undefined) {
      const { data: existing, error: readError } = await supabase
        .from("tasks")
        .select("*")
        .eq("id", taskId)
        .maybeSingle();
      if (readError) {
        console.error("Supabase read failed on tasks", readError);
        throw new Error("Unable to read the existing record. Please try again.");
      }
      return (existing as TaskRecord) ?? null;
    }

    const { data } = assertSupabaseWrite(await supabase
      .from("tasks")
      .update({ status })
      .eq("id", taskId)
      .select("*")
      .maybeSingle(), "update", "tasks");
    return (data as TaskRecord) ?? null;
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<TaskRecord>(
      `UPDATE public.tasks SET status = $1 WHERE id = $2 RETURNING *`,
      [status, taskId]
    );
    return res.rows[0] ?? null;
  });
}

export async function listTours(authUserId: string): Promise<TourRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("tours")
      .select("*, clients(full_name), properties(property_name)")
      .order("scheduled_at", { ascending: true });

    return (data ?? []).map((r: Record<string, unknown>) => {
      const c = r.clients as { full_name?: string } | null;
      const p = r.properties as { property_name?: string } | null;
      return {
        ...(r as unknown as TourRecord),
        client_name: c?.full_name ?? null,
        property_name: p?.property_name ?? null,
      };
    });
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<TourRecord>(
      `SELECT tr.*, c.full_name AS client_name, p.property_name
       FROM public.tours tr
       LEFT JOIN public.clients c ON c.id = tr.client_id
       LEFT JOIN public.properties p ON p.id = tr.property_id
       ORDER BY tr.scheduled_at ASC`
    );
    return res.rows;
  });
}

export async function createTourRecord(
  authUserId: string,
  agentId: string,
  input: {
    client_id: string;
    property_id: string;
    scheduled_at: string;
    status?: TourStatus;
    notes?: string | null;
    guest_card_registered?: boolean;
    guest_card_confirmation_note?: string | null;
    leasing_contact_name?: string | null;
    leasing_contact_phone?: string | null;
  }
): Promise<TourRecord> {
  const scheduledIso = new Date(input.scheduled_at).toISOString();
  const eventText = "Tour " + (input.status || "CONFIRMED").toLowerCase() + " · " +
    tourLabel({status: input.status || "CONFIRMED",scheduled_at:scheduledIso});
  const passportToken = crypto.randomBytes(24).toString("base64url");

  await assertClientOwnedByAgent(authUserId, input.client_id);

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data: property, error: propertyError } = await supabase.from("properties").select("catalog_research_only").eq("id", input.property_id).maybeSingle();
    if (propertyError || !property || property.catalog_research_only) throw new Error("Verify this community before scheduling a tour.");
    const { data: tour } = assertSupabaseWrite(await supabase
      .from("tours")
      .insert({
        agent_id: agentId,
        client_id: input.client_id,
        property_id: input.property_id,
        scheduled_at: scheduledIso,
        status: input.status || "CONFIRMED",
        notes: input.notes?.trim() || null,
        passport_token: passportToken,
        guest_card_registered: Boolean(input.guest_card_registered),
        guest_card_confirmation_note:
          input.guest_card_confirmation_note?.trim() || null,
        leasing_contact_name: input.leasing_contact_name?.trim() || null,
        leasing_contact_phone: input.leasing_contact_phone?.trim() || null,
      })
      .select("*")
      .single(), "insert", "tours");
    if (!tour) {
      throw new Error("Failed to schedule tour.");
    }

    assertSupabaseWrite(await supabase.from("interactions").insert({
      agent_id: agentId,
      client_id: input.client_id,
      interaction_type: "TOUR_UPDATE",
      content: eventText,
    }), "insert", "interactions");

    return tour as TourRecord;
  }

  return withTenantDb(authUserId, async (tx) => {
    const property = (await tx.query<{ catalog_research_only: boolean }>("SELECT catalog_research_only FROM public.properties WHERE id=$1", [input.property_id])).rows[0];
    if (!property || property.catalog_research_only) throw new Error("Verify this community before scheduling a tour.");
    const res = await tx.query<TourRecord>(
      `INSERT INTO public.tours (
         agent_id, client_id, property_id, scheduled_at, status, notes,
         passport_token, guest_card_registered, guest_card_confirmation_note,
         leasing_contact_name, leasing_contact_phone
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        agentId,
        input.client_id,
        input.property_id,
        scheduledIso,
        input.status || "CONFIRMED",
        input.notes?.trim() || null,
        passportToken,
        Boolean(input.guest_card_registered),
        input.guest_card_confirmation_note?.trim() || null,
        input.leasing_contact_name?.trim() || null,
        input.leasing_contact_phone?.trim() || null,
      ]
    );

    await tx.query(
      `INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
       VALUES ($1, $2, 'TOUR_UPDATE', $3)`,
      [
        agentId,
        input.client_id,
        eventText,
      ]
    );

    return res.rows[0];
  });
}

export async function updateTourRecord(
  authUserId: string,
  tourId: string,
  updates: Partial<{
    status: TourStatus;
    scheduled_at: string;
    guest_card_registered: boolean;
    guest_card_confirmation_note: string | null;
    leasing_contact_name: string | null;
    leasing_contact_phone: string | null;
    notes: string | null;
  }>
): Promise<TourRecord | null> {
  if (updates.status==="CONFIRMED" && !updates.scheduled_at) throw Error("Choose a time to confirm this tour.");
  if (updates.scheduled_at && updates.status!=="CONFIRMED") throw Error("Confirm the new appointment time.");
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const patch: Record<string, unknown> = {};
    if (updates.scheduled_at) patch.scheduled_at = new Date(updates.scheduled_at).toISOString();
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.guest_card_registered !== undefined)
      patch.guest_card_registered = updates.guest_card_registered;
    if (updates.guest_card_confirmation_note !== undefined)
      patch.guest_card_confirmation_note =
        updates.guest_card_confirmation_note?.trim() || null;
    if (updates.leasing_contact_name !== undefined)
      patch.leasing_contact_name = updates.leasing_contact_name?.trim() || null;
    if (updates.leasing_contact_phone !== undefined)
      patch.leasing_contact_phone = updates.leasing_contact_phone?.trim() || null;
    if (updates.notes !== undefined) patch.notes = updates.notes?.trim() || null;

    if (Object.keys(patch).length === 0) {
      const { data: existing, error: readError } = await supabase
        .from("tours")
        .select("*")
        .eq("id", tourId)
        .maybeSingle();
      if (readError) {
        console.error("Supabase read failed on tours", readError);
        throw new Error("Unable to read the existing record. Please try again.");
      }
      return (existing as TourRecord) ?? null;
    }

    const { data } = assertSupabaseWrite(await supabase
      .from("tours")
      .update(patch)
      .eq("id", tourId)
      .select("*")
      .maybeSingle(), "update", "tours");

    return (data as TourRecord) ?? null;
  }

  return withTenantDb(authUserId, async (tx) => {
    const curRes = await tx.query<TourRecord>(
      "SELECT * FROM public.tours WHERE id = $1 FOR UPDATE",
      [tourId]
    );
    const cur = curRes.rows[0];
    if (!cur) return null;

    const res = await tx.query<TourRecord>(
      `UPDATE public.tours
       SET status = $1,
           guest_card_registered = $2,
           guest_card_confirmation_note = $3,
           leasing_contact_name = $4,
           leasing_contact_phone = $5,
           notes = $6, scheduled_at = $8
       WHERE id = $7
       RETURNING *`,
      [
        updates.status ?? cur.status,
        updates.guest_card_registered !== undefined
          ? updates.guest_card_registered
          : Boolean(cur.guest_card_registered),
        updates.guest_card_confirmation_note !== undefined
          ? updates.guest_card_confirmation_note?.trim() || null
          : cur.guest_card_confirmation_note ?? null,
        updates.leasing_contact_name !== undefined
          ? updates.leasing_contact_name?.trim() || null
          : cur.leasing_contact_name ?? null,
        updates.leasing_contact_phone !== undefined
          ? updates.leasing_contact_phone?.trim() || null
          : cur.leasing_contact_phone ?? null,
        updates.notes !== undefined ? updates.notes?.trim() || null : cur.notes,
        tourId, updates.scheduled_at ?? cur.scheduled_at,
      ]
    );
    return res.rows[0] ?? null;
  });
}

export async function updateTourStatus(
  authUserId: string,
  tourId: string,
  status: TourStatus
): Promise<TourRecord | null> {
  return updateTourRecord(authUserId, tourId, { status });
}

export async function getPublicTourPassportByToken(
  passportToken: string
): Promise<PublicTourPassport | null> {
  if (!passportToken || passportToken.length < 16) {
    return null;
  }

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const { data, error } = await supabase.rpc(
      "get_public_tour_passport_by_token",
      { p_passport_token: passportToken }
    );
    if (error || !data) return null;
    return data as PublicTourPassport;
  }

  return withAnonDb(async (tx) => {
    const res = await tx.query<{ payload: PublicTourPassport | null }>(
      "SELECT public.get_public_tour_passport_by_token($1) AS payload",
      [passportToken]
    );
    return res.rows[0]?.payload ?? null;
  });
}

export async function submitPublicTourPassportUpdate(
  passportToken: string,
  input: {
    guest_card_confirmed?: boolean;
    post_tour_rating?: number | null;
    post_tour_feedback?: string | null;
  }
): Promise<PublicTourPassport> {
  if (!passportToken || passportToken.length < 16) {
    throw new Error("Invalid tour passport token.");
  }

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data, error } = await supabase.rpc(
      "submit_public_tour_passport_update",
      {
        p_passport_token: passportToken,
        p_guest_card_confirmed: input.guest_card_confirmed ?? null,
        p_rating: input.post_tour_rating ?? null,
        p_feedback: input.post_tour_feedback?.trim() || null,
      }
    );
    if (error || !data) {
      throw new Error(error?.message || "Unable to update Tour Passport.");
    }
    return data as PublicTourPassport;
  }

  return withAnonDb(async (tx) => {
    const res = await tx.query<{ payload: PublicTourPassport }>(
      `SELECT public.submit_public_tour_passport_update($1, $2, $3, $4) AS payload`,
      [
        passportToken,
        input.guest_card_confirmed ?? null,
        input.post_tour_rating ?? null,
        input.post_tour_feedback?.trim() || null,
      ]
    );
    return res.rows[0].payload;
  });
}
