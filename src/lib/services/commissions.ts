import { withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import type {
  CommissionRecord,
  CommissionReferralType,
  CommissionStatus,
} from "@/types/domain";
import { ensureLeaseRenewalTask } from "./crm";
import { assertSupabaseUpdateMatched, assertSupabaseWrite, SupabaseReadError } from "@/lib/supabase/write-error";

export function calculateCommissionAmounts(input: {
  monthly_rent: number;
  referral_type: CommissionReferralType;
  commission_pct?: number | null;
  flat_bonus_amount?: number;
  brokerage_split_pct?: number;
}): {
  gross_commission_amount: number;
  agent_net_amount: number;
} {
  const flatBonus = Math.max(0, Math.round(input.flat_bonus_amount ?? 0));
  const pct = Math.max(0, Number(input.commission_pct ?? 0));
  const split = Math.min(100, Math.max(0, Number(input.brokerage_split_pct ?? 80)));

  const gross =
    input.referral_type === "FLAT"
      ? flatBonus > 0
        ? flatBonus
        : Math.round(input.monthly_rent * (pct / 100))
      : Math.round(input.monthly_rent * (pct / 100)) + flatBonus;

  const net = Math.round(gross * (split / 100));
  return {
    gross_commission_amount: gross,
    agent_net_amount: net,
  };
}

function normalizeCommissionRow(r: Record<string, unknown>): CommissionRecord {
  const clientRel = r.clients as { full_name?: string } | null | undefined;
  const propRel = r.properties as { property_name?: string } | null | undefined;
  return {
    ...(r as unknown as CommissionRecord),
    move_in_date: r.move_in_date instanceof Date ? r.move_in_date.toISOString().slice(0,10) : r.move_in_date as string | null,
    lease_end_date: r.lease_end_date instanceof Date ? r.lease_end_date.toISOString().slice(0,10) : r.lease_end_date as string | null,
    commission_pct:
      r.commission_pct !== null && r.commission_pct !== undefined
        ? Number(r.commission_pct)
        : null,
    brokerage_split_pct:
      r.brokerage_split_pct !== null && r.brokerage_split_pct !== undefined
        ? Number(r.brokerage_split_pct)
        : 80,
    client_name:
      (r.client_name as string | null | undefined) ?? clientRel?.full_name ?? null,
    property_name:
      (r.property_name as string | null | undefined) ??
      propRel?.property_name ??
      null,
  };
}

export async function listAgentCommissions(
  authUserId: string
): Promise<CommissionRecord[]> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("commissions")
      .select("*, clients(full_name), properties(property_name)")
      .order("created_at", { ascending: false });

    return (data ?? []).map((r: Record<string, unknown>) =>
      normalizeCommissionRow(r)
    );
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<Record<string, unknown>>(
      `SELECT cm.*, c.full_name AS client_name, p.property_name
       FROM public.commissions cm
       LEFT JOIN public.clients c ON c.id = cm.client_id
       LEFT JOIN public.properties p ON p.id = cm.property_id
       ORDER BY cm.created_at DESC`
    );
    return res.rows.map(normalizeCommissionRow);
  });
}

