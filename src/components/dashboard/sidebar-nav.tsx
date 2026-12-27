"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Database,
  Building2,
  LayoutDashboard,
  Inbox,
  Users,
  Sparkles,
  Building,
  FileSpreadsheet,
  CalendarClock,
  CheckSquare,
  DollarSign,
  Settings,
  ExternalLink,
  Copy,
  Check,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LocatorAiAssistant } from "@/components/dashboard/locator-ai-assistant";
import type { AgentProfile, ClientRecord } from "@/types/domain";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Workspace",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
    ],
  },
  {
    title: "Client Pipeline",
    items: [
      { href: "/dashboard/leads", label: "Inbound Leads", icon: Inbox },
      { href: "/dashboard/clients", label: "Clients", icon: Users },
      { href: "/dashboard/tasks", label: "Follow-up Tasks", icon: CheckSquare },
    ],
  },
  {
    title: "Intelligence & Matching",
    items: [
      { href: "/dashboard/search", label: "AI Apartment Search", icon: Sparkles },
      { href: "/dashboard/properties", label: "Properties", icon: Building },
      { href: "/dashboard/coverage", label: "Data coverage", icon: Database },
      { href: "/dashboard/comparisons", label: "Comparisons", icon: FileSpreadsheet },
    ],
  },
  {
    title: "Operations & Revenue",
    items: [
      { href: "/dashboard/tours", label: "Tours", icon: CalendarClock },
      { href: "/dashboard/commissions", label: "Commissions", icon: DollarSign },
    ],
  },
  {
    title: "System",
    items: [{ href: "/dashboard/settings", label: "Settings", icon: Settings }],
  },
];

const MOBILE_QUICK_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/dashboard/clients", label: "Clients", icon: Users },
  { href: "/dashboard/search", label: "AI Search", icon: Sparkles },
  { href: "/dashboard/tours", label: "Tours", icon: CalendarClock },
];

