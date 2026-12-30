import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";

const state = vi.hoisted(() => ({
  signedIn: true,
  admin: false as unknown,
  error: null as unknown,
  missingKey: false,
  throws: false,
  empty: false,
  checkedUsers: [] as string[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/dashboard/properties",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  redirect: () => { throw new Error("NEXT_REDIRECT"); },
}));

const profile = {
  id: "profile", auth_user_id: "user", full_name: "Test Locator", email: "locator@example.test",
  phone: null, agent_slug: "test-locator", business_name: null, profile_image: null,
  bio: null, market_focus: "Dallas", created_at: "", updated_at: "",
};

vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () => state.signedIn ? { authUserId: "user", profile } : null,
  requireAgentSession: async () => {
    if (!state.signedIn) throw new Error("NEXT_REDIRECT");
    return { authUserId: "user", profile };
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => true,
  createSupabaseServerClient: async () => null,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/admin")>("@/lib/supabase/admin");
  return {
    ...actual,
    createSupabaseAdminClient: () => {
      if (state.missingKey) throw new actual.AdminBoundaryConfigError();
      return {
        rpc: async (_fn: string, args: { p_user: string }) => {
          state.checkedUsers.push(args.p_user);
          if (state.throws) throw new Error("lookup failed");
          return { data: state.admin, error: state.error };
        },
      };
    },
  };
});

const property = {
  id: ID, property_name: "Test Community", slug: "test-community", address: "1 Test St",
  city: "Dallas", state: "TX", postal_code: "75201", neighborhood: null,
  latitude: null, longitude: null, website_url: "https://example.test", phone: null,
  description: null, pet_policy: "Saved pet policy", parking_information: "Saved parking",
  amenities: ["Pool"], property_status: "ACTIVE", is_demo_seed: false,
  created_at: "", updated_at: "", floor_plans: [], sources: [], pricing_records: [],
  effective_verification_status: "NEEDS_CONFIRMATION", last_verified_at: null,
  days_since_verified: null, min_rent: null, max_rent: null, active_special: null,
  verified_fee_notes: null,
  locator_notes: {
    id: ID, property_id: ID, management_company: "Saved Management",
    send_commission_pct: null, escort_commission_pct: null, flat_bonus_amount: null,
    min_lease_months: null, income_requirement_multiplier: 3, guest_card_rules: null,
    min_credit_score: null, accepts_broken_leases: true, updated_at: "",
  },
} as unknown as PropertyWithIntelligence;

vi.mock("@/lib/services/properties", () => ({
  listSharedPropertiesForAgent: async () => state.empty ? [] : [property],
  getPropertyByIdForAgent: async () => property,
}));
vi.mock("@/lib/services/crm", () => ({
  listClients: async () => [],
  listTours: async () => [],
}));
vi.mock("@/lib/services/commissions", () => ({
  listAgentCommissions: async () => [],
}));
vi.mock("@/lib/intake/server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/intake/server")>("@/lib/intake/server");
  return { ...actual, intake: vi.fn(async () => ({})) };
});
vi.mock("@/app/dashboard/coverage/workspace", () => ({
  default: () => React.createElement("div", null, "Coverage workspace content"),
}));

import PropertiesPage from "@/app/dashboard/properties/page";
import PropertyDetailPage from "@/app/dashboard/properties/[id]/page";
import ToursPage from "@/app/dashboard/tours/page";
import CommissionsPage from "@/app/dashboard/commissions/page";
import CoveragePage from "@/app/dashboard/coverage/page";
import DashboardLayout from "@/app/dashboard/layout";
import { PropertiesCatalog } from "@/components/dashboard/properties-catalog";
import { PropertyDetailStudio } from "@/components/dashboard/property-detail-studio";
import { ToursManager } from "@/components/dashboard/tours-manager";
import { CommissionsManager } from "@/components/dashboard/commissions-manager";
import { CATALOG_READ_ONLY_REASON } from "@/components/dashboard/catalog-write-gate";
import { intake } from "@/lib/intake/server";
import type { AgentProfile, PropertyWithIntelligence } from "@/types/domain";

const spoofed = { add: "1", admin: "true", canEdit: "true", isAdmin: "true" };

async function renderPages() {
  return {
    catalog: renderToStaticMarkup(await PropertiesPage({ searchParams: Promise.resolve(spoofed) })),
    detail: renderToStaticMarkup(await PropertyDetailPage({ params: Promise.resolve({ id: ID }) })),
    tours: renderToStaticMarkup(await ToursPage()),
    commissions: renderToStaticMarkup(await CommissionsPage({ searchParams: Promise.resolve({}) })),
  };
}

function forms(html: string) {
  return html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? [];
}

function button(html: string, label: string) {
  const matches = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  const found = matches.find((m) => m[2].replace(/<[^>]+>/g, "").trim() === label);
  if (!found) throw new Error("Button not found: " + label);
  return found[1];
}

function occurrences(html: string, text: string) {
  return html.split(text).length - 1;
}

function expectDisabledForm(form: string) {
  expect(form).toContain(CATALOG_READ_ONLY_REASON);
  const fieldsets = form.match(/<fieldset\b([^>]*)>/g) ?? [];
  expect(fieldsets.length).toBeGreaterThan(0);
  for (const f of fieldsets) expect(f).toContain('disabled=""');

  // Every control must be inside a disabled fieldset, except the read-only screening toggle.
  let depth = 0;
  for (const m of form.matchAll(/<\/?(?:fieldset|input|select|textarea|button)\b[^>]*>/g)) {
    const tag = m[0];
    if (tag.startsWith("</fieldset")) { depth--; continue; }
    if (tag.startsWith("<fieldset")) { depth++; continue; }
    if (tag.startsWith("</")) continue;
    if (depth === 0) {
      expect(tag.startsWith("<button")).toBe(true);
      expect(tag).toContain('type="button"');
      expect(tag).toContain("aria-expanded");
    }
  }
}

