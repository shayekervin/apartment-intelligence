"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, CheckCircle2, AlertCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Textarea } from "@/components/ui/primitives";
import { PageHeader, StatusBanner } from "@/components/ui/workspace-primitives";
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
    resendConfigured?: boolean;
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
      <PageHeader
        title="Workspace & Branding Settings"
        description="Configure your public Renter Concierge branding and inspect external service connections."
      />

      <Card>
        <CardHeader>
          <CardTitle>Locator Profile &amp; Public Concierge Branding</CardTitle>
          <CardDescription>
            Displayed on your public intake page (<code>/search/{agentSlug}</code>) and shared comparison reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            {error ? (
              <StatusBanner variant="error">{error}</StatusBanner>
            ) : null}
            {status ? (
              <StatusBanner variant="success">{status}</StatusBanner>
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
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex flex-1 items-center rounded-lg border border-input bg-brand-gray/45 px-3 transition-colors focus-within:ring-2 focus-within:ring-brand-blue/25 focus-within:border-brand-blue">
                  <span className="text-xs text-muted-foreground">/search/</span>
                  <input
                    id="s_slug"
                    className="h-10 w-full bg-transparent px-1 text-sm text-brand-charcoal focus:outline-none"
                    value={agentSlug}
                    onChange={(e) => setAgentSlug(slugify(e.target.value))}
                  />
                </div>
                <Link
                  href={`/search/${agentSlug}`}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline" })}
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

            <div className="pt-4 border-t border-border space-y-4">
              <div>
                <p className="text-sm font-semibold text-brand-charcoal">
                  Texas Real Estate Commission (TREC) Compliance Disclosures
                </p>
                <p className="type-supporting mt-0.5">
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
          <CardTitle>Infrastructure &amp; Integration Status</CardTitle>
          <CardDescription>
            Live status of configured environment credentials (never fabricated).
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border text-sm">
          <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="font-semibold text-brand-charcoal">
                PostgreSQL &amp; Row-Level Security
              </p>
              <p className="type-supporting mt-0.5">
                {integrations.databaseMode === "supabase-cloud"
                  ? "Connected to hosted Supabase PostgreSQL + Supabase Auth."
                  : "Running embedded persistent PostgreSQL (./.data/pglite) executing supabase/migrations/*.sql with enforced auth.uid() RLS. Set NEXT_PUBLIC_SUPABASE_URL & NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local for cloud Supabase."}
              </p>
            </div>
            <Badge variant="blue" className="self-start sm:self-center shrink-0">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {integrations.databaseMode === "supabase-cloud"
                ? "Supabase Cloud"
                : "Embedded PG + RLS"}
            </Badge>
          </div>

          <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="font-semibold text-brand-charcoal">
                OpenAI Structured Locator Engine
              </p>
              <p className="type-supporting mt-0.5">
                {integrations.openaiConfigured
                  ? "OPENAI_API_KEY configured — live structured JSON extraction & trade-off explanations active."
                  : "OPENAI_API_KEY not set — operating in Deterministic Fallback Mode grounded strictly in PostgreSQL property records. Add OPENAI_API_KEY in .env.local to enable live OpenAI model inference."}
              </p>
            </div>
            <Badge
              variant={integrations.openaiConfigured ? "blue" : "amber"}
              className="self-start sm:self-center shrink-0"
            >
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

          <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="font-semibold text-brand-charcoal">
                Google Maps Platform
              </p>
              <p className="type-supporting mt-0.5">
                {integrations.googleMapsConfigured
                  ? "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY active for interactive map embeds."
                  : "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY not set — displaying verified coordinates & external map links."}
              </p>
            </div>
            <Badge
              variant={integrations.googleMapsConfigured ? "blue" : "slate"}
              className="self-start sm:self-center shrink-0"
            >
              {integrations.googleMapsConfigured ? "Connected" : "Optional Setup"}
            </Badge>
          </div>

          <div className="py-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="font-semibold text-brand-charcoal">
                Transactional Email (Resend)
              </p>
              <p className="type-supporting mt-0.5">
                {integrations.resendConfigured
                  ? "RESEND_API_KEY configured — automated post-inquiry confirmation emails are sent to consenting renters."
                  : "RESEND_API_KEY not set — renters see the full on-page confirmation timeline and guides, and lead capture saves normally without sending email."}
              </p>
            </div>
            <Badge
              variant={integrations.resendConfigured ? "blue" : "slate"}
              className="self-start sm:self-center shrink-0"
            >
              {integrations.resendConfigured ? "Connected" : "Optional Setup"}
            </Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
