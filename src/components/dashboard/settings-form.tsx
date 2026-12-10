"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Textarea } from "@/components/ui/primitives";
import { slugify } from "@/lib/utils";
import type { AgentProfile } from "@/types/domain";

export function SettingsForm({
  profile,
  integrations,
}: {
  profile: AgentProfile;
  integrations: {
    databaseMode: "supabase-cloud" | "embedded-pglite-rls";
    openaiConfigured: boolean;
    googleMapsConfigured: boolean;
  };
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(profile.full_name);
  const [businessName, setBusinessName] = useState(profile.business_name || "");
  const [phone, setPhone] = useState(profile.phone || "");
  const [agentSlug, setAgentSlug] = useState(profile.agent_slug);
  const [marketFocus, setMarketFocus] = useState(profile.market_focus);
  const [bio, setBio] = useState(profile.bio || "");
  const [trecLicenseNumber, setTrecLicenseNumber] = useState(
    profile.trec_license_number || ""
  );
  const [sponsoringBrokerName, setSponsoringBrokerName] = useState(
    profile.sponsoring_broker_name || ""
  );
  const [iabsUrl, setIabsUrl] = useState(profile.iabs_url || "");
  const [consumerProtectionUrl, setConsumerProtectionUrl] = useState(
    profile.consumer_protection_url ||
      "https://www.trec.texas.gov/sites/default/files/pdf-forms/CN%201-5_0.pdf"
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          businessName: businessName || null,
          phone: phone || null,
          agentSlug,
          marketFocus,
          bio: bio || null,
          trecLicenseNumber: trecLicenseNumber || null,
          sponsoringBrokerName: sponsoringBrokerName || null,
          iabsUrl: iabsUrl || "",
          consumerProtectionUrl: consumerProtectionUrl || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update profile.");
      } else {
        setAgentSlug(data.profile.agent_slug);
        setStatus("Settings saved.");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Workspace & Branding Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure your public Renter Concierge branding and inspect external service connections.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Locator Profile & Public Concierge Branding</CardTitle>
          <CardDescription>
            Displayed on your public intake page (<code>/search/{agentSlug}</code>) and shared comparison reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {error}
              </div>
            ) : null}
            {status ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                {status}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="s_name">Full Name *</Label>
                <Input
                  id="s_name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="s_biz">Business / Team Name</Label>
                <Input
                  id="s_biz"
                  placeholder="Lone Star Apartment Locators"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="s_phone">Public Contact Phone</Label>
                <Input
                  id="s_phone"
                  placeholder="(214) 555-0199"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="s_market">Primary Market</Label>
                <Input
                  id="s_market"
                  value={marketFocus}
                  onChange={(e) => setMarketFocus(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="s_slug">Public Renter Concierge URL Slug</Label>
              <div className="flex items-center gap-2">
                <div className="flex flex-1 items-center rounded-lg border border-slate-300 bg-slate-50 px-3">
                  <span className="text-xs text-slate-500">/search/</span>
                  <input
                    id="s_slug"
                    className="h-10 w-full bg-transparent px-1 text-sm text-slate-900 focus:outline-none"
                    value={agentSlug}
                    onChange={(e) => setAgentSlug(slugify(e.target.value))}
                  />
                </div>
                <Link
                  href={`/search/${agentSlug}`}
                  target="_blank"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            <div>
              <Label htmlFor="s_bio">Renter Welcome Bio</Label>
              <Textarea
                id="s_bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Tell renters how your free DFW locating service works..."
              />
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Texas Real Estate Commission (TREC) Compliance Disclosures
                </p>
                <p className="text-xs text-slate-500">
                  Automatically displayed in the footer of your public Renter Concierge and shared Comparison Reports.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="s_trec">TREC License Number</Label>
                  <Input
                    id="s_trec"
                    placeholder="e.g. 0789123"
                    value={trecLicenseNumber}
                    onChange={(e) => setTrecLicenseNumber(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="s_broker">Sponsoring Broker Name</Label>
                  <Input
                    id="s_broker"
                    placeholder="e.g. Lone Star Realty Group LLC"
                    value={sponsoringBrokerName}
                    onChange={(e) => setSponsoringBrokerName(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="s_iabs">TREC IABS Form URL (PDF / Hosted Link)</Label>
                  <Input
                    id="s_iabs"
                    type="url"
                    placeholder="https://example.com/your-signed-iabs.pdf"
                    value={iabsUrl}
                    onChange={(e) => setIabsUrl(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="s_cpn">TREC Consumer Protection Notice URL</Label>
                  <Input
                    id="s_cpn"
                    type="url"
                    value={consumerProtectionUrl}
                    onChange={(e) => setConsumerProtectionUrl(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Branding Settings"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Infrastructure & Integration Status</CardTitle>
          <CardDescription>
            Live status of configured environment credentials (never fabricated).
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-slate-100 text-sm">
          <div className="py-3 first:pt-0 flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-slate-900">PostgreSQL & Row-Level Security</p>
              <p className="text-xs text-slate-500">
                {integrations.databaseMode === "supabase-cloud"
                  ? "Connected to hosted Supabase PostgreSQL + Supabase Auth."
                  : "Running embedded persistent PostgreSQL (./.data/pglite) executing supabase/migrations/*.sql with enforced auth.uid() RLS. Set NEXT_PUBLIC_SUPABASE_URL & NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local for cloud Supabase."}
              </p>
            </div>
            <Badge variant="teal">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {integrations.databaseMode === "supabase-cloud"
                ? "Supabase Cloud"
                : "Embedded PG + RLS"}
            </Badge>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-slate-900">OpenAI Structured Locator Engine</p>
              <p className="text-xs text-slate-500">
                {integrations.openaiConfigured
                  ? "OPENAI_API_KEY configured — live structured JSON extraction & trade-off explanations active."
                  : "OPENAI_API_KEY not set — operating in Deterministic Fallback Mode grounded strictly in PostgreSQL property records. Add OPENAI_API_KEY in .env.local to enable live OpenAI model inference."}
              </p>
            </div>
            <Badge variant={integrations.openaiConfigured ? "teal" : "amber"}>
              {integrations.openaiConfigured ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Live OpenAI
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5" />
                  Deterministic Fallback
                </>
              )}
            </Badge>
          </div>

          <div className="py-3 last:pb-0 flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-slate-900">Google Maps Platform</p>
              <p className="text-xs text-slate-500">
                {integrations.googleMapsConfigured
                  ? "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY active for interactive map embeds."
                  : "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY not set — displaying verified coordinates & external map links."}
              </p>
            </div>
            <Badge variant={integrations.googleMapsConfigured ? "teal" : "slate"}>
              {integrations.googleMapsConfigured ? "Connected" : "Optional Setup"}
            </Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
