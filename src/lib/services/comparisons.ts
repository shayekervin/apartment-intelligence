import crypto from "node:crypto";
import { withAnonDb, withSystemAuthDb, withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import type {
  ComparisonPropertyItem,
  ComparisonReportRecord,
  ComparisonStatus,
  PropertyWithIntelligence,
  PublicAgentProfile,
  RenterReaction,
} from "@/types/domain";
import { generateComparisonReport } from "./ai-locator";
import { getClientProfileBundle } from "./crm";
import {
  hydratePropertiesFromExecutor,
  hydratePropertiesFromSupabase,
} from "./properties";

// Only current approved layouts may supply renter-facing prices.
function forSharing(p: PropertyWithIntelligence): PropertyWithIntelligence {
  const plans = p.floor_plans.filter(f=>f.approved).map(f=>({...f,referral_methods:undefined}));
  const prices = plans.flatMap(f=>f.pricing_min == null ? [] : [f.pricing_min]);
  return {...p, floor_plans:plans, pricing_records:[], locator_notes:undefined,
    sources:[], verified_fee_notes:null, active_special:null,
    min_rent:prices.length ? Math.min(...prices) : null,
    max_rent:prices.length ? Math.max(...prices) : null};
}

export function generateSecureShareToken(): string {
  return crypto.randomBytes(24).toString("base64url");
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

  const sharing = (input.status ?? "SHARED") === "SHARED";
  if (sharing && propIds.some(id=>!selectedProperties.find(p=>p.id===id)?.floor_plans.some(f=>f.approved))) {
    throw new Error("Recheck partner approval and current floor plans before sharing.");
  }
  const orderedProps = input.properties
    .map((item) => selectedProperties.find((p) => p.id === item.property_id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map(p=>sharing ? forSharing(p) : p);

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
      return {
        comparison_id: compRow.id,
        property_id: item.property_id,
        display_order: idx,
        agent_notes: item.agent_notes?.trim() || null,
        pros: synth?.pros ?? [],
        cons: synth?.cons ?? [],
        estimated_monthly_note: synth?.estimated_monthly_note ?? null,
        verified_move_in_fees_note: synth?.verified_move_in_fees_note ?? null,
      };
    });

    const saved = await supabase.from("comparison_properties").insert(itemRows);
    if (saved.error) throw Error("Could not save the comparison items. Recheck approvals.");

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
      await tx.query(
        `INSERT INTO public.comparison_properties (
           comparison_id, property_id, display_order, agent_notes,
           pros, cons, estimated_monthly_note, verified_move_in_fees_note
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          compId,
          item.property_id,
          idx,
          item.agent_notes?.trim() || null,
          synth?.pros ?? [],
          synth?.cons ?? [],
          synth?.estimated_monthly_note ?? null,
          synth?.verified_move_in_fees_note ?? null,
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
      const items: ComparisonPropertyItem[] = itemsList
        .filter((i) => i.comparison_id === compId)
        .map((i) => ({
          ...i,
          property: propMap.get(i.property_id)!,
        }))
        .filter((i) => Boolean(i.property));

      return {
        id: compId,
        agent_id: String(rawComp.agent_id),
        client_id: (rawComp.client_id as string | null) ?? null,
        client_name: c?.full_name ?? null,
        title: String(rawComp.title),
        summary_note: (rawComp.summary_note as string | null) ?? null,
        share_token: String(rawComp.share_token),
        status: rawComp.status as ComparisonStatus,
        created_at: String(rawComp.created_at),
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
        .map((i) => ({
          ...i,
          property: propMap.get(i.property_id)!,
        }))
        .filter((i) => Boolean(i.property));

      return {
        ...comp,
        items,
      };
    });
  });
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
    if (propIds.some(id=>!hydrated.find(p=>p.id===id)?.floor_plans.some(f=>f.approved))) return null;
    const propMap = new Map(hydrated.map((p) => [p.id, forSharing(p)]));

    const items: ComparisonPropertyItem[] = (payload.raw_items ?? [])
      .map((i) => ({
        ...i,
        property: propMap.get(i.property_id)!,
      }))
      .filter((i) => Boolean(i.property));

    return {
      id: payload.id,
      agent_id: payload.agent_id,
      client_id: payload.client_id,
      title: payload.title,
      summary_note: payload.summary_note,
      share_token: payload.share_token,
      status: payload.status,
      created_at: payload.created_at,
      agent: payload.agent,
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
      ? await withSystemAuthDb((tx) =>
          hydratePropertiesFromExecutor(tx, { propertyIds: propIds })
        )
      : [];
  if (propIds.some(id=>!hydrated.find(p=>p.id===id)?.floor_plans.some(f=>f.approved))) return null;
    const propMap = new Map(hydrated.map((p) => [p.id, forSharing(p)]));

  const items: ComparisonPropertyItem[] = (rpcRes.raw_items ?? [])
    .map((i) => ({
      ...i,
      property: propMap.get(i.property_id)!,
    }))
    .filter((i) => Boolean(i.property));

  return {
    id: rpcRes.id,
    agent_id: rpcRes.agent_id,
    client_id: rpcRes.client_id,
    title: rpcRes.title,
    summary_note: rpcRes.summary_note,
    share_token: rpcRes.share_token,
    status: rpcRes.status,
    created_at: rpcRes.created_at,
    agent: rpcRes.agent,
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
