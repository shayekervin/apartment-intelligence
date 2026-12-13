"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, ArrowRight, Menu, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { SkipToContentLink } from "@/components/ui/workspace-primitives";
import { cn } from "@/lib/utils";

const PUBLIC_LINKS = [
  { href: "/communities", label: "Communities" },
  { href: "/how-it-works", label: "How It Works" },
  { href: "/for-locators", label: "For Locators" },
  { href: "/guides/move-in-checklist", label: "Renter Guides" },
];

export function PublicSiteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-screen flex flex-col bg-background text-brand-charcoal">
      <SkipToContentLink />

      <header className="border-b border-border bg-white/95 backdrop-blur sticky top-0 z-20">
        <div className="mx-auto max-w-6xl px-4 py-3.5 sm:px-6 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-charcoal text-white">
              <Building2 className="h-5 w-5 text-brand-blue-subtle" />
            </span>
            <span className="text-base font-semibold tracking-tight text-brand-charcoal">
              Apartment Intelligence
            </span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-7 text-sm font-medium text-brand-slate"
          >
            {PUBLIC_LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "transition-colors hover:text-brand-charcoal",
                    active ? "text-brand-blue font-semibold" : ""
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden lg:flex items-center gap-3">
            <Link
              href="/login"
              className="px-2 py-1.5 text-sm font-medium text-brand-slate hover:text-brand-charcoal transition-colors"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              Launch Workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="flex lg:hidden items-center gap-2">
            <Link
              href="/signup"
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              Launch
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "Close menu" : "Open navigation menu"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-white text-brand-charcoal hover:bg-brand-gray"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <div className="lg:hidden border-t border-border bg-white px-4 py-4 space-y-2 shadow-elevated">
            <nav aria-label="Mobile navigation" className="space-y-1">
              {PUBLIC_LINKS.map((link) => {
                const active = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={cn(
                      "block rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-brand-blue-subtle text-brand-blue-hover"
                        : "text-brand-charcoal hover:bg-brand-gray"
                    )}
                  >
                    {link.label}
                  </Link>
                );
              })}
              <Link
                href="/login"
                className="block rounded-lg px-3 py-2.5 text-sm font-medium text-brand-charcoal hover:bg-brand-gray"
              >
                Sign in to Locator Workspace
              </Link>
            </nav>
            <div className="pt-2 border-t border-border">
              <Link
                href="/signup"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "w-full justify-center"
                )}
              >
                Launch Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        ) : null}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-border bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between text-xs text-muted-foreground">
          <div>
            <p className="font-semibold text-brand-charcoal">
              Project Apartment Intelligence — Dallas–Fort Worth
            </p>
            <p className="mt-0.5">
              AI-assisted apartment locating grounded strictly in verified property records. Equal Housing Opportunity.
            </p>
          </div>
          <div className="flex flex-wrap gap-5">
            <Link href="/how-it-works" className="hover:text-brand-charcoal">
              How It Works
            </Link>
            <Link href="/for-locators" className="hover:text-brand-charcoal">
              For Locators
            </Link>
            <Link href="/privacy" className="hover:text-brand-charcoal">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:text-brand-charcoal">
              Terms of Service
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
