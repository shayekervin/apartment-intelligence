"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/primitives";
import { slugify } from "@/lib/utils";

export default function SignupPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [agentSlug, setAgentSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmationNotice, setConfirmationNotice] = useState<string | null>(
    null
  );
  const [loading, setLoading] = useState(false);

  function handleNameChange(val: string) {
    setFullName(val);
    if (!slugTouched) {
      setAgentSlug(slugify(val));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          businessName,
          email,
          phone,
          agentSlug,
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create workspace.");
        setLoading(false);
        return;
      }
      if (data.requiresEmailConfirmation) {
        setConfirmationNotice(
          `Account created! Your public Renter Concierge page (/search/${
            data.profile?.agent_slug || agentSlug
          }) is already live. Check ${email} for your Supabase confirmation link, then sign in.`
        );
        setLoading(false);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Network error while creating workspace.");
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-lg">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-slate-900 font-semibold text-lg mb-6"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-800 text-white">
            <Building2 className="h-5 w-5" />
          </span>
          <span>Apartment Intelligence</span>
        </Link>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Create your Independent Locator Workspace</CardTitle>
            <CardDescription>
              Launch your private CRM, DFW property verification desk, and public AI Renter Concierge link in under a minute.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {confirmationNotice ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900 space-y-2">
                  <p>{confirmationNotice}</p>
                  <Link
                    href="/login"
                    className="inline-block font-semibold text-teal-800 underline"
                  >
                    Proceed to Sign In →
                  </Link>
                </div>
              ) : null}
              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                >
                  {error}
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="fullName">Full Name *</Label>
                  <Input
                    id="fullName"
                    required
                    placeholder="Jordan Ellis"
                    value={fullName}
                    onChange={(e) => handleNameChange(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="businessName">Brand / Brokerage Name</Label>
                  <Input
                    id="businessName"
                    placeholder="Ellis DFW Locating"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="email">Work Email *</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="jordan@ellisdfw.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="phone">Direct Phone</Label>
                  <Input
                    id="phone"
                    type="tel"
                    placeholder="(214) 555-0199"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="agentSlug">Your Renter Concierge Link Slug</Label>
                <div className="flex items-center rounded-lg border border-slate-300 bg-slate-50 px-3">
                  <span className="text-xs text-slate-500 select-none shrink-0">
                    /search/
                  </span>
                  <input
                    id="agentSlug"
                    className="h-10 w-full bg-transparent px-1.5 text-sm text-slate-900 focus:outline-none"
                    placeholder="jordan-ellis"
                    value={agentSlug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setAgentSlug(slugify(e.target.value));
                    }}
                  />
                </div>
                <p className="mt-1 text-xs text-slate-500 flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-teal-700" />
                  Share this link on Instagram, TikTok, or text so renters can start conversational intake 24/7.
                </p>
              </div>

              <div>
                <Label htmlFor="password">Password (8+ characters) *</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="Create a strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Launching Workspace..." : "Create Locator Account"}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between text-sm text-slate-600">
              <span>Already have an account?</span>
              <Link href="/login" className="font-semibold text-teal-800 hover:underline">
                Sign in
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
