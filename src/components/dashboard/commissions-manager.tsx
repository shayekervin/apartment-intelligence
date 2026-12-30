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
import { CatalogAddDisabled } from "@/components/dashboard/catalog-write-gate";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import {
  Badge,
  Checkbox,
  Input,
  Label,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatCard,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { centralInput, isOverdue, payoutDue } from "@/lib/tour-time";
import { formatCurrency } from "@/lib/utils";
import type {
  AgentProfile,
  TourRecord,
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
  origin,
  overdueOnly,
  clients,
  properties,
  profile,
  canEdit = false,
}: {
  initialCommissions: CommissionRecord[];
  origin?: Pick<
    TourRecord,
    | "id"
    | "property_id"
    | "client_id"
    | "client_name"
    | "property_name"
    | "guest_card_registered"
  >;
  overdueOnly?: boolean;
  clients: ClientRecord[];
  properties: PropertyWithIntelligence[];
  profile: AgentProfile;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [commissions, setCommissions] = useState(initialCommissions);
  const [showForm, setShowForm] = useState(!!origin);
  const [filter, setFilter] = useState(overdueOnly ? "OVERDUE" : "ALL");
  const [days, setDays] = useState("45");
  const [busy, setBusy] = useState("");
  const [updateError, setUpdateError] = useState("");
  const source = properties.find((p) => p.id === origin?.property_id);
  const visible = commissions.filter(
    (c) => filter === "ALL" || (isOverdue(c) ? "OVERDUE" : c.status) === filter,
  );

  // Deal form state
  const [clientId, setClientId] = useState(origin?.client_id || "");
  const [propertyId, setPropertyId] = useState(origin?.property_id || "");
  const [unitNumber, setUnitNumber] = useState("");
  const [monthlyRent, setMonthlyRent] = useState("");
  const [leaseTermMonths, setLeaseTermMonths] = useState("12");
  const [referralType, setReferralType] =
    useState<CommissionReferralType>("ESCORT");
  const [commissionPct, setCommissionPct] = useState(() => {
    const first = source?.locator_notes?.escort_commission_pct;
    return first !== null && first !== undefined ? String(first) : "";
  });
  const [flatBonus, setFlatBonus] = useState(() => {
    const b = source?.locator_notes?.flat_bonus_amount;
    return b ? String(b) : "0";
  });
  const [brokerageSplit, setBrokerageSplit] = useState("80");
  const [moveInDate, setMoveInDate] = useState("");
  const [leaseEndDate, setLeaseEndDate] = useState("");
  const [accountingEmail, setAccountingEmail] = useState("");
  const [guestCardConfirmed, setGuestCardConfirmed] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Invoice Modal
  const [invoiceTarget, setInvoiceTarget] = useState<CommissionRecord | null>(
    null,
  );
  const [copiedInvoice, setCopiedInvoice] = useState(false);

  function applyPropertyDefaults(
    propId: string,
    refType: CommissionReferralType,
  ) {
    const prop = properties.find((p) => p.id === propId);
    const ln = prop?.locator_notes;
    const rate =
      refType === "SEND" ? ln?.send_commission_pct : ln?.escort_commission_pct;
    setCommissionPct(refType === "FLAT" ? "" : String(rate ?? ""));
    setFlatBonus(String(ln?.flat_bonus_amount ?? 0));
  }

  const liveMath = useMemo(() => {
    const rent = Math.max(0, Number(monthlyRent) || 0);
    const pct = Math.max(0, Number(commissionPct) || 0);
    const bonus = Math.max(0, Number(flatBonus) || 0);
    const split = Math.min(100, Math.max(0, Number(brokerageSplit)));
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
          c.status === "DISPUTED",
      )
      .reduce((acc, c) => acc + c.agent_net_amount, 0);
    const paid = commissions
      .filter((c) => c.status === "PAID")
      .reduce((acc, c) => acc + c.agent_net_amount, 0);
    const overdueCount = commissions.filter((c) => isOverdue(c)).length;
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
          tour_id: origin?.id ?? null,
          expected_payout_days: Number(days),
          client_id: clientId || null,
          property_id: propertyId || null,
          unit_number: unitNumber || null,
          monthly_rent: Number(monthlyRent) || 0,
          lease_term_months: Number(leaseTermMonths) || 12,
          referral_type: referralType,
          commission_pct:
            referralType === "FLAT" ? null : Number(commissionPct) || 0,
          flat_bonus_amount: Number(flatBonus) || 0,
          brokerage_split_pct: Number(brokerageSplit),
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
        setFilter("ALL");
        setGuestCardConfirmed(false);
        setClientId("");
        setPropertyId("");
        setMonthlyRent("");
        setMoveInDate("");
        setLeaseEndDate("");
        setAccountingEmail("");
        setCommissionPct("");
        setFlatBonus("0");
        setDays("45");
        setLeaseTermMonths("12");
        if (origin)
          router.replace("/dashboard/commissions#deal-" + data.commission.id);
        setUnitNumber("");
        setNotes("");
        router.refresh();
      }
    } catch {
      setError(
        "Unable to verify the save. Refresh the ledger before trying again.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function updateDeal(
    id: string,
    changes: { status?: CommissionStatus; guest_card_confirmed?: boolean },
  ) {
    setBusy(id);
    setUpdateError("");
    try {
      const res = await fetch("/api/commissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...changes }),
      });
      const data = await res.json();
      if (!res.ok || !data.commission)
        throw Error(data.error || "Could not save the change.");
      setCommissions((prev) =>
        prev.map((c) => (c.id === id ? { ...c, ...data.commission } : c)),
      );
      router.refresh();
    } catch (err) {
      setUpdateError((err as Error).message);
    } finally {
      setBusy("");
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
      `Please remit payment within ${c.expected_payout_days} days of ${c.move_in_date ? "move-in" : "the invoice date"}.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Commissions"

        actions={
          !properties.length && canEdit === true ? (
            <a
              className="text-sm font-semibold text-brand-blue"
              href="/dashboard/properties?add=1"
            >
              Add community →
            </a>
          ) : !properties.length ? (
            <CatalogAddDisabled />
          ) : (
            <Button
              onClick={() =>
                origin
                  ? router.push("/dashboard/tours")
                  : setShowForm((v) => !v)
              }
            >
              <Plus className="h-4 w-4" />
              {showForm ? "Close Form" : "Log Leased Deal"}
            </Button>
          )
        }
      />

      {/* Real Pipeline KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Pending Move-In (Net)"
          value={formatCurrency(metrics.pending)}
          hint="Awaiting lease start / move-in verification"
        />
        <StatCard
          label="Invoiced / Awaiting Payout"
          value={formatCurrency(metrics.invoiced)}
          valueClassName="text-brand-blue-hover"
          hint="Sent to property accounting desks"
        />
        <StatCard
          label="Paid Net Take-Home"
          value={formatCurrency(metrics.paid)}
          valueClassName="text-emerald-700"
          hint="Cleared after brokerage split"
        />
        <StatCard
          label="Overdue Follow-Ups"
          value={metrics.overdueCount}
          valueClassName={
            metrics.overdueCount > 0 ? "text-red-700" : "text-brand-charcoal"
          }
          hint="Deals requiring collections nudge"
        />
      </div>

      {/* Log Leased Deal Form */}
      {showForm ? (
        <Card className="border-brand-blue-border">
          <CardHeader>
            <CardTitle>Record Leased Deal &amp; Commission</CardTitle>
            <CardDescription>
              {origin
                ? `Completed tour · ${origin.client_name} · ${origin.property_name}. ${origin.guest_card_registered ? "Guest card logged." : "Guest card unconfirmed."} `
                : ""}
              Verify signed lease terms and locator credit before saving. Saving
              marks the linked client leased.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateCommission} className="space-y-4">
              {error ? (
                <StatusBanner variant="error">{error}</StatusBanner>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="c_client">Client</Label>
                  <Select
                    id="c_client"
                    disabled={!!origin}
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  >
                    <option value="">Unlinked / External</option>
                    {origin &&
                      !clients.some((c) => c.id === origin.client_id) && (
                        <option value={origin.client_id}>
                          {origin.client_name}
                        </option>
                      )}
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="c_property">Leased Community *</Label>
                  <Select
                    id="c_property"
                    disabled={!!origin}
                    required
                    value={propertyId}
                    onChange={(e) => {
                      setPropertyId(e.target.value);
                      applyPropertyDefaults(e.target.value, referralType);
                    }}
                  >
                    <option value="">Choose a community</option>
                    {origin && !source && (
                      <option value={origin.property_id}>
                        {origin.property_name}
                      </option>
                    )}
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.property_name} ({p.city})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="c_unit">Unit #</Label>
                  <Input
                    id="c_unit"
                    placeholder="412B"
                    value={unitNumber}
                    onChange={(e) => setUnitNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <Label htmlFor="c_rent">Monthly Rent ($)</Label>
                  <Input
                    id="c_rent"
                    min="1"
                    type="number"
                    required
                    value={monthlyRent}
                    onChange={(e) => setMonthlyRent(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_referral">Referral Type</Label>
                  <Select
                    id="c_referral"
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
                  <Label htmlFor="c_pct">Commission (%)</Label>
                  <Input
                    id="c_pct"
                    type="number"
                    step="0.01"
                    min="0"
                    max="200"
                    required
                    disabled={referralType === "FLAT"}
                    value={commissionPct}
                    onChange={(e) => setCommissionPct(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_bonus">Flat Fee / Bonus ($)</Label>
                  <Input
                    id="c_bonus"
                    min={referralType === "FLAT" ? 1 : 0}
                    required
                    type="number"
                    value={flatBonus}
                    onChange={(e) => setFlatBonus(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_split">Your share (%)</Label>
                  <Input
                    id="c_split"
                    required
                    step="0.01"
                    type="number"
                    min="0"
                    max="100"
                    value={brokerageSplit}
                    onChange={(e) => setBrokerageSplit(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <Label htmlFor="c_move_in">Move-In Date</Label>
                  <Input
                    id="c_move_in"
                    type="date"
                    value={moveInDate}
                    onChange={(e) => setMoveInDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_lease_end">
                    Lease End Date (Triggers 75d Renewal)
                  </Label>
                  <Input
                    id="c_lease_end"
                    type="date"
                    value={leaseEndDate}
                    onChange={(e) => setLeaseEndDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_term">Term (Months)</Label>
                  <Input
                    id="c_term"
                    type="number"
                    value={leaseTermMonths}
                    onChange={(e) => setLeaseTermMonths(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="payout">Payout days</Label>
                  <Input
                    id="payout"
                    type="number"
                    required
                    min={1}
                    max={365}
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_ap_email">Property Accounting Email</Label>
                  <Input
                    id="c_ap_email"
                    type="email"
                    placeholder="ap@managementco.com"
                    value={accountingEmail}
                    onChange={(e) => setAccountingEmail(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-brand-gray/45 p-4">
                <label
                  htmlFor="c_guest_card"
                  className="flex items-center gap-2.5 text-xs font-medium text-brand-charcoal cursor-pointer"
                >
                  <Checkbox
                    id="c_guest_card"
                    checked={guestCardConfirmed}
                    onChange={(e) => setGuestCardConfirmed(e.target.checked)}
                  />
                  Guest card &amp; locator attribution confirmed on lease
                  application
                </label>

                <div className="text-right text-xs">
                  <span className="text-muted-foreground block">
                    Calculated Payout
                  </span>
                  <strong className="text-sm text-brand-charcoal tabular-nums">
                    Gross {formatCurrency(liveMath.gross)} · Agent Net{" "}
                    <span className="text-emerald-700">
                      {formatCurrency(liveMath.net)}
                    </span>
                  </strong>
                </div>
              </div>

              <div>
                <Label htmlFor="c_notes">Invoicing / Verification Notes</Label>
                <Textarea
                  id="c_notes"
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
                  onClick={() =>
                    origin
                      ? router.push("/dashboard/tours")
                      : setShowForm(false)
                  }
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

      {/* Deals & Invoices List */}
      {commissions.length === 0 ? (
        <EmptyState
          icon={<DollarSign className="h-5 w-5" />}
          title="No leased deals logged yet"
          description={
            properties.length
              ? "Record signed leases to track payouts."
              : canEdit === true
                ? "Add a community before logging a lease. Demo properties are excluded."
                : "A community is required before logging a lease. Demo properties are excluded."
          }
          action={
            !showForm && properties.length > 0 ? (
              <Button onClick={() => setShowForm(true)}>
                <Plus className="h-4 w-4" />
                Log Leased Deal
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Deals and invoices ({visible.length})</CardTitle>
            <Select
              className="sm:w-56"
              aria-label="Filter commissions"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="ALL">All stages</option>
              {Object.entries(STATUS_LABELS).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </Select>
            {updateError && (
              <StatusBanner variant="error">{updateError}</StatusBanner>
            )}
            {!visible.length && <p>No deals in this view.</p>}
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {visible.map((c) => {
                const due = payoutDue(c);
                const prop = properties.find((p) => p.id === c.property_id);
                const payoutSpeed =
                  prop?.locator_notes?.payout_speed_rating &&
                  PAYOUT_SPEED_LABELS[prop.locator_notes.payout_speed_rating];

                return (
                  <div
                    key={c.id}
                    id={"deal-" + c.id}
                    className="scroll-mt-20 target:ring-2 target:ring-brand-blue rounded-xl border border-border bg-white p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-brand-blue-hover">
                          {c.invoice_number}
                        </span>
                        <span className="font-semibold text-brand-charcoal">
                          {c.property_name || "DFW Community"}
                        </span>
                        {c.unit_number ? (
                          <Badge variant="slate">Unit {c.unit_number}</Badge>
                        ) : null}
                        <Badge
                          variant={
                            c.status === "PAID"
                              ? "emerald"
                              : isOverdue(c) || c.status === "DISPUTED"
                                ? "red"
                                : c.status === "INVOICE_SENT"
                                  ? "blue"
                                  : "amber"
                          }
                        >
                          {isOverdue(c) ? "Overdue" : STATUS_LABELS[c.status]}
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
                      <p className="text-xs text-brand-slate">
                        Client:{" "}
                        <strong className="text-brand-charcoal">
                          {c.client_name || "External"}
                        </strong>{" "}
                        · Rent{" "}
                        <span className="tabular-nums">
                          {formatCurrency(c.monthly_rent)}/mo
                        </span>{" "}
                        · {c.referral_type}
                        {c.commission_pct ? ` (${c.commission_pct}%)` : ""} ·
                        Gross{" "}
                        <strong className="text-brand-charcoal tabular-nums">
                          {formatCurrency(c.gross_commission_amount)}
                        </strong>{" "}
                        → Your Net{" "}
                        <strong className="text-emerald-700 tabular-nums">
                          {formatCurrency(c.agent_net_amount)}
                        </strong>{" "}
                        ({c.brokerage_split_pct}% split)
                      </p>
                      <p className="type-supporting">
                        {c.move_in_date
                          ? `Move-in ${c.move_in_date}`
                          : "Move-in TBD"}
                        {c.lease_end_date
                          ? ` · Lease ends ${c.lease_end_date}`
                          : ""}
                        {c.invoice_sent_at
                          ? ` · Invoiced ${centralInput(c.invoice_sent_at).slice(0, 10)}`
                          : ""}
                      </p>
                      {c.status === "PAID" ? (
                        <p className="text-xs text-emerald-700">
                          Paid{" "}
                          {c.paid_at
                            ? centralInput(c.paid_at).slice(0, 10)
                            : ""}
                        </p>
                      ) : (
                        due && (
                          <p
                            className={
                              isOverdue(c)
                                ? "text-xs text-red-700"
                                : "text-xs text-brand-slate"
                            }
                          >
                            Expected {due} · {c.expected_payout_days} days from{" "}
                            {c.move_in_date ? "move-in" : "invoice"}
                          </p>
                        )
                      )}
                      <div className="flex flex-wrap gap-3 text-xs font-semibold text-brand-blue">
                        {c.tour_id && (
                          <a href={"/dashboard/tours#tour-" + c.tour_id}>
                            View tour
                          </a>
                        )}
                        <button
                          disabled={!!busy}
                          onClick={() =>
                            updateDeal(c.id, {
                              guest_card_confirmed: !c.guest_card_confirmed,
                            })
                          }
                        >
                          {c.guest_card_confirmed
                            ? "Undo verification"
                            : "Confirm locator credit"}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                        aria-label={`Update commission status for ${c.invoice_number}`}
                        className="w-44 h-9 text-xs"
                        value={c.status}
                        disabled={!!busy}
                        onChange={(e) =>
                          updateDeal(c.id, {
                            status: e.target.value as CommissionStatus,
                          })
                        }
                      >
                        {(Object.keys(STATUS_LABELS) as CommissionStatus[]).map(
                          (st) => (
                            <option key={st} value={st}>
                              {STATUS_LABELS[st]}
                            </option>
                          ),
                        )}
                      </Select>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Printable / Copyable Invoice Dialog */}
      <Dialog
        open={Boolean(invoiceTarget)}
        onClose={() => setInvoiceTarget(null)}
        maxWidthClass="max-w-xl"
        title={
          invoiceTarget
            ? `Commission Invoice · ${invoiceTarget.invoice_number}`
            : ""
        }
        description="Ready to print to PDF or paste into property accounting email"
        footer={
          invoiceTarget ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setInvoiceTarget(null)}
              >
                Close
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard.writeText(
                    buildInvoicePlainText(invoiceTarget),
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
              <Button type="button" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                Print / Save PDF
              </Button>
            </div>
          ) : null
        }
      >
        {invoiceTarget ? (
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-brand-gray/45 p-4 font-sans text-xs text-brand-charcoal leading-relaxed">
            {buildInvoicePlainText(invoiceTarget)}
          </pre>
        ) : null}
      </Dialog>
    </div>
  );
}