export async function createCommissionRecord(
  authUserId: string,
  agentId: string,
  input: {
    client_id?: string | null;
    property_id?: string | null;
    tour_id?: string | null;
    invoice_number?: string | null;
    unit_number?: string | null;
    lease_term_months?: number;
    monthly_rent: number;
    referral_type: CommissionReferralType;
    commission_pct?: number | null;
    flat_bonus_amount?: number;
    brokerage_split_pct?: number;
    move_in_date?: string | null;
    lease_end_date?: string | null;
    expected_payout_days?: number;
    status?: CommissionStatus;
    property_accounting_email?: string | null;
    guest_card_confirmed?: boolean;
    notes?: string | null;
  }
): Promise<CommissionRecord> {
  const calc = calculateCommissionAmounts({
    monthly_rent: input.monthly_rent,
    referral_type: input.referral_type,
    commission_pct: input.commission_pct,
    flat_bonus_amount: input.flat_bonus_amount,
    brokerage_split_pct: input.brokerage_split_pct,
  });

  const status: CommissionStatus = input.status ?? "PENDING_MOVE_IN";
  const invoiceNumber =
    input.invoice_number?.trim() ||
    `INV-${new Date().getFullYear()}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
  const invoiceSentAt =
    status === "INVOICE_SENT" || status === "PAID" || status === "OVERDUE"
      ? new Date().toISOString()
      : null;
  const paidAt = status === "PAID" ? new Date().toISOString() : null;
  const moveIn = input.move_in_date?.trim() || null;
  const leaseEnd = input.lease_end_date?.trim() || null;

  let created: CommissionRecord;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data } = assertSupabaseWrite(await supabase
      .from("commissions")
      .insert({
        agent_id: agentId,
        tour_id: input.tour_id || null,
        client_id: input.client_id || null,
        property_id: input.property_id || null,
        invoice_number: invoiceNumber,
        unit_number: input.unit_number?.trim() || null,
        lease_term_months: input.lease_term_months ?? 12,
        monthly_rent: input.monthly_rent,
        referral_type: input.referral_type,
        commission_pct: input.commission_pct ?? null,
        flat_bonus_amount: input.flat_bonus_amount ?? 0,
        gross_commission_amount: calc.gross_commission_amount,
        brokerage_split_pct: input.brokerage_split_pct ?? 80,
        agent_net_amount: calc.agent_net_amount,
        move_in_date: moveIn,
        lease_end_date: leaseEnd,
        invoice_sent_at: invoiceSentAt,
        expected_payout_days: input.expected_payout_days ?? 45,
        paid_at: paidAt,
        status,
        property_accounting_email:
          input.property_accounting_email?.trim() || null,
        guest_card_confirmed: Boolean(input.guest_card_confirmed),
        notes: input.notes?.trim() || null,
      })
      .select("*, clients(full_name), properties(property_name)")
      .single(), "insert", "commissions");

    if (!data) {
      throw new Error("Failed to record commission.");
    }

    if (input.client_id) {
      assertSupabaseUpdateMatched(await supabase
        .from("clients")
        .update({
          status: "Leased",
          ...(input.property_id ? { leased_property_id: input.property_id } : {}),
          ...(moveIn ? { lease_start_date: moveIn } : {}),
          ...(leaseEnd ? { lease_end_date: leaseEnd } : {}),
        })
        .eq("id", input.client_id).select("id"), "clients");
    }

    created = normalizeCommissionRow(data as Record<string, unknown>);
  } else {
    created = await withTenantDb(authUserId, async (tx) => {
      const res = await tx.query<Record<string, unknown>>(
        `INSERT INTO public.commissions (
           agent_id, client_id, property_id, invoice_number, unit_number,
           lease_term_months, monthly_rent, referral_type, commission_pct,
           flat_bonus_amount, gross_commission_amount, brokerage_split_pct,
           agent_net_amount, move_in_date, lease_end_date, invoice_sent_at,
           expected_payout_days, paid_at, status, property_accounting_email,
           guest_card_confirmed, notes, tour_id
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23
         )
         RETURNING *`,
        [
          agentId,
          input.client_id || null,
          input.property_id || null,
          invoiceNumber,
          input.unit_number?.trim() || null,
          input.lease_term_months ?? 12,
          input.monthly_rent,
          input.referral_type,
          input.commission_pct ?? null,
          input.flat_bonus_amount ?? 0,
          calc.gross_commission_amount,
          input.brokerage_split_pct ?? 80,
          calc.agent_net_amount,
          moveIn,
          leaseEnd,
          invoiceSentAt,
          input.expected_payout_days ?? 45,
          paidAt,
          status,
          input.property_accounting_email?.trim() || null,
          Boolean(input.guest_card_confirmed),
          input.notes?.trim() || null,
          input.tour_id || null,
        ]
      );

      if (input.client_id) {
        await tx.query(
          `UPDATE public.clients
           SET status = 'Leased',
               leased_property_id = COALESCE($1, leased_property_id),
               lease_start_date = COALESCE($2::date, lease_start_date),
               lease_end_date = COALESCE($3::date, lease_end_date)
           WHERE id = $4`,
          [input.property_id || null, moveIn, leaseEnd, input.client_id]
        );
      }

      const row = res.rows[0];
      const list = await tx.query<{ client_name: string | null; property_name: string | null }>(
        `SELECT
           (SELECT full_name FROM public.clients WHERE id = $1 LIMIT 1) AS client_name,
           (SELECT property_name FROM public.properties WHERE id = $2 LIMIT 1) AS property_name`,
        [input.client_id || null, input.property_id || null]
      );

      return normalizeCommissionRow({
        ...row,
        client_name: list.rows[0]?.client_name ?? null,
        property_name: list.rows[0]?.property_name ?? null,
      });
    });
  }

  if (input.client_id && leaseEnd) {
    await ensureLeaseRenewalTask(
      authUserId,
      agentId,
      input.client_id,
      created.client_name || "Leased Client",
      leaseEnd
    );
  }

  return created;
}

export async function updateCommissionRecord(
  authUserId: string,
  commissionId: string,
  updates: Partial<{
    status: CommissionStatus;
    guest_card_confirmed: boolean;
    unit_number: string | null;
    property_accounting_email: string | null;
    notes: string | null;
  }>
): Promise<CommissionRecord | null> {
  const nowIso = new Date().toISOString();

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;

    const { data: current, error: currentError } = await supabase
      .from("commissions")
      .select("invoice_sent_at, paid_at")
      .eq("id", commissionId)
      .maybeSingle();

    if (currentError) {
      throw new SupabaseReadError("commissions", { cause: currentError });
    }

    if (!current) return null;

    const patch: Record<string, unknown> = {};
    if (updates.status !== undefined) {
      patch.status = updates.status;
      if (updates.status!=="PAID") patch.paid_at=null;
      if (updates.status==="PENDING_MOVE_IN") patch.invoice_sent_at=null;
      if (updates.status === "INVOICE_SENT" && !current.invoice_sent_at) {
        patch.invoice_sent_at = nowIso;
      }
      if (updates.status === "PAID") {
        patch.paid_at = current.paid_at || nowIso;
        if (!current.invoice_sent_at) patch.invoice_sent_at = nowIso;
      }
    }
    if (updates.guest_card_confirmed !== undefined) {
      patch.guest_card_confirmed = updates.guest_card_confirmed;
    }
    if (updates.unit_number !== undefined) {
      patch.unit_number = updates.unit_number?.trim() || null;
    }
    if (updates.property_accounting_email !== undefined) {
      patch.property_accounting_email =
        updates.property_accounting_email?.trim() || null;
    }
    if (updates.notes !== undefined) {
      patch.notes = updates.notes?.trim() || null;
    }

    if (Object.keys(patch).length === 0) {
      const { data: existing, error: readError } = await supabase
        .from("commissions")
        .select("*, clients(full_name), properties(property_name)")
        .eq("id", commissionId)
        .maybeSingle();
      if (readError) {
        throw new SupabaseReadError("commissions", { cause: readError });
      }
      return existing ? normalizeCommissionRow(existing as Record<string, unknown>) : null;
    }

    const { data } = assertSupabaseWrite(await supabase
      .from("commissions")
      .update(patch)
      .eq("id", commissionId)
      .select("*, clients(full_name), properties(property_name)")
      .maybeSingle(), "update", "commissions");

    return data ? normalizeCommissionRow(data as Record<string, unknown>) : null;
  }

  return withTenantDb(authUserId, async (tx) => {
    const curRes = await tx.query<Record<string, unknown>>(
      "SELECT * FROM public.commissions WHERE id = $1 FOR UPDATE",
      [commissionId]
    );
    const cur = curRes.rows[0];
    if (!cur) return null;

    const nextStatus = (updates.status ?? cur.status) as CommissionStatus;
    const nextInvoiceSentAt = nextStatus==="PENDING_MOVE_IN" ? null :
      updates.status &&
      ["INVOICE_SENT", "PAID"].includes(updates.status) &&
      !cur.invoice_sent_at
        ? nowIso
        : cur.invoice_sent_at;
    const nextPaidAt =
      nextStatus === "PAID" ? cur.paid_at || nowIso : null;

    const res = await tx.query<Record<string, unknown>>(
      `WITH updated AS (
         UPDATE public.commissions
         SET status = $1,
             invoice_sent_at = $2,
             paid_at = $3,
             guest_card_confirmed = $4,
             unit_number = $5,
             property_accounting_email = $6,
             notes = $7
         WHERE id = $8
         RETURNING *
       )
       SELECT cm.*, c.full_name AS client_name, p.property_name
       FROM updated cm
       LEFT JOIN public.clients c ON c.id = cm.client_id
       LEFT JOIN public.properties p ON p.id = cm.property_id`,
      [
        nextStatus,
        nextInvoiceSentAt,
        nextPaidAt,
        updates.guest_card_confirmed !== undefined
          ? updates.guest_card_confirmed
          : cur.guest_card_confirmed,
        updates.unit_number !== undefined
          ? updates.unit_number?.trim() || null
          : cur.unit_number,
        updates.property_accounting_email !== undefined
          ? updates.property_accounting_email?.trim() || null
          : cur.property_accounting_email,
        updates.notes !== undefined
          ? updates.notes?.trim() || null
          : cur.notes,
        commissionId,
      ]
    );
    return res.rows[0] ? normalizeCommissionRow(res.rows[0]) : null;
  });
}
