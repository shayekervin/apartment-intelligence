import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { DashboardSidebar } from "@/components/dashboard/sidebar-nav";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await requireAgentSession();

  return (
    <div className="min-h-screen bg-slate-50/80">
      <DashboardSidebar profile={profile} />
      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
