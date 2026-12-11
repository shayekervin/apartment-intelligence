"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ArrowRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/primitives";
import { SkipToContentLink, StatusBanner } from "@/components/ui/workspace-primitives";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign-in failed.");
        setLoading(false);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Network error while signing in.");
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-brand-charcoal flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <SkipToContentLink />

      <main id="main-content" className="sm:mx-auto sm:w-full sm:max-w-md">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-brand-charcoal font-semibold text-lg mb-6"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-charcoal text-white">
            <Building2 className="h-5 w-5 text-brand-blue-subtle" />
          </span>
          <span>Apartment Intelligence</span>
        </Link>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Sign in to your Locator Workspace</CardTitle>
            <CardDescription>
              Access your private Dallas–Fort Worth client pipeline, property intelligence, and comparison reports.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error ? <StatusBanner variant="error">{error}</StatusBanner> : null}

              <div>
                <Label htmlFor="email">Work Email</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@dfwlocating.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <Label htmlFor="password" className="mb-0">
                    Password
                  </Label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-medium text-brand-blue-hover hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Signing in..." : "Sign in"}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>

            <div className="mt-6 pt-5 border-t border-border flex items-center justify-between text-sm text-brand-slate">
              <span>New independent locator?</span>
              <Link
                href="/signup"
                className="font-semibold text-brand-blue-hover hover:underline"
              >
                Create workspace
              </Link>
            </div>
          </CardContent>
        </Card>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-brand-blue" />
          Strict Row-Level Security isolates every locator&apos;s clients and searches.
        </p>
      </main>
    </div>
  );
}
