"use client";

import { GroundedValue } from "@/components/ui/grounded-value";
import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileSpreadsheet,
  ExternalLink,
  Copy,
  Check,
  Plus,
} from "lucide-react";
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
  VerificationBadge,
} from "@/components/ui/primitives";
import {
  EmptyState,
  PageHeader,
  StatusBanner,
} from "@/components/ui/workspace-primitives";
import { cn, formatDateShort } from "@/lib/utils";
import type {
  ClientRecord,
  ComparisonReportRecord,
  PropertyWithIntelligence,
} from "@/types/domain";

export function ComparisonsBuilder({
  initialComparisons,
  clients,
  properties,
  defaultClientId,
  defaultPropertyIds,
}: {
  initialComparisons: ComparisonReportRecord[];
  clients: ClientRecord[];
  properties: PropertyWithIntelligence[];
  defaultClientId?: string;
  defaultPropertyIds?: string[];
}) {
  const router = useRouter();
  const [comparisons, setComparisons] = useState(initialComparisons);
  const [clientId, setClientId] = useState(defaultClientId || "");
  const [title, setTitle] = useState(
    defaultClientId
      ? `DFW Apartment Shortlist — ${
          clients.find((c) => c.id === defaultClientId)?.full_name || "Client"
        }`
      : "Dallas–Fort Worth Apartment Shortlist"
  );
  const [summaryNote, setSummaryNote] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>(
    defaultPropertyIds && defaultPropertyIds.length > 0
      ? defaultPropertyIds
      : properties.slice(0, 2).map((p) => p.id)
  );
  const [agentNotes, setAgentNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleProperty(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleCreateReport(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (selectedIds.length === 0) {
      setError("Select at least one apartment community.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId || null,
          title,
          summary_note: summaryNote || null,
          status: "SHARED",
          properties: selectedIds.map((id) => ({
            property_id: id,
            agent_notes: agentNotes[id] || null,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create comparison report.");
      } else if (data.comparison) {
        setComparisons((prev) => [data.comparison, ...prev]);
        setSummaryNote("");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  function copyShareUrl(token: string) {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/comparisons/${token}`
        : `/comparisons/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shareable Apartment Comparison Reports"
        description="Generate mobile-friendly client reports with verified rate disclosures, source links, and your personal locator notes."
      />

      <Card className="border-brand-blue-border">
        <CardHeader>
          <CardTitle>Create New Comparison Report</CardTitle>
          <CardDescription>
            Uses unguessable 192-bit cryptographic share tokens and strictly discloses verification status without inventing fees.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateReport} className="space-y-4">
            {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="comp_title">Report Title *</Label>
                <Input
                  id="comp_title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="comp_client">
                  Prepared For Client (Optional)
                </Label>
                <Select
                  id="comp_client"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">General shortlist link</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div>
              <Label htmlFor="comp_summary">
                Personal Locator Intro Note (Optional)
              </Label>
              <Textarea
                id="comp_summary"
                rows={2}
                placeholder="Here are my top picks near your Downtown Dallas commute — let me know which 2-3 you want to tour!"
                value={summaryNote}
                onChange={(e) => setSummaryNote(e.target.value)}
              />
            </div>

            <div>
              <Label>
                Select Communities ({selectedIds.length} selected) &amp; Add Personal Notes
              </Label>
              <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
                {properties.map((p) => {
                  const isSelected = selectedIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "rounded-xl border p-3.5 transition-colors",
                        isSelected
                          ? "border-brand-blue bg-brand-blue-subtle/50"
                          : "border-border bg-white"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <Checkbox
                            checked={isSelected}
                            onChange={() => toggleProperty(p.id)}
                            className="mt-1"
                          />
                          <div>
                            <span className="text-sm font-semibold text-brand-charcoal block">
                              {p.property_name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {p.neighborhood ? `${p.neighborhood}, ` : ""}
                              {p.city} · {" "}
                              <GroundedValue value={p.min_rent} verifiedAt={getAuthoritativeVerificationDate(p.sources)} />
                            </span>
                          </div>
                        </label>
                        <VerificationBadge
                          status={p.effective_verification_status}
                        />
                      </div>

                      {isSelected ? (
                        <div className="mt-2.5">
                          <Input
                            aria-label={`Locator note for ${p.property_name}`}
                            className="h-8 text-xs bg-white"
                            placeholder="Add your personal locator note for this community..."
                            value={agentNotes[p.id] || ""}
                            onChange={(e) =>
                              setAgentNotes((prev) => ({
                                ...prev,
                                [p.id]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                <Plus className="h-4 w-4" />
                {saving ? "Generating Report..." : "Generate Shareable Report"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Existing Reports */}
      <div className="space-y-4">
        <h2 className="type-section-heading">
          Published &amp; Saved Reports ({comparisons.length})
        </h2>
        {comparisons.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet className="h-5 w-5" />}
            title="No comparison reports created yet"
            description="Select communities above to generate your first shareable client comparison report."
          />
        ) : (
          comparisons.map((comp) => (
            <Card key={comp.id}>
              <CardContent className="p-5 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-brand-charcoal">
                        {comp.title}
                      </h3>
                      <Badge variant="blue">{comp.status}</Badge>
                      <Badge variant="slate">
                        {comp.items.length}{" "}
                        {comp.items.length === 1 ? "property" : "properties"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {comp.client_name
                        ? `Prepared for ${comp.client_name} · `
                        : ""}
                      Created {formatDateShort(comp.created_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => copyShareUrl(comp.share_token)}
                    >
                      {copiedToken === comp.share_token ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                          Copied Link
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Share Link
                        </>
                      )}
                    </Button>
                    <Link
                      href={`/comparisons/${comp.share_token}`}
                      target="_blank"
                      className={buttonVariants({
                        variant: "default",
                        size: "sm",
                      })}
                    >
                      Open Public Report
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                {comp.items.some(
                  (it) => it.renter_reaction || it.renter_comment
                ) ? (
                  <div className="border-t border-border pt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {comp.items
                      .filter((it) => it.renter_reaction || it.renter_comment)
                      .map((it) => (
                        <div
                          key={it.id}
                          className="rounded-lg border border-border bg-brand-gray-canvas px-3 py-2 text-xs flex items-start justify-between gap-2"
                        >
                          <div>
                            <p className="font-semibold text-brand-charcoal">
                              {it.property.property_name}
                            </p>
                            {it.renter_comment ? (
                              <p className="text-brand-slate mt-0.5">
                                &ldquo;{it.renter_comment}&rdquo;
                              </p>
                            ) : null}
                          </div>
                          {it.renter_reaction ? (
                            <Badge
                              variant={
                                it.renter_reaction === "LOVE"
                                  ? "emerald"
                                  : it.renter_reaction === "LIKE"
                                  ? "blue"
                                  : "slate"
                              }
                            >
                              {it.renter_reaction}
                            </Badge>
                          ) : null}
                        </div>
                      ))}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