function expectEnabledForm(form: string) {
  expect(form).not.toContain("<fieldset");
  expect(form).not.toContain(CATALOG_READ_ONLY_REASON);
  const submit = form.match(/<button\b[^>]*type="submit"[^>]*>/g) ?? [];
  expect(submit).toHaveLength(1);
  expect(submit[0]).not.toContain('disabled=""');
}

function expectReadOnly(pages: Awaited<ReturnType<typeof renderPages>>) {
  expect(button(pages.catalog, "Add Community")).toContain('disabled=""');
  expect(pages.catalog).toContain(CATALOG_READ_ONLY_REASON);
  const create = forms(pages.catalog);
  expect(create).toHaveLength(1);
  expectDisabledForm(create[0]!);

  const detail = forms(pages.detail);
  expect(detail).toHaveLength(4);
  detail.forEach(expectDisabledForm);
  expect(occurrences(pages.detail, CATALOG_READ_ONLY_REASON)).toBe(4);
  expect(pages.detail).not.toContain("log a fresh verification audit below");
  expect(pages.detail).not.toContain("Add one below.");
  for (const saved of ["Saved pet policy", "Saved parking", "Saved Management"]) {
    expect(pages.detail).toContain(saved);
  }
  expect(button(pages.detail, "Hide second-chance &amp; breed screening")).not.toContain('disabled=""');

  for (const html of [pages.tours, pages.commissions]) {
    expect(html).not.toContain("/dashboard/properties?add=1");
    expect(button(html, "Add community")).toContain('disabled=""');
    expect(html).toContain(CATALOG_READ_ONLY_REASON);
  }
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  state.signedIn = true;
  state.admin = false;
  state.error = null;
  state.missingKey = false;
  state.throws = false;
  state.empty = false;
  state.checkedUsers = [];
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderForCurrentUser() {
  const first = await renderPages();
  state.empty = true;
  const empty = await renderPages();
  state.empty = false;
  return { ...first, tours: empty.tours, commissions: empty.commissions };
}

describe("shared catalog write controls", () => {
  it("disables controls and explains why for a non-admin, ignoring client-supplied values", async () => {
    expectReadOnly(await renderForCurrentUser());
    expect(state.checkedUsers.length).toBeGreaterThan(0);
    expect(new Set(state.checkedUsers)).toEqual(new Set(["user"]));
  });

  it("enables controls for an admin", async () => {
    state.admin = true;
    const pages = await renderForCurrentUser();
    expect(button(pages.catalog, "Close Form")).not.toContain('disabled=""');
    expectEnabledForm(forms(pages.catalog)[0]!);
    expect(forms(pages.detail)).toHaveLength(4);
    forms(pages.detail).forEach(expectEnabledForm);
    for (const html of [pages.catalog, pages.detail, pages.tours, pages.commissions]) {
      expect(html).not.toContain(CATALOG_READ_ONLY_REASON);
    }
    expect(pages.tours).toContain('href="/dashboard/properties?add=1"');
    expect(pages.commissions).toContain('href="/dashboard/properties?add=1"');
  });

  it.each([
    ["lookup error", () => { state.error = { message: "boom" }; }],
    ["thrown error", () => { state.throws = true; }],
    ["missing admin key", () => { state.missingKey = true; }],
    ["non-boolean result", () => { state.admin = "true"; }],
    ["null result", () => { state.admin = null; }],
  ])("fails closed on %s", async (_name, arrange) => {
    state.admin = true;
    arrange();
    expectReadOnly(await renderForCurrentUser());
  });

  it("fails closed in the helper without a session", async () => {
    state.signedIn = false;
    state.admin = true;
    const { canEditCatalog } = await import("@/lib/auth/catalog-ui-permission");
    expect(await canEditCatalog()).toBe(false);
    expect(state.checkedUsers).toEqual([]);
  });

  it("disables controls when the permission prop is omitted", () => {
    expectReadOnly({
      catalog: renderToStaticMarkup(<PropertiesCatalog initialProperties={[property]} startAdding />),
      detail: renderToStaticMarkup(<PropertyDetailStudio initialProperty={property} />),
      tours: renderToStaticMarkup(<ToursManager initialTours={[]} linkedDeals={{}} clients={[]} properties={[]} />),
      commissions: renderToStaticMarkup(
        <CommissionsManager initialCommissions={[]} clients={[]} properties={[]} profile={profile as AgentProfile} />
      ),
    });
  });

  it("keeps catalog search and filters usable for non-admins", async () => {
    const html = renderToStaticMarkup(await PropertiesPage({ searchParams: Promise.resolve({}) }));
    expect(forms(html)).toHaveLength(0);
    const search = html.match(/<input\b[^>]*id="prop_search"[^>]*>/)?.[0];
    expect(search).toBeDefined();
    expect(search).not.toContain('disabled=""');
    expect(html).toContain("Test Community");
  });

  it("shows coverage and its navigation only to admins", async () => {
    const nonAdminLayout = renderToStaticMarkup(await DashboardLayout({ children: null }));
    expect(nonAdminLayout).not.toContain('href="/dashboard/coverage"');
    await expect(CoveragePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(intake).not.toHaveBeenCalled();

    state.admin = true;
    const adminLayout = renderToStaticMarkup(await DashboardLayout({ children: null }));
    expect(adminLayout).toContain('href="/dashboard/coverage"');
    const coverage = renderToStaticMarkup(await CoveragePage({ searchParams: Promise.resolve({}) }));
    expect(coverage).toContain("Coverage workspace content");
  });
});
