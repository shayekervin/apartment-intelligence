import React from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  active: false,
  refresh: vi.fn(),
  push: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  function useState(initial: unknown) {
    if (!hooks.active) return actual.useState(initial);
    const index = hooks.cursor++;
    if (!(index in hooks.states)) {
      hooks.states[index] = typeof initial === "function" ? initial() : initial;
    }
    const setState = (next: unknown) => {
      hooks.states[index] =
        typeof next === "function" ? next(hooks.states[index]) : next;
    };
    return [hooks.states[index], setState];
  }
  function useMemo<T>(fn: () => T, deps?: unknown[]): T {
    if (!hooks.active) return actual.useMemo(fn, deps as React.DependencyList);
    return fn();
  }
  return { ...actual, default: { ...actual, useState, useMemo }, useState, useMemo };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: hooks.refresh, push: hooks.push }),
}));

import { ClientDetailView } from "@/components/dashboard/client-detail-view";
import { registerAgentAccount } from "@/lib/auth/service";
import { resetPgDatabaseForTests } from "@/lib/db";
import { createCommissionRecord, updateCommissionRecord } from "@/lib/services/commissions";
import { createClientRecord, type ClientProfileBundle } from "@/lib/services/crm";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import type {
  ExtractedSearchCriteria,
  FloorPlanRecord,
  PropertyWithIntelligence,
} from "@/types/domain";
import { seedSharedProperty } from "./helpers/system-fixtures";

const emptyCriteria: ExtractedSearchCriteria = {
  preferred_cities: [],
  preferred_neighborhoods: [],
  commute_destination: null,
  maximum_commute_minutes: null,
  budget_min: null,
  budget_max: null,
  bedroom_count: null,
  bathroom_count: null,
  amenities: [],
  pet_requirements: null,
  parking_requirements: null,
  lifestyle_preferences: null,
  move_in_date: null,
  additional_requirements: null,
};

function makeFloorPlan(
  propertyId: string,
  overrides: Partial<FloorPlanRecord>
): FloorPlanRecord {
  const now = "2026-12-29T00:00:00.000Z";
  return {
    id: overrides.id ?? "fp-1",
    property_id: propertyId,
    floor_plan_name: overrides.floor_plan_name ?? "Plan A",
    bedrooms: overrides.bedrooms ?? 1,
    bathrooms: overrides.bathrooms ?? 1,
    square_feet: overrides.square_feet ?? 750,
    pricing_min: overrides.pricing_min ?? 1500,
    pricing_max: overrides.pricing_max ?? 1600,
    availability_status: overrides.availability_status ?? "AVAILABLE",
    created_at: now,
    updated_at: now,
  };
}

function makeProperty(
  overrides: Partial<PropertyWithIntelligence>
): PropertyWithIntelligence {
  const now = "2026-12-29T00:00:00.000Z";
  const id = overrides.id ?? "prop-1";
  return {
    id,
    property_name: overrides.property_name ?? "Test Community",
    slug: overrides.slug ?? id,
    address: overrides.address ?? "100 Main St",
    city: overrides.city ?? "Dallas",
    state: overrides.state ?? "TX",
    postal_code: overrides.postal_code ?? "75201",
    neighborhood:
      overrides.neighborhood === undefined ? null : overrides.neighborhood,
    latitude: overrides.latitude ?? null,
    longitude: overrides.longitude ?? null,
    website_url: null,
    phone: null,
    description: null,
    pet_policy: null,
    parking_information: null,
    amenities: overrides.amenities ?? [],
    property_status: overrides.property_status ?? "ACTIVE",
    is_demo_seed: false,
    created_at: now,
    updated_at: now,
    floor_plans: overrides.floor_plans ?? [makeFloorPlan(id, {})],
    sources: [],
    pricing_records: [],
    effective_verification_status: "VERIFIED",
    last_verified_at: now,
    days_since_verified: 0,
    min_rent: overrides.min_rent ?? 1500,
    max_rent: overrides.max_rent ?? 1600,
    active_special: null,
    verified_fee_notes: null,
  };
}

type Element = React.ReactElement<Record<string, any>>;

function findAll(
  node: React.ReactNode,
  predicate: (el: Element) => boolean
): Element[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findAll(child, predicate));
  }
  if (!React.isValidElement(node)) return [];
  const el = node as Element;
  return [...(predicate(el) ? [el] : []), ...findAll(el.props.children, predicate)];
}

function makeClientBundle(
  lifestylePreferences: string | null
): ClientProfileBundle {
  const now = "2026-12-29T00:00:00.000Z";
  return {
    client: {
      id: "11111111-1111-4111-8111-111111111111",
      agent_id: "22222222-2222-4222-8222-222222222222",
      full_name: "Taylor Renter",
      email: "taylor@example.test",
      phone: "2145550199",
      status: "Searching",
      move_in_date: "February 2027",
      budget_min: null,
      budget_max: 1900,
      preferred_locations: ["Uptown"],
      bedroom_count: 1,
      bathroom_count: 1,
      notes: null,
      is_archived: false,
      created_at: now,
      updated_at: now,
    },
    preferences: {
      id: "33333333-3333-4333-8333-333333333333",
      client_id: "11111111-1111-4111-8111-111111111111",
      agent_id: "22222222-2222-4222-8222-222222222222",
      preferred_cities: ["Dallas"],
      preferred_neighborhoods: ["Uptown"],
      commute_destination: null,
      maximum_commute_minutes: null,
      budget_min: null,
      budget_max: 1900,
      bedroom_count: 1,
      bathroom_count: 1,
      amenities: ["Pool"],
      pet_requirements: null,
      parking_requirements: null,
      lifestyle_preferences: lifestylePreferences,
      move_in_date: "February 2027",
      additional_requirements: null,
      created_at: now,
      updated_at: now,
    },
    searches: [],
    interactions: [],
    tasks: [],
    tours: [],
    comparisons: [],
  };
}

