"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createBrowserClient } from "@supabase/ssr";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/primitives";
import { StatusBanner } from "@/components/ui/workspace-primitives";
import { newPasswordSchema } from "@/lib/validations/schemas";

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = useRef<string | null>(null);
  const initialization = useRef<Promise<boolean> | null>(null);
  const supabase = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    return url && key ? createBrowserClient(url, key, {
      isSingleton: false, auth: { detectSessionInUrl: false },
    }) : null;
  }, []);

  useEffect(() => {
    let active = true;
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (active && event === "PASSWORD_RECOVERY" && session) { setReady(true); setError(null); }
    }).data.subscription;
    if (!initialization.current) {
      const url = new URL(window.location.href);
      const hash = new URLSearchParams(url.hash.slice(1));
      // Fragments keep local tokens out of request URLs and access logs.
      token.current = hash.get("token");
      window.history.replaceState(null, "", url.pathname);
      initialization.current = (async () => {
        if (!supabase) return /^[a-f0-9]{64}$/.test(token.current || "");
        const code = url.searchParams.get("code");
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          return !error && Boolean(data.session);
        }
        if (hash.get("type") === "recovery" && hash.get("access_token") && hash.get("refresh_token")) {
          const { data, error } = await supabase.auth.setSession({
            access_token: hash.get("access_token")!, refresh_token: hash.get("refresh_token")!,
          });
          return !error && Boolean(data.session);
        }
        return false;
      })();
    }
    initialization.current.then(valid => {
      if (!active) return;
      if (valid) setReady(true);
      else setError("This reset link is invalid or expired. Request a new link.");
    }).catch(() => { if (active) setError("Unable to verify this reset link. Request a new link."); });
    return () => { active = false; subscription?.unsubscribe(); };
  }, [supabase]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    const parsed = newPasswordSchema.safeParse(password);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    if (password !== confirmation) { setError("Passwords must match."); return; }
    setBusy(true); setError(null);
    try {
      if (supabase) {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw new Error();
        await supabase.auth.signOut();
      } else {
        const response = await fetch("/api/auth/reset-password", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: token.current, password }),
        });
        if (!response.ok) throw new Error();
      }
      token.current = null; setPassword(""); setConfirmation(""); setReady(false); setDone(true);
    } catch { setError("Unable to reset password. The link may have expired or been used. Request a new link."); }
    finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-background px-4 py-12 flex justify-center items-center">
    <Card className="w-full max-w-md"><CardHeader><CardTitle>Set a new password</CardTitle></CardHeader>
      <CardContent>
        {done ? <div className="space-y-4"><StatusBanner variant="success">Your password has been updated.</StatusBanner><Link href="/login">Sign in</Link></div> :
          <form onSubmit={submit} className="space-y-4">
            {error && <StatusBanner variant="error">{error}</StatusBanner>}
            <div><Label htmlFor="password">New password</Label><Input id="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} disabled={!ready || busy} /></div>
            <div><Label htmlFor="confirmation">Confirm new password</Label><Input id="confirmation" type="password" autoComplete="new-password" required value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={!ready || busy} /></div>
            <Button type="submit" disabled={!ready || busy}>{busy ? "Updating…" : "Update password"}</Button>
            <p><Link href="/forgot-password">Request a new reset link</Link></p>
          </form>}
      </CardContent>
    </Card>
  </main>;
}
