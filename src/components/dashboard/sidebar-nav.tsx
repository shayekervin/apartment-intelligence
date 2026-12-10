"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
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
import type { AgentProfile } from "@/types/domain";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/dashboard/leads", label: "Leads", icon: Inbox },
  { href: "/dashboard/clients", label: "Clients", icon: Users },
  { href: "/dashboard/search", label: "AI Apartment Search", icon: Sparkles },
  { href: "/dashboard/properties", label: "Properties", icon: Building },
  { href: "/dashboard/comparisons", label: "Comparisons", icon: FileSpreadsheet },
  { href: "/dashboard/tours", label: "Tours", icon: CalendarClock },
  { href: "/dashboard/commissions", label: "Commissions", icon: DollarSign },
  { href: "/dashboard/tasks", label: "Tasks", icon: CheckSquare },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function DashboardSidebar({ profile }: { profile: AgentProfile }) {
  const pathname = usePathname();
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const conciergePath = `/search/${profile.agent_slug}`;

  function handleCopyConciergeLink() {
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${conciergePath}`
        : conciergePath;
    navigator.clipboard.writeText(fullUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const navContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex items-center justify-between px-5 py-5 border-b border-slate-200/80">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-800 text-white">
              <Building2 className="h-4 w-4" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-semibold text-slate-900">
                Apartment Intel
              </span>
              <span className="block text-[11px] text-slate-500">
                DFW Locator OS
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded-md p-1 text-slate-500 hover:bg-slate-100"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Shareable Renter Concierge Quick Card */}
        <div className="mx-3 mt-4 rounded-lg border border-teal-900/15 bg-teal-50/60 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-950">
            <span>Renter Concierge Link</span>
            <Link
              href={conciergePath}
              target="_blank"
              className="inline-flex items-center gap-1 text-teal-800 hover:underline"
            >
              Open <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <p className="mt-1 truncate text-xs text-slate-600 font-mono">
            {conciergePath}
          </p>
          <button
            type="button"
            onClick={handleCopyConciergeLink}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-teal-800/20 bg-white px-2.5 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-50 transition-colors"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" />
                Copied share link
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy intake link
              </>
            )}
          </button>
        </div>

        <nav className="mt-4 space-y-0.5 px-3" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-700 hover:bg-slate-100 hover:text-slate-950"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    active ? "text-teal-300" : "text-slate-500"
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-slate-200/80 p-4">
        <div className="mb-3">
          <p className="truncate text-sm font-semibold text-slate-900">
            {profile.full_name}
          </p>
          <p className="truncate text-xs text-slate-500">
            {profile.business_name || profile.email}
          </p>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Header */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <Link href="/dashboard" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-teal-800 text-white">
            <Building2 className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold text-slate-900">
            Apartment Intelligence
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-md border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-50 w-72 max-w-[85vw] bg-white shadow-xl">
            {navContent}
          </aside>
        </div>
      ) : null}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col border-r border-slate-200/90 bg-white">
        {navContent}
      </aside>
    </>
  );
}