function submitPreferencesForm(bundle: ClientProfileBundle) {
  hooks.states = [];
  hooks.active = true;
  hooks.cursor = 0;
  let tree: React.ReactNode;
  try {
    tree = ClientDetailView({ initialBundle: bundle, properties: [] });
  } finally {
    hooks.active = false;
  }

  const prefForm = findAll(
    tree,
    (el) =>
      el.type === "form" &&
      findAll(el, (child) => child.props?.id === "cd_cities").length > 0
  )[0];
  if (!prefForm) {
    throw new Error("Expected preferences form containing #cd_cities");
  }
  return prefForm.props.onSubmit({ preventDefault() {} }) as Promise<void>;
}

describe("M5 matching and data loss fixes", () => {
  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await resetPgDatabaseForTests();
  });

  beforeEach(() => {
    hooks.states = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  it("does not award neighborhood match points when neighborhood is null or empty", () => {
    const nullNeigh = makeProperty({
      id: "prop-null-neigh",
      property_name: "Missing Neighborhood Court",
      city: "Dallas",
      neighborhood: null,
    });
    const emptyNeigh = makeProperty({
      id: "prop-empty-neigh",
      property_name: "Empty Neighborhood Court",
      city: "Dallas",
      neighborhood: "",
    });
    const uptownProp = makeProperty({
      id: "prop-uptown",
      property_name: "Uptown Match Court",
      city: "Dallas",
      neighborhood: "Uptown",
    });

    const matches = evaluateDeterministicMatches(
      { ...emptyCriteria, preferred_neighborhoods: ["Uptown"] },
      [nullNeigh, emptyNeigh, uptownProp]
    );
    const byId = new Map(matches.map((m) => [m.property_id, m]));

    expect(byId.get("prop-null-neigh")?.score_breakdown.geography).toBe(2);
    expect(byId.get("prop-empty-neigh")?.score_breakdown.geography).toBe(2);
    expect(byId.get("prop-uptown")?.score_breakdown.geography).toBe(8);
  });

  it("fails budget check when the only 2-bath plan is over budget", () => {
    const property = makeProperty({
      id: "prop-split-baths",
      property_name: "Split Bath Flats",
      city: "Dallas",
      neighborhood: "Uptown",
      min_rent: 1400,
      max_rent: 2500,
      floor_plans: [
        makeFloorPlan("prop-split-baths", {
          id: "fp-2br-1ba",
          floor_plan_name: "B1",
          bedrooms: 2,
          bathrooms: 1,
          pricing_min: 1400,
          pricing_max: 1500,
        }),
        makeFloorPlan("prop-split-baths", {
          id: "fp-2br-2ba",
          floor_plan_name: "B2",
          bedrooms: 2,
          bathrooms: 2,
          pricing_min: 2400,
          pricing_max: 2500,
        }),
      ],
    });

    const [match] = evaluateDeterministicMatches(
      {
        ...emptyCriteria,
        bedroom_count: 2,
        bathroom_count: 2,
        budget_max: 1800,
      },
      [property]
    );

    expect(match.hard_requirement_passed).toBe(false);
    expect(match.score_breakdown.budget).toBe(2);
    expect(match.mismatch_reasons.some((r) => r.includes("$2,400"))).toBe(true);
    expect(match.matching_floor_plans).toHaveLength(1);
    expect(match.matching_floor_plans[0].bathrooms).toBe(2);
  });

  it("returns client_name and property_name from local updateCommissionRecord", async () => {
    const agent = await registerAgentAccount(
      {
        fullName: "Commission Agent",
        email: "m5-comm@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    const client = await createClientRecord(agent.authUserId, agent.profile.id, {
      full_name: "Jordan Client",
    });
    const property = await seedSharedProperty(agent.authUserId, {
      property_name: "Uptown Commission Court",
      address: "500 Main St",
      city: "Dallas",
      postal_code: "75201",
    });
    const commission = await createCommissionRecord(
      agent.authUserId,
      agent.profile.id,
      {
        client_id: client.id,
        property_id: property.id,
        monthly_rent: 1900,
        referral_type: "ESCORT",
        commission_pct: 100,
      }
    );

    const updated = await updateCommissionRecord(agent.authUserId, commission.id, {
      status: "INVOICE_SENT",
      notes: "Sent to AP",
    });

    expect(updated?.status).toBe("INVOICE_SENT");
    expect(updated?.client_name).toBe("Jordan Client");
    expect(updated?.property_name).toBe("Uptown Commission Court");
  });

  it("preserves existing lifestyle_preferences when saving preferences in ClientDetailView", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchSpy);

    const existingLifestyle = "Walkable to Katy Trail, quiet courtyard";
    await submitPreferencesForm(makeClientBundle(existingLifestyle));
    vi.runAllTimers();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/clients/11111111-1111-4111-8111-111111111111/preferences");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body)).lifestyle_preferences).toBe(
      existingLifestyle
    );

    fetchSpy.mockClear();
    await submitPreferencesForm(makeClientBundle(null));
    vi.runAllTimers();
    expect(
      JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body))
        .lifestyle_preferences
    ).toBeNull();
  });
});