export function DashboardSidebar({
  profile,
  clients = [],
  admin = false,
}: {
  profile: AgentProfile;
  clients?: ClientRecord[];
  admin?: boolean;
}) {
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  const conciergePath = `/search/${profile.agent_slug}`;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAssistantOpen((prev) => !prev);
      } else if (e.key === "Escape" && mobileOpen) {
        setMobileOpen(false);
      }
    }
    function recheckSession(event: PageTransitionEvent) {
      // A restored dashboard may belong to a previously signed-in locator.
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pageshow", recheckSession);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pageshow", recheckSession);
    };
  }, [mobileOpen]);

  async function handleCopyConciergeLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin + conciergePath);
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    } catch {
      setCopyState("manual");
    }
  }

  async function handleSignOut() {
    setSignOutError(false);
    setSigningOut(true);
    try {
      const result = await fetch("/api/auth/logout", { method: "POST" });
      if (!result.ok) throw Error();
      // Discard the in-memory dashboard router cache before the next login.
      window.location.replace("/login");
    } catch {
      setSigningOut(false);
      setSignOutError(true);
    }
  }

  function isActive(item: NavItem) {
    return item.exact
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  const navContent = (
    <div className="flex h-full flex-col justify-between bg-brand-charcoal text-white">
      <div className="flex-1 overflow-y-auto">
        {/* Brand Mark */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          <Link
            href="/dashboard"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-blue text-white shadow-subtle">
              <Building2 className="h-4 w-4" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-semibold text-white tracking-tight">
                Apartment Intel
              </span>
              <span className="block text-[11px] text-[#B4BCCB]">
                Locator Workspace
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded-lg p-1.5 text-[#B4BCCB] hover:bg-brand-slate hover:text-white"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Layer 2: Accessible AI Assistant Trigger */}
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setAssistantOpen(true);
            }}
            className="flex w-full items-center justify-between rounded-lg border border-white/15 bg-brand-slate px-3 py-2 text-xs font-medium text-white hover:bg-[#3F4552] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[#7BA4FF]" />
              AI Assistant
            </span>
            <kbd className="rounded bg-brand-charcoal/80 px-1.5 py-0.5 text-[10px] font-mono text-[#B4BCCB] border border-white/10">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Shareable Renter Concierge Quick Card */}
        <div className="mx-3 mt-3 rounded-lg border border-white/10 bg-white/[0.04] p-3">
          <div className="flex items-center justify-between text-xs font-medium text-brand-gray">
            <span>Renter Concierge</span>
            <Link
              href={conciergePath}
              target="_blank"
              className="inline-flex items-center gap-1 text-[#8FB2FF] hover:text-white hover:underline"
            >
              Open <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <p className="mt-1 truncate text-[11px] text-[#B4BCCB] font-mono">
            {conciergePath}
          </p>
          <button
            type="button"
            onClick={handleCopyConciergeLink}
            aria-live="polite"
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-white/15 bg-brand-slate/80 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-brand-slate transition-colors"
          >
            {copyState === "copied" ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied share link
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#B4BCCB]" />
                Copy intake link
              </>
            )}
          </button>
          {copyState === "manual" && (
            <p role="alert" className="mt-2 break-all text-xs text-brand-gray">
              Copy this link manually <span className="select-all">{window.location.origin + conciergePath}</span>
            </p>
          )}
        </div>

        {/* Grouped Navigation */}
        <nav className="mt-4 space-y-4 px-3 pb-4" aria-label="Workspace navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8C96A8]">
                {group.title}
              </p>
              <div className="space-y-0.5">
                {group.items.filter(item => admin || item.href !== "/dashboard/coverage").map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-3 rounded-lg px-3 py-2 type-nav transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue",
                        active
                          ? "bg-brand-blue text-white shadow-subtle"
                          : "text-[#D4DAE6] hover:bg-brand-slate hover:text-white"
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          active ? "text-white" : "text-[#9AA3B5]"
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Agent Footer */}
      <div className="border-t border-white/10 p-4">
        <div className="mb-2.5">
          <p className="truncate text-sm font-semibold text-white">
            {profile.full_name}
          </p>
          <p className="truncate text-xs text-[#B4BCCB]">
            {profile.business_name || profile.email}
          </p>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          disabled={signingOut}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B4BCCB] hover:bg-brand-slate hover:text-white transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
        {signOutError && (
          <p role="alert" className="mt-1 text-xs text-red-200">Sign out failed. Please try again.</p>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-white/95 backdrop-blur px-4 lg:hidden">
        <Link href="/dashboard" className="flex items-center gap-2 min-w-0">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-blue text-white">
            <Building2 className="h-4 w-4" />
          </span>
          <span className="truncate text-sm font-semibold text-brand-charcoal">
            Apartment Intelligence
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-blue-subtle border border-brand-blue-border px-2.5 text-xs font-semibold text-brand-blue-hover hover:bg-brand-blue hover:text-white transition-colors"
            aria-label="Open AI Assistant"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-white text-brand-charcoal hover:bg-brand-gray"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
        >
          <div
            className="fixed inset-0 bg-brand-charcoal/55 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] shadow-elevated">
            {navContent}
          </aside>
        </div>
      ) : null}

      {/* Mobile Bottom Quick Navigation */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed bottom-0 inset-x-0 z-30 grid grid-cols-5 border-t border-border bg-white/95 backdrop-blur lg:hidden"
      >
        {MOBILE_QUICK_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors",
                active
                  ? "text-brand-blue"
                  : "text-muted-foreground hover:text-brand-charcoal"
              )}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium text-muted-foreground hover:text-brand-charcoal"
        >
          <Menu className="h-4 w-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col border-r border-brand-charcoal">
        {navContent}
      </aside>

      {/* Accessible AI Assistant Slide-Over */}
      <LocatorAiAssistant
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        clients={clients}
      />
    </>
  );
}
