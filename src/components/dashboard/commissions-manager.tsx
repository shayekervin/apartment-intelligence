"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DollarSign,
  FileText,
  Plus,
  Printer,
  Copy,
  Check,
  ShieldCheck,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { formatCurrency, formatDateShort } from "@/lib/utils";
import type {
  AgentProfile,
  ClientRecord,
  CommissionRecord,
  CommissionReferralType,
  CommissionStatus,
  PropertyWithIntelligence,
} from "@/types/domain";

const STATUS_LABELS: Record<CommissionStatus, string> = {
  PENDING_MOVE_IN: "Pending Move-In",
  INVOICE_SENT: "Invoice Sent",
  OVERDUE: "Overdue",
  PAID: "Paid",
  DISPUTED: "Disputed",
};

const PAYOUT_SPEED_LABELS: Record<string, string> = {
  FAST_UNDER_30D: "Fast (<30d)",
  STANDARD_30_60D: "Standard (30–60d)",
  SLOW_60_90D: "Slow (60–90d)",
  DIFFICULT: "Difficult",
};

export function CommissionsManager({
  initialCommissions,
  clients,
  properties,
  profile,
}: {
  initialCommissions: CommissionRecord[];
  clients: ClientRecord[];
  properties: PropertyWithIntelligence[];
  profile: AgentProfile;
}) {
  const router = useRouter();
  const [commissions, setCommissions] = useState(initialCommissions);
  const [showForm, setShowForm] = useState(false);

  // Deal form state
  const [clientId, setClientId] = useState(clients[0]?.id || "");
  const [propertyId, setPropertyId] = useState(properties[0]?.id || "");
  const [unitNumber, setUnitNumber] = useState("");
  const [monthlyRent, setMonthlyRent] = useState("1500");
  const [leaseTermMonths, setLeaseTermMonths] = useState("12");
  const [referralType, setReferralType] = useState<CommissionReferralType>("ESCORT");
  const [commissionPct, setCommissionPct] = useState(() => {
    const first = properties[0]?.locator_notes?.escort_commission_pct;
    return first !== null && first !== undefined ? String(first) : "100";
  });
  const [flatBonus, setFlatBonus] = useState(() => {
    const b = properties[0]?.locator_notes?.flat_bonus_amount;
    return b ? String(b) : "0";
  });
  const [brokerageSplit, setBrokerageSplit] = useState("80");
  const [moveInDate, setMoveInDate] = useState("");
  const [leaseEndDate, setLeaseEndDate] = useState("");
  const [accountingEmail, setAccountingEmail] = useState("");
  const [guestCardConfirmed, setGuestCardConfirmed] = useState(true);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Invoice Modal
  const [invoiceTarget, setInvoiceTarget] = useState<CommissionRecord | null>(
    null
  );
  const [copiedInvoice, setCopiedInvoice] = useState(false);

  function applyPropertyDefaults(propId: string, refType: CommissionReferralType) {
    const prop = properties.find((p) => p.id === propId);
    if (!prop) return;
    if (prop.min_rent) setMonthlyRent(String(prop.min_rent));
    const ln = prop.locator_notes;
    if (ln) {
      if (refType === "ESCORT" && ln.escort_commission_pct !== null) {
        setCommissionPct(String(ln.escort_commission_pct));
      } else if (refType === "SEND" && ln.send_commission_pct !== null) {
        setCommissionPct(String(ln.send_commission_pct));
      }
      setFlatBonus(ln.flat_bonus_amount ? String(ln.flat_bonus_amount) : "0");
    }
  }

  const liveMath = useMemo(() => {
    const rent = Math.max(0, Number(monthlyRent) || 0);
    const pct = Math.max(0, Number(commissionPct) || 0);
    const bonus = Math.max(0, Number(flatBonus) || 0);
    const split = Math.min(100, Math.max(0, Number(brokerageSplit) || 80));
    const gross =
      referralType === "FLAT"
        ? bonus > 0
          ? bonus
          : Math.round(rent * (pct / 100))
        : Math.round(rent * (pct / 100)) + bonus;
    const net = Math.round(gross * (split / 100));
    return { gross, net };
  }, [monthlyRent, commissionPct, flatBonus, brokerageSplit, referralType]);

  const metrics = useMemo(() => {
    const pending = commissions
      .filter((c) => c.status === "PENDING_MOVE_IN")
      .reduce((acc, c) => acc + c.agent_net_amount, 0);
    const invoiced = commissions
      .filter(
        (c) =>
          c.status === "INVOICE_SENT" ||
          c.status === "OVERDUE" ||
          c.status === "DISPUTED"
      )
      .reduce((acc, c) => acc + c.agent_net_amount, 0);
    const paid = commissions
      .filter((c) => c.status === "PAID")
      .reduce((acc, c) => acc + c.agent_net_amount, 0);
    const overdueCount = commissions.filter(
      (c) => c.status === "OVERDUE"
    ).length;
    return { pending, invoiced, paid, overdueCount };
  }, [commissions]);

  async function handleCreateCommission(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/commissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId || null,
          property_id: propertyId || null,
          unit_number: unitNumber || null,
          monthly_rent: Number(monthlyRent) || 0,
          lease_term_months: Number(leaseTermMonths) || 12,
          referral_type: referralType,
          commission_pct:
            referralType === "FLAT" ? null : Number(commissionPct) || 0,
          flat_bonus_amount: Number(flatBonus) || 0,
          brokerage_split_pct: Number(brokerageSplit) || 80,
          move_in_date: moveInDate || null,
          lease_end_date: leaseEndDate || null,
          property_accounting_email: accountingEmail || "",
          guest_card_confirmed: guestCardConfirmed,
          notes: notes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to record commission.");
      } else if (data.commission) {
        setCommissions((prev) => [data.commission, ...prev]);
        setShowForm(false);
        setUnitNumber("");
        setNotes("");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusUpdate(id: string, status: CommissionStatus) {
    setCommissions((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status } : c))
    );
    const res = await fetch("/api/commissions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    const data = await res.json();
    if (res.ok && data.commission) {
      setCommissions((prev) =>
        prev.map((c) => (c.id === id ? data.commission : c))
      );
      router.refresh();
    }
  }

  function buildInvoicePlainText(c: CommissionRecord): string {
    return [
      `LOCATOR COMMISSION INVOICE — ${c.invoice_number}`,
      `From: ${profile.business_name || profile.full_name} (${profile.full_name})`,
      profile.trec_license_number
        ? `TREC License #: ${profile.trec_license_number}${profile.sponsoring_broker_name ? ` · Broker: ${profile.sponsoring_broker_name}` : ""}`
        : "",
      `Contact: ${profile.email}${profile.phone ? ` · ${profile.phone}` : ""}`,
      "",
      `Property: ${c.property_name || "DFW Apartment Community"}`,
      `Resident / Client: ${c.client_name || "Confirmed Applicant"}`,
      c.unit_number ? `Unit #: ${c.unit_number}` : "",
      `Lease Term: ${c.lease_term_months ?? 12} months`,
      c.move_in_date ? `Move-In Date: ${c.move_in_date}` : "",
      `Monthly Base Rent: $${c.monthly_rent.toLocaleString()}`,
      `Referral Type: ${c.referral_type}${c.commission_pct ? ` (${c.commission_pct}%)` : ""}${c.flat_bonus_amount ? ` + $${c.flat_bonus_amount} bonus` : ""}`,
      `TOTAL GROSS COMMISSION DUE: $${c.gross_commission_amount.toLocaleString()}`,
      "",
      `Please remit payment within ${c.expected_payout_days} days of move-in. W-9 attached upon request.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Commission Pipeline &amp; Invoicing
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track pending move-ins, generate property invoices, calculate brokerage splits, and auto-schedule 75-day lease renewals.
          </p>
        </div>
        <Button onClick={() => setShowForm((v) => !v)}>
          <Plus className="h-4 w-4" />
          {showForm ? "Close Form" : "Log Leased Deal"}
        </Button>
      </div>

      {/* Real Pipeline KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Pending Move-In (Net)
            </span>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
              {formatCurrency(metrics.pending)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Awaiting lease start / move-in verification
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Invoiced / Awaiting Payout
            </span>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-teal-800">
              {formatCurrency(metrics.invoiced)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Sent to property accounting desks
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Paid Net Take-Home
            </span>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-emerald-700">
              {formatCurrency(metrics.paid)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Cleared after brokerage split
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Overdue Follow-Ups
            </span>
            <p
              className={`mt-2 text-2xl font-semibold tabular-nums ${
                metrics.overdueCount > 0 ? "text-red-700" : "text-slate-900"
              }`}
            >
              {metrics.overdueCount}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Deals requiring collections nudge
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Log Leased Deal Form */}
      {showForm ? (
        <Card className="border-teal-800/30">
          <CardHeader>
            <CardTitle>Record Leased Deal &amp; Commission</CardTitle>
            <CardDescription>
              Selecting a property auto-fills its recorded Send/Escort rate &amp; flat bonus. Adding a Lease End Date automatically creates a 75-day renewal reminder task.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateCommission} className="space-y-4">
              {error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {error}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label>Client</Label>
                  <Select
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  >
                    <option value="">Unlinked / External</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Leased Community *</Label>
                  <Select
                    value={propertyId}
                    onChange={(e) => {
                      setPropertyId(e.target.value);
                      applyPropertyDefaults(e.target.value, referralType);
                    }}
                  >
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.property_name} ({p.city})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Unit #</Label>
                  <Input
                    placeholder="412B"
                    value={unitNumber}
                    onChange={(e) => setUnitNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                <div>
                  <Label>Monthly Rent ($)</Label>
                  <Input
                    type="number"
                    required
                    value={monthlyRent}
                    onChange={(e) => setMonthlyRent(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Referral Type</Label>
                  <Select
                    value={referralType}
                    onChange={(e) => {
                      const next = e.target.value as CommissionReferralType;
                      setReferralType(next);
                      applyPropertyDefaults(propertyId, next);
                    }}
                  >
                    <option value="ESCORT">Escort</option>
                    <option value="SEND">Send</option>
                    <option value="FLAT">Flat Fee</option>
                  </Select>
                </div>
                <div>
                  <Label>Commission (%)</Label>
                  <Input
                    type="number"
                    step="5"
                    disabled={referralType === "FLAT"}
                    value={commissionPct}
                    onChange={(e) => setCommissionPct(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Flat Fee / Bonus ($)</Label>
                  <Input
                    type="number"
                    value={flatBonus}
                    onChange={(e) => setFlatBonus(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Brokerage Split (%)</Label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={brokerageSplit}
                    onChange={(e) => setBrokerageSplit(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <Label>Move-In Date</Label>
                  <Input
                    type="date"
                    value={moveInDate}
                    onChange={(e) => setMoveInDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Lease End Date (Triggers 75d Renewal)</Label>
                  <Input
                    type="date"
                    value={leaseEndDate}
                    onChange={(e) => setLeaseEndDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Term (Months)</Label>
                  <Input
                    type="number"
                    value={leaseTermMonths}
                    onChange={(e) => setLeaseTermMonths(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Property Accounting Email</Label>
                  <Input
                    type="email"
                    placeholder="ap@managementco.com"
                    value={accountingEmail}
                    onChange={(e) => setAccountingEmail(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guestCardConfirmed}
                    onChange={(e) => setGuestCardConfirmed(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-800"
                  />
                  Guest card &amp; locator attribution confirmed on lease application
                </label>

                <div className="text-right text-xs">
                  <span className="text-slate-500 block">Calculated Payout</span>
                  <strong className="text-sm text-slate-900 tabular-nums">
                    Gross {formatCurrency(liveMath.gross)} · Agent Net{" "}
                    <span className="text-emerald-700">
                      {formatCurrency(liveMath.net)}
                    </span>
                  </strong>
                </div>
              </div>

              <div>
                <Label>Invoicing / Verification Notes</Label>
                <Textarea
                  rows={2}
                  placeholder="Confirmed lease execution with assistant manager..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving Deal..." : "Save Deal & Generate Invoice"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Deals & Invoices Table */}
      <Card>
        <CardHeader>
          <CardTitle>Tracked Deals &amp; Invoices ({commissions.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {commissions.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              <DollarSign className="mx-auto h-9 w-9 text-slate-300 mb-2" />
              No leased deals logged yet. Click &ldquo;Log Leased Deal&rdquo; when a client applies or signs.
            </div>
          ) : (
            <div className="space-y-3">
              {commissions.map((c) => {
                const prop = properties.find((p) => p.id === c.property_id);
                const payoutSpeed =
                  prop?.locator_notes?.payout_speed_rating &&
                  PAYOUT_SPEED_LABELS[prop.locator_notes.payout_speed_rating];

                return (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-teal-800">
                          {c.invoice_number}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {c.property_name || "DFW Community"}
                        </span>
                        {c.unit_number ? (
                          <Badge variant="slate">Unit {c.unit_number}</Badge>
                        ) : null}
                        <Badge
                          variant={
                            c.status === "PAID"
                              ? "emerald"
                              : c.status === "OVERDUE" || c.status === "DISPUTED"
                              ? "red"
                              : c.status === "INVOICE_SENT"
                              ? "teal"
                              : "amber"
                          }
                        >
                          {STATUS_LABELS[c.status]}
                        </Badge>
                        {c.guest_card_confirmed ? (
                          <Badge variant="emerald">
                            <ShieldCheck className="h-3 w-3 mr-1" />
                            Guest Card Verified
                          </Badge>
                        ) : (
                          <Badge variant="amber">Verify Guest Card</Badge>
                        )}
                        {payoutSpeed ? (
                          <Badge variant="slate">
                            <Clock className="h-3 w-3 mr-1" />
                            {payoutSpeed}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-xs text-slate-600">
                        Client: <strong>{c.client_name || "External"}</strong> · Rent{" "}
                        {formatCurrency(c.monthly_rent)}/mo · {c.referral_type}
                        {c.commission_pct ? ` (${c.commission_pct}%)` : ""} · Gross{" "}
                        <strong>{formatCurrency(c.gross_commission_amount)}</strong> → Your Net{" "}
                        <strong className="text-emerald-700">
                          {formatCurrency(c.agent_net_amount)}
                        </strong>{" "}
                        ({c.brokerage_split_pct}% split)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {c.move_in_date ? `Move-in ${c.move_in_date}` : "Move-in TBD"}
                        {c.lease_end_date ? ` · Lease ends ${c.lease_end_date}` : ""}
                        {c.invoice_sent_at
                          ? ` · Invoiced ${formatDateShort(c.invoice_sent_at)}`
                          : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCopiedInvoice(false);
                          setInvoiceTarget(c);
                        }}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Invoice
                      </Button>
                      <Select
                        className="w-40 h-9 text-xs"
                        value={c.status}
                        onChange={(e) =>
                          handleStatusUpdate(
                            c.id,
                            e.target.value as CommissionStatus
                          )
                        }
                      >
                        {(Object.keys(STATUS_LABELS) as CommissionStatus[]).map(
                          (st) => (
                            <option key={st} value={st}>
                              {STATUS_LABELS[st]}
                            </option>
                          )
                        )}
                      </Select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Printable / Copyable Invoice Modal */}
      {invoiceTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <Card className="w-full max-w-xl bg-white shadow-2xl">
            <CardHeader className="border-b border-slate-200 flex flex-row items-center justify-between">
              <div>
                <CardTitle>
                  Commission Invoice · {invoiceTarget.invoice_number}
                </CardTitle>
                <CardDescription>
                  Ready to print to PDF or paste into property accounting email
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setInvoiceTarget(null)}
              >
                Close
              </Button>
            </CardHeader>
            <CardContent className="p-6 space-y-4">
              <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 font-sans text-xs text-slate-800 leading-relaxed">
                {buildInvoicePlainText(invoiceTarget)}
              </pre>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      buildInvoicePlainText(invoiceTarget)
                    );
                    setCopiedInvoice(true);
                  }}
                >
                  {copiedInvoice ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                      Copied Invoice Text
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Invoice Email
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => window.print()}
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print / Save PDF
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
