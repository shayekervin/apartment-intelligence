import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import DashboardOverviewPage from "@/app/dashboard/page";

vi.mock("@/lib/auth/service", () => ({
  requireAgentSession: async () => ({ authUserId: "demo", profile: { agent_slug: "demo" } }),
}));

vi.mock("@/lib/services/dashboard", () => ({
  getDashboardOverview: async () => {
    const task = { id: "task1", title: "Check rent", due_date: "2020-12-01T14:00:00Z" };
    return {
      counts: { upcomingTours: 1, activeLeads: 1, overdueTasks: 1, activeClients: 1 },
      commissionSummary: {}, conversionMetrics: { leaseConversionRatePct: null },
      recentLeads: [{ id: "lead1", status: "NEW", consent_status: "DECLINED",
        client_phone: "DO_NOT_SHOW", created_at: "2026-12-13T12:00:00Z" }],
      dueTasks: [task], overdueTasks: [task],
      upcomingTours: [{ id: "tour1", property_name: "Test Court", status: "REQUESTED",
        scheduled_at: "2099-01-02T18:00:00Z" }],
      priorityClients: [], recentActivity: [], upcomingRenewals: [], propertyActivity: [],
    };
  },
}));

it("shows one overdue task and a date-only request with direct record links", async () => {
  const html = renderToStaticMarkup(await DashboardOverviewPage());
  expect(html.match(/Check rent/g)).toHaveLength(1);
  expect(html).toContain("/dashboard/tasks#task-task1");
  expect(html).toContain("/dashboard/tours#tour-tour1");
  expect(html).toContain("/dashboard/leads?lead=lead1");
  expect(html).toContain("Requested");
  expect(html).not.toContain("12:00 PM");
  expect(html).not.toContain("DO_NOT_SHOW");
});
