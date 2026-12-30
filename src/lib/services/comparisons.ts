import crypto from "node:crypto";
import { withAnonDb, withTenantDb } from "@/lib/db";
import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import type {
  ComparisonPropertyItem,
  ComparisonPropertySnapshot,
  ComparisonReportRecord,
  ComparisonStatus,
  PropertyWithIntelligence,
  PublicAgentProfile,
  RenterReaction,
} from "@/types/domain";
import { generateComparisonReport } from "./ai-locator";
import { assertClientOwnedByAgent, getClientProfileBundle } from "./crm";
import {
  hydratePropertiesFromExecutor,
  hydratePropertiesFromSupabase,
} from "./properties";

export function generateSecureShareToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

function normalizeIsoTimestamp(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * Captures ONLY public property attributes for drift detection. Never includes
 * private agent IDs, client IDs, or locator_notes.
 */
export function buildComparisonPropertySnapshot(
  property: PropertyWithIntelligence
): ComparisonPropertySnapshot {
  const authDate = getAuthoritativeVerificationDate(property.sources);
  return {
    min_rent: property.min_rent ?? null,
    max_rent: property.max_rent ?? null,
    effective_verification_status: property.effective_verification_status,
    verification_date: normalizeIsoTimestamp(authDate),
    active_special: property.active_special ?? null,
    verified_fee_notes: property.verified_fee_notes ?? null,
    fee_schedule: property.fee_schedule ?? null,
    pet_policy: property.pet_policy ?? null,
    parking_information: property.parking_information ?? null,
    amenities: [...(property.amenities ?? [])].map((a) => a.trim()).filter(Boolean),
    property_status: property.property_status,
    floor_plans: [...(property.floor_plans ?? [])]
      .map((fp) => ({
        id: fp.id,
        floor_plan_name: fp.floor_plan_name,
        bedrooms: Number(fp.bedrooms),
        bathrooms: Number(fp.bathrooms),
        square_feet: fp.square_feet ?? null,
        pricing_min: fp.pricing_min ?? null,
        pricing_max: fp.pricing_max ?? null,
        availability_status: fp.availability_status,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

function normalizeSnapshotForCompare(
  snapshot: ComparisonPropertySnapshot
): ComparisonPropertySnapshot {
  return {
    min_rent: snapshot.min_rent ?? null,
    max_rent: snapshot.max_rent ?? null,
    effective_verification_status: snapshot.effective_verification_status,
    verification_date: normalizeIsoTimestamp(snapshot.verification_date),
    active_special: snapshot.active_special ?? null,
    verified_fee_notes: snapshot.verified_fee_notes ?? null,
    fee_schedule: snapshot.fee_schedule ?? null,
    pet_policy: snapshot.pet_policy ?? null,
    parking_information: snapshot.parking_information ?? null,
    amenities: [...(snapshot.amenities ?? [])].map((a) => a.trim()).filter(Boolean),
    property_status: snapshot.property_status,
    floor_plans: [...(snapshot.floor_plans ?? [])]
      .map((fp) => ({
        id: fp.id,
        floor_plan_name: fp.floor_plan_name,
        bedrooms: Number(fp.bedrooms),
        bathrooms: Number(fp.bathrooms),
        square_feet: fp.square_feet ?? null,
        pricing_min: fp.pricing_min ?? null,
        pricing_max: fp.pricing_max ?? null,
        availability_status: fp.availability_status,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function diffComparisonPropertySnapshot(
  sharedSnapshot: ComparisonPropertySnapshot | null | undefined,
  currentProperty: PropertyWithIntelligence,
  comparisonCreatedAt?: string | Date | null
): { updated_since_shared: boolean; updated_fields: string[] } {
  if (!sharedSnapshot || typeof sharedSnapshot !== "object") {
    // Legacy fallback for pre-T5 comparison rows saved without shared_snapshot.
    const createdIso = normalizeIsoTimestamp(comparisonCreatedAt);
    const createdMs = createdIso ? Date.parse(createdIso) : NaN;
    if (!Number.isFinite(createdMs)) {
      return { updated_since_shared: false, updated_fields: [] };
    }
    const candidateTimestamps = [
      currentProperty.updated_at,
      ...currentProperty.floor_plans.map((fp) => fp.updated_at),
      ...currentProperty.pricing_records.map((pr) => pr.created_at),
      ...currentProperty.sources.map((s) => s.last_checked_at),
    ]
      .map((v) => {
        const iso = normalizeIsoTimestamp(v);
        return iso ? Date.parse(iso) : NaN;
      })
      .filter(Number.isFinite);
    const latestMs = candidateTimestamps.length > 0 ? Math.max(...candidateTimestamps) : NaN;
    if (Number.isFinite(latestMs) && latestMs > createdMs + 5_000) {
      return { updated_since_shared: true, updated_fields: ["property record"] };
    }
    return { updated_since_shared: false, updated_fields: [] };
  }

  const shared = normalizeSnapshotForCompare(sharedSnapshot);
  const current = buildComparisonPropertySnapshot(currentProperty);
  const changed: string[] = [];

  const sharedPlanPrices = shared.floor_plans.map((fp) => ({
    id: fp.id,
    pricing_min: fp.pricing_min,
    pricing_max: fp.pricing_max,
  }));
  const currentPlanPrices = current.floor_plans.map((fp) => ({
    id: fp.id,
    pricing_min: fp.pricing_min,
    pricing_max: fp.pricing_max,
  }));
  if (
    shared.min_rent !== current.min_rent ||
    shared.max_rent !== current.max_rent ||
    canonicalJson(sharedPlanPrices) !== canonicalJson(currentPlanPrices)
  ) {
    changed.push("pricing");
  }

  const sharedPlanStructure = shared.floor_plans.map((fp) => ({
    id: fp.id,
    floor_plan_name: fp.floor_plan_name,
    bedrooms: fp.bedrooms,
    bathrooms: fp.bathrooms,
    square_feet: fp.square_feet,
    availability_status: fp.availability_status,
  }));
  const currentPlanStructure = current.floor_plans.map((fp) => ({
    id: fp.id,
    floor_plan_name: fp.floor_plan_name,
    bedrooms: fp.bedrooms,
    bathrooms: fp.bathrooms,
    square_feet: fp.square_feet,
    availability_status: fp.availability_status,
  }));
  if (canonicalJson(sharedPlanStructure) !== canonicalJson(currentPlanStructure)) {
    changed.push("floor plans / availability");
  }

  if (
    shared.effective_verification_status !== current.effective_verification_status ||
    shared.verification_date !== current.verification_date
  ) {
    changed.push("verification status");
  }

  if (
    canonicalJson(shared.fee_schedule) !== canonicalJson(current.fee_schedule) ||
    shared.verified_fee_notes !== current.verified_fee_notes
  ) {
    changed.push("fees");
  }

  if (shared.active_special !== current.active_special) {
    changed.push("leasing special");
  }

  if (
    canonicalJson(shared.amenities) !== canonicalJson(current.amenities) ||
    shared.pet_policy !== current.pet_policy ||
    shared.parking_information !== current.parking_information ||
    shared.property_status !== current.property_status
  ) {
    changed.push("amenities / policies");
  }

  return {
    updated_since_shared: changed.length > 0,
    updated_fields: changed,
  };
}

export async function createComparisonReportRecord(
  authUserId: string,
  agentId: string,
  input: {
    client_id?: string | null;
    title: string;
    summary_note?: string | null;
    status?: ComparisonStatus;
    properties: Array<{
      property_id: string;
      agent_notes?: string | null;
    }>;
  }
): Promise<ComparisonReportRecord> {
  if (input.client_id) {
    await assertClientOwnedByAgent(authUserId, input.client_id);
  }
  const clientBundle = input.client_id
    ? await getClientProfileBundle(authUserId, input.client_id)
    : null;

  const propIds = input.properties.map((p) => p.property_id);
  const selectedProperties = isSupabaseServerConfigured()
    ? await (async () => {
        const sb = await createSupabaseServerClient();
        return sb
          ? hydratePropertiesFromSupabase(sb, { propertyIds: propIds })
          : [];
      })()
    : await withTenantDb(authUserId, (tx) =>
        hydratePropertiesFromExecutor(tx, { propertyIds: propIds })
      );

  if (selectedProperties.length === 0) {
    throw new Error("None of the selected properties could be found.");
  }

  const orderedProps = input.properties
    .map((item) => selectedProperties.find((p) => p.id === item.property_id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const aiSynthesis = await generateComparisonReport(
    clientBundle?.preferences ?? null,
    orderedProps
  );

  const shareToken = generateSecureShareToken();

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data: compRow, error } = await supabase
      .from("comparisons")
      .insert({
        agent_id: agentId,
        client_id: input.client_id || null,
        title: input.title.trim(),
        summary_note: input.summary_note?.trim() || aiSynthesis.summary_note,
        share_token: shareToken,
        status: input.status || "SHARED",
      })
      .select("id")
      .single();

    if (error || !compRow) {
      throw new Error(error?.message || "Failed to create comparison report.");
    }

    const itemRows = input.properties.map((item, idx) => {
      const synth = aiSynthesis.items.find(
        (s) => s.property_id === item.property_id
      );
      const prop = orderedProps.find((p) => p.id === item.property_id);
      return {
        comparison_id: compRow.id,
        property_id: item.property_id,
        display_order: idx,
        agent_notes: item.agent_notes?.trim() || null,
        pros: synth?.pros ?? [],
        cons: synth?.cons ?? [],
        estimated_monthly_note: synth?.estimated_monthly_note ?? null,
        verified_move_in_fees_note: synth?.verified_move_in_fees_note ?? null,
        shared_snapshot: prop ? buildComparisonPropertySnapshot(prop) : null,
      };
    });

    await supabase.from("comparison_properties").insert(itemRows);

    if (input.client_id) {
      await supabase
        .from("clients")
        .update({ status: "Shortlist Sent" })
        .eq("id", input.client_id)
        .in("status", ["New Lead", "Contacted", "Searching"]);

      await supabase.from("interactions").insert({
        agent_id: agentId,
        client_id: input.client_id,
        interaction_type: "COMPARISON_SHARED",
        content: `Created shareable comparison report "${input.title.trim()}" (/comparisons/${shareToken}).`,
      });
    }

    const list = await listAgentComparisons(authUserId);
    const found = list.find((c) => c.id === compRow.id);
    if (!found) {
      throw new Error("Failed to reload created comparison report.");
    }
    return found;
  }

  const comparisonId = await withTenantDb(authUserId, async (tx) => {
    const cRes = await tx.query<{ id: string }>(
      `INSERT INTO public.comparisons (
         agent_id, client_id, title, summary_note, share_token, status
       ) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        agentId,
        input.client_id || null,
        input.title.trim(),
        input.summary_note?.trim() || aiSynthesis.summary_note,
        shareToken,
        input.status || "SHARED",
      ]
    );
    const compId = cRes.rows[0].id;

    for (let idx = 0; idx < input.properties.length; idx++) {
      const item = input.properties[idx];
      const synth = aiSynthesis.items.find(
        (s) => s.property_id === item.property_id
      );
      const prop = orderedProps.find((p) => p.id === item.property_id);
      const snapshot = prop ? buildComparisonPropertySnapshot(prop) : null;
      await tx.query(
        `INSERT INTO public.comparison_properties (
           comparison_id, property_id, display_order, agent_notes,
           pros, cons, estimated_monthly_note, verified_move_in_fees_note,
           shared_snapshot
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          compId,
          item.property_id,
          idx,
          item.agent_notes?.trim() || null,
          synth?.pros ?? [],
          synth?.cons ?? [],
          synth?.estimated_monthly_note ?? null,
          synth?.verified_move_in_fees_note ?? null,
          snapshot ? JSON.stringify(snapshot) : null,
        ]
      );
    }

    if (input.client_id) {
      await tx.query(
        `UPDATE public.clients
         SET status = CASE
           WHEN status IN ('New Lead', 'Contacted', 'Searching') THEN 'Shortlist Sent'
           ELSE status
         END
         WHERE id = $1`,
        [input.client_id]
      );

      await tx.query(
        `INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
         VALUES ($1, $2, 'COMPARISON_SHARED', $3)`,
        [
          agentId,
          input.client_id,
          `Created shareable comparison report "${input.title.trim()}" (/comparisons/${shareToken}).`,
        ]
      );
    }

    return compId;
  });

  const list = await listAgentComparisons(authUserId);
  const found = list.find((c) => c.id === comparisonId);
  if (!found) {
    throw new Error("Failed to reload created comparison report.");
  }
  return found;
}

export async function listAgentComparisons(
  authUserId: string
): Promise<ComparisonReportRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];

    const { data: compRows } = await supabase
      .from("comparisons")
      .select("*, clients(full_name)")
      .order("created_at", { ascending: false });

    if (!compRows || compRows.length === 0) return [];

    const compIds = compRows.map((c: { id: string }) => c.id);
    const { data: itemRows } = await supabase
      .from("comparison_properties")
      .select("*")
      .in("comparison_id", compIds)
      .order("display_order", { ascending: true });

    const itemsList = (itemRows ?? []) as Array<{
      id: string;
      comparison_id: string;
      property_id: string;
      display_order: number;
      agent_notes: string | null;
      pros: string[];
      cons: string[];
      estimated_monthly_note: string | null;
      verified_move_in_fees_note: string | null;
      shared_snapshot?: ComparisonPropertySnapshot | null;
      renter_reaction: RenterReaction | null;
      renter_comment: string | null;
      renter_reacted_at: string | null;
    }>;

    const uniquePropIds = Array.from(
      new Set(itemsList.map((i) => i.property_id))
    );
    const hydratedProps =
      uniquePropIds.length > 0
        ? await hydratePropertiesFromSupabase(supabase, {
            propertyIds: uniquePropIds,
          })
        : [];
    const propMap = new Map(hydratedProps.map((p) => [p.id, p]));

    return compRows.map((rawComp: Record<string, unknown>) => {
      const c = rawComp.clients as { full_name?: string } | null;
      const compId = String(rawComp.id);
      const createdAt = String(rawComp.created_at);
      const items: ComparisonPropertyItem[] = itemsList
        .filter((i) => i.comparison_id === compId)
        .map((i) => {
          const property = propMap.get(i.property_id);
          if (!property) return null;
          const drift = diffComparisonPropertySnapshot(
            i.shared_snapshot,
            property,
            createdAt
          );
          return {
            ...i,
            ...drift,
            property,
          };
        })
        .filter((i): i is NonNullable<typeof i> => Boolean(i));

      return {
        id: compId,
        agent_id: String(rawComp.agent_id),
        client_id: (rawComp.client_id as string | null) ?? null,
        client_name: c?.full_name ?? null,
        title: String(rawComp.title),
        summary_note: (rawComp.summary_note as string | null) ?? null,
        share_token: String(rawComp.share_token),
        status: rawComp.status as ComparisonStatus,
        created_at: createdAt,
        has_updates_since_shared: items.some((i) => i.updated_since_shared),
        items,
      };
    });
  }

  return withTenantDb(authUserId, async (tx) => {
    const compRes = await tx.query<{
      id: string;
      agent_id: string;
      client_id: string | null;
      client_name: string | null;
      title: string;
      summary_note: string | null;
      share_token: string;
      status: ComparisonStatus;
      created_at: string;
    }>(`
      SELECT c.*, cl.full_name AS client_name
      FROM public.comparisons c
      LEFT JOIN public.clients cl ON cl.id = c.client_id
      ORDER BY c.created_at DESC
    `);

    if (compRes.rows.length === 0) return [];

    const compIds = compRes.rows.map((c) => c.id);
    const itemsRes = await tx.query<{
      id: string;
      comparison_id: string;
      property_id: string;
      display_order: number;
      agent_notes: string | null;
      pros: string[];
      cons: string[];
      estimated_monthly_note: string | null;
      verified_move_in_fees_note: string | null;
      shared_snapshot: ComparisonPropertySnapshot | null;
      renter_reaction: RenterReaction | null;
      renter_comment: string | null;
      renter_reacted_at: string | null;
    }>(
      `SELECT * FROM public.comparison_properties
       WHERE comparison_id = ANY($1::uuid[])
       ORDER BY display_order ASC`,
      [compIds]
    );

    const uniquePropIds = Array.from(
      new Set(itemsRes.rows.map((i) => i.property_id))
    );
    const hydratedProps =
      uniquePropIds.length > 0
        ? await hydratePropertiesFromExecutor(tx, { propertyIds: uniquePropIds })
        : [];
    const propMap = new Map(hydratedProps.map((p) => [p.id, p]));

    return compRes.rows.map((comp) => {
      const items: ComparisonPropertyItem[] = itemsRes.rows
        .filter((i) => i.comparison_id === comp.id)
        .map((i) => {
          const property = propMap.get(i.property_id);
          if (!property) return null;
          const drift = diffComparisonPropertySnapshot(
            i.shared_snapshot,
            property,
            comp.created_at
          );
          return {
            ...i,
            ...drift,
            property,
          };
        })
        .filter((i): i is NonNullable<typeof i> => Boolean(i));

      return {
        ...comp,
        has_updates_since_shared: items.some((i) => i.updated_since_shared),
        items,
      };
    });
  });
}

// Both cloud and local link reads hydrate live rows after the snapshot RPC.
function publicComparisonProperty(property: PropertyWithIntelligence, blocked: boolean) {
  if (blocked === false) return property;
  // Explicit fields also exclude unexpected media columns from SELECT *.
  const {
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, pet_policy, parking_information,
    amenities, property_status, catalog_research_only, is_demo_seed, created_at,
    updated_at, effective_verification_status,
    last_verified_at, days_since_verified, min_rent, max_rent,
    verified_fee_notes, verification_source, verified_at, fee_schedule,
  } = property;
  return {
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, pet_policy, parking_information,
    amenities, property_status, catalog_research_only, is_demo_seed, created_at,
    updated_at, effective_verification_status,
    last_verified_at, days_since_verified, min_rent, max_rent,
    verified_fee_notes, verification_source, verified_at, fee_schedule,
    // Source labels, notes and specials are free text without provenance.
    sources: property.sources.map(({ id, property_id, source_type, source_url,
      last_checked_at, verification_status, feed_confidence }) => ({
      id, property_id, source_type, source_url, last_checked_at, verification_status,
      feed_confidence, source_name: source_type.replaceAll("_", " "), verification_notes: null,
    })),
    active_special: null,
    pricing_records: property.pricing_records.map(record => ({ ...record, special_offer: null })),
    description: null,
    floor_plans: property.floor_plans.map((plan) => ({
      id: plan.id, property_id: plan.property_id,
      floor_plan_name: `${plan.bedrooms} bed / ${plan.bathrooms} bath`,
      bedrooms: plan.bedrooms, bathrooms: plan.bathrooms, square_feet: plan.square_feet,
      pricing_min: plan.pricing_min, pricing_max: plan.pricing_max,
      availability_status: plan.availability_status,
      created_at: plan.created_at, updated_at: plan.updated_at,
      feed_observed_at: plan.feed_observed_at, feed_confidence: plan.feed_confidence,
    })),
  } satisfies PropertyWithIntelligence;
}

export async function getPublicComparisonByShareToken(
  shareToken: string
): Promise<ComparisonReportRecord | null> {
  if (!shareToken || shareToken.length < 16) {
    return null;
  }

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;

    const { data: rpcPayload, error } = await supabase.rpc(
      "get_public_comparison_by_token",
      { p_share_token: shareToken }
    );
    if (error || !rpcPayload) return null;

    const payload = rpcPayload as {
      id: string;
      agent_id: string;
      client_id: string | null;
      title: string;
      summary_note: string | null;
      share_token: string;
      status: ComparisonStatus;
      created_at: string;
      agent: PublicAgentProfile;
      raw_items: Array<{
        id: string;
        comparison_id: string;
        property_id: string;
        display_order: number;
        agent_notes: string | null;
        pros: string[];
        cons: string[];
        estimated_monthly_note: string | null;
        verified_move_in_fees_note: string | null;
        expression_blocked: boolean;
        shared_snapshot?: ComparisonPropertySnapshot | null;
        renter_reaction: RenterReaction | null;
        renter_comment: string | null;
        renter_reacted_at: string | null;
      }>;
    };

    const propIds = (payload.raw_items ?? []).map((i) => i.property_id);
    const hydrated =
      propIds.length > 0
        ? await hydratePropertiesFromSupabase(supabase, {
            propertyIds: propIds,
          })
        : [];
    const propMap = new Map(hydrated.map((p) => [p.id, p]));

    const items: ComparisonPropertyItem[] = (payload.raw_items ?? [])
      .map((i) => {
        const live = propMap.get(i.property_id);
        if (!live) return null;
        const property = publicComparisonProperty(live, i.expression_blocked);
        const drift = diffComparisonPropertySnapshot(
          i.shared_snapshot,
          property,
          payload.created_at
        );
        return {
          ...i,
          ...drift,
          property,
        };
      })
      .filter((i): i is NonNullable<typeof i> => Boolean(i));

    return {
      id: payload.id,
      agent_id: payload.agent?.id ?? "",
      client_id: null,
      title: payload.title,
      summary_note: payload.summary_note,
      share_token: payload.share_token,
      status: payload.status,
      created_at: payload.created_at,
      agent: payload.agent,
      has_updates_since_shared: items.some((i) => i.updated_since_shared),
      items,
    };
  }

  const rpcRes = await withAnonDb(async (tx) => {
    const res = await tx.query<{
      payload: {
        id: string;
        agent_id: string;
        client_id: string | null;
        title: string;
        summary_note: string | null;
        share_token: string;
        status: ComparisonStatus;
        created_at: string;
        agent: PublicAgentProfile;
        raw_items: Array<{
          id: string;
          comparison_id: string;
          property_id: string;
          display_order: number;
          agent_notes: string | null;
          pros: string[];
          cons: string[];
          estimated_monthly_note: string | null;
          verified_move_in_fees_note: string | null;
          expression_blocked: boolean;
          shared_snapshot?: ComparisonPropertySnapshot | null;
          renter_reaction: RenterReaction | null;
          renter_comment: string | null;
          renter_reacted_at: string | null;
        }>;
      } | null;
    }>(
      "SELECT public.get_public_comparison_by_token($1) AS payload",
      [shareToken]
    );
    return res.rows[0]?.payload ?? null;
  });

  if (!rpcRes) return null;

  const propIds = (rpcRes.raw_items ?? []).map((i) => i.property_id);
  const hydrated =
    propIds.length > 0
      ? await withAnonDb((tx) =>
          hydratePropertiesFromExecutor(tx, { propertyIds: propIds })
        )
      : [];
  const propMap = new Map(hydrated.map((p) => [p.id, p]));

  const items: ComparisonPropertyItem[] = (rpcRes.raw_items ?? [])
    .map((i) => {
      const live = propMap.get(i.property_id);
      if (!live) return null;
      const property = publicComparisonProperty(live, i.expression_blocked);
      const drift = diffComparisonPropertySnapshot(
        i.shared_snapshot,
        property,
        rpcRes.created_at
      );
      return {
        ...i,
        ...drift,
        property,
      };
    })
    .filter((i): i is NonNullable<typeof i> => Boolean(i));

  return {
    id: rpcRes.id,
    agent_id: rpcRes.agent?.id ?? "",
    client_id: null,
    title: rpcRes.title,
    summary_note: rpcRes.summary_note,
    share_token: rpcRes.share_token,
    status: rpcRes.status,
    created_at: rpcRes.created_at,
    agent: rpcRes.agent,
    has_updates_since_shared: items.some((i) => i.updated_since_shared),
    items,
  };
}

export async function submitPublicComparisonFeedback(
  shareToken: string,
  input: {
    comparison_property_id: string;
    renter_reaction: RenterReaction | null;
    renter_comment?: string | null;
  }
): Promise<{
  id: string;
  renter_reaction: RenterReaction | null;
  renter_comment: string | null;
  renter_reacted_at: string;
}> {
  if (!shareToken || shareToken.length < 16) {
    throw new Error("Invalid share token.");
  }

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data, error } = await supabase.rpc(
      "submit_public_comparison_feedback",
      {
        p_share_token: shareToken,
        p_comparison_property_id: input.comparison_property_id,
        p_reaction: input.renter_reaction,
        p_comment: input.renter_comment?.trim() || null,
      }
    );
    if (error || !data) {
      throw new Error(error?.message || "Unable to save feedback.");
    }
    return data as {
      id: string;
      renter_reaction: RenterReaction | null;
      renter_comment: string | null;
      renter_reacted_at: string;
    };
  }

  return withAnonDb(async (tx) => {
    const res = await tx.query<{
      result: {
        id: string;
        renter_reaction: RenterReaction | null;
        renter_comment: string | null;
        renter_reacted_at: string;
      };
    }>(
      `SELECT public.submit_public_comparison_feedback($1, $2::uuid, $3, $4) AS result`,
      [
        shareToken,
        input.comparison_property_id,
        input.renter_reaction,
        input.renter_comment?.trim() || null,
      ]
    );
    return res.rows[0].result;
  });
}
