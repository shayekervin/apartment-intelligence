"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, Users, ArrowRight, Archive } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { formatCurrency, formatDateShort } from "@/lib/utils";
import { CLIENT_STATUSES, type ClientRecord } from "@/types/domain";

export function ClientsManager({
  initialClients,
}: {
  initialClients: ClientRecord[];
}) {
  const router = useRouter();
  const [clients, setClients] = useState<ClientRecord[]>(initialClients);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState("New Lead");
  const [moveInDate, setMoveInDate] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [bedrooms, setBedrooms] = useState("1");
  const [locations, setLocations] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return clients.filter((c) => {
      if (!showArchived && c.is_archived) return false;
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        const hay = `${c.full_name} ${c.email || ""} ${c.phone || ""} ${(
          c.preferred_locations || []
        ).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clients, query, statusFilter, showArchived]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName,
          email: email || null,
          phone: phone || null,
          status,
          move_in_date: moveInDate || null,
          budget_max: budgetMax ? Number(budgetMax) : null,
          bedroom_count: bedrooms ? Number(bedrooms) : null,
          preferred_locations: locations
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          notes: notes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create client.");
        setSaving(false);
        return;
      }
      setClients((prev) => [data.client, ...prev]);
      setFullName("");
      setEmail("");
      setPhone("");
      setMoveInDate("");
      setBudgetMax("");
      setLocations("");
      setNotes("");
      setShowCreate(false);
      router.refresh();
    } catch {
      setError("Network error while creating client.");
    } finally {
      setSaving(false);
    }
  }

  function statusBadgeVariant(clientStatus: string) {
    if (clientStatus === "Leased") return "emerald" as const;
    if (clientStatus === "Tour Scheduled" || clientStatus === "Shortlist Sent") {
      return "blue" as const;
    }
    if (clientStatus === "Applied") return "amber" as const;
    return "default" as const;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Client CRM"
        description="Manage active renters, housing preferences, apartment shortlists, and lease statuses."
        actions={
          <Button onClick={() => setShowCreate((v) => !v)}>
            <Plus className="h-4 w-4" />
            {showCreate ? "Close Form" : "Add Client"}
          </Button>
        }
      />

      {showCreate ? (
        <Card className="border-brand-blue-border">
          <CardHeader>
            <CardTitle>Create New Client Record</CardTitle>
            <CardDescription>
              Initializes both a CRM client record and linked structured renter preferences.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="c_name">Full Name *</Label>
                  <Input
                    id="c_name"
                    required
                    placeholder="Maya Patel"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_email">Email</Label>
                  <Input
                    id="c_email"
                    type="email"
                    placeholder="maya@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_phone">Phone</Label>
                  <Input
                    id="c_phone"
                    placeholder="(214) 555-0144"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <Label htmlFor="c_status">Pipeline Status</Label>
                  <Select
                    id="c_status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    {CLIENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="c_budget">Max Budget ($/mo)</Label>
                  <Input
                    id="c_budget"
                    type="number"
                    min={0}
                    placeholder="1650"
                    value={budgetMax}
                    onChange={(e) => setBudgetMax(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="c_beds">Bedrooms</Label>
                  <Select
                    id="c_beds"
                    value={bedrooms}
                    onChange={(e) => setBedrooms(e.target.value)}
                  >
                    <option value="0">Studio</option>
                    <option value="1">1 Bedroom</option>
                    <option value="2">2 Bedrooms</option>
                    <option value="3">3+ Bedrooms</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="c_movein">Target Move-In</Label>
                  <Input
                    id="c_movein"
                    placeholder="February 2027"
                    value={moveInDate}
                    onChange={(e) => setMoveInDate(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="c_locs">
                  Preferred DFW Areas (comma-separated)
                </Label>
                <Input
                  id="c_locs"
                  placeholder="Uptown, Deep Ellum, Bishop Arts"
                  value={locations}
                  onChange={(e) => setLocations(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="c_notes">Initial Intake Notes</Label>
                <Textarea
                  id="c_notes"
                  placeholder="Works downtown, needs covered parking and gym..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreate(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Create Client"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 md:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              id="c_search"
              aria-label="Search clients"
              className="pl-9"
              placeholder="Search name, email, phone, or DFW neighborhood..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Select
              id="c_filter_status"
              className="w-full sm:w-44"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              <option value="ALL">All Statuses</option>
              {CLIENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-brand-slate cursor-pointer">
              <Checkbox
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <Archive className="h-3.5 w-3.5 text-muted-foreground" />
              Show archived
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Client Table (Desktop/Tablet) & Stacked Cards (Mobile) */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No clients match your view"
          description="Add a client manually above or share your Renter Concierge link so conversational intakes create client profiles automatically."
          action={
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4" />
              Add First Client
            </Button>
          }
        />
      ) : (
        <>
          {/* Mobile Client Cards */}
          <div className="space-y-3 md:hidden">
            {filtered.map((c) => (
              <Card key={c.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/dashboard/clients/${c.id}`}
                        className="text-base font-semibold text-brand-charcoal hover:text-brand-blue hover:underline block truncate"
                      >
                        {c.full_name}
                      </Link>
                      <p className="text-xs text-muted-foreground truncate">
                        {[c.email, c.phone].filter(Boolean).join(" · ") ||
                          "No contact info"}
                      </p>
                    </div>
                    <Badge variant={statusBadgeVariant(c.status)} className="shrink-0">
                      {c.status}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 rounded-lg bg-brand-gray-canvas p-3 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Budget &amp; Layout</dt>
                      <dd className="font-medium text-brand-charcoal tabular-nums">
                        {c.budget_max
                          ? `Up to ${formatCurrency(c.budget_max)}/mo`
                          : "Budget TBD"}{" "}
                        ·{" "}
                        {c.bedroom_count !== null
                          ? c.bedroom_count === 0
                            ? "Studio"
                            : `${c.bedroom_count} BR`
                          : "Beds TBD"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Move-In</dt>
                      <dd className="font-medium text-brand-charcoal">
                        {c.move_in_date || formatDateShort(c.created_at)}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Target Areas</dt>
                      <dd className="font-medium text-brand-charcoal">
                        {c.preferred_locations?.length > 0
                          ? c.preferred_locations.slice(0, 3).join(", ")
                          : "Open DFW"}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex items-center justify-between pt-1">
                    {c.is_archived ? (
                      <Badge variant="slate">Archived</Badge>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        Updated {formatDateShort(c.updated_at)}
                      </span>
                    )}
                    <Link
                      href={`/dashboard/clients/${c.id}`}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      Open Profile
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop & Tablet Table */}
          <div className="hidden md:block overflow-hidden rounded-xl border border-border bg-white shadow-subtle">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border text-sm">
                <thead className="bg-brand-gray-canvas text-left text-xs font-semibold text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3.5">Client</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5">Budget &amp; Layout</th>
                    <th className="px-5 py-3.5">Target Areas</th>
                    <th className="px-5 py-3.5">Move-In</th>
                    <th className="px-5 py-3.5 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filtered.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-brand-gray-canvas/60 transition-colors"
                    >
                      <td className="px-5 py-4">
                        <div className="font-semibold text-brand-charcoal flex items-center gap-2">
                          <Link
                            href={`/dashboard/clients/${c.id}`}
                            className="hover:text-brand-blue hover:underline"
                          >
                            {c.full_name}
                          </Link>
                          {c.is_archived ? (
                            <Badge variant="slate">Archived</Badge>
                          ) : null}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {[c.email, c.phone].filter(Boolean).join(" · ") ||
                            "No contact info"}
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <Badge variant={statusBadgeVariant(c.status)}>
                          {c.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-4 tabular-nums text-brand-charcoal">
                        <div>
                          {c.budget_max
                            ? `Up to ${formatCurrency(c.budget_max)}/mo`
                            : "Budget TBD"}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {c.bedroom_count !== null
                            ? `${
                                c.bedroom_count === 0
                                  ? "Studio"
                                  : `${c.bedroom_count} BR`
                              }`
                            : "Beds TBD"}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-brand-slate">
                        {c.preferred_locations?.length > 0
                          ? c.preferred_locations.slice(0, 3).join(", ")
                          : "Open DFW"}
                      </td>
                      <td className="px-5 py-4 text-brand-slate">
                        {c.move_in_date || formatDateShort(c.created_at)}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Link
                          href={`/dashboard/clients/${c.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue-hover hover:underline"
                        >
                          Open
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
