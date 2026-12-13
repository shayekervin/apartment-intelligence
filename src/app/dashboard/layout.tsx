import { canManage } from "@/lib/intake/server";
import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listClients } from "@/lib/services/crm";
import { DashboardSidebar } from "@/components/dashboard/sidebar-nav";
import { SkipToContentLink } from "@/components/ui/workspace-primitives";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [{ authUserId, profile }] = await Promise.all([requireAgentSession()]);
  const [clients, admin] = await Promise.all([listClients(authUserId), canManage(authUserId)]);

  return (
    <div className="min-h-screen bg-brand-gray-canvas">
      <SkipToContentLink />
      <DashboardSidebar admin={admin} profile={profile} clients={clients} />
      <main id="main-content" className="lg:pl-64 pb-20 lg:pb-0">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
