import { beforeEach, describe, expect, it, vi } from "vitest";
import * as properties from "@/lib/services/properties";
import * as commissions from "@/lib/services/commissions";
import * as crm from "@/lib/services/crm";
import { extractedPreferencesSchema, pricingCreateSchema } from "@/lib/validations/schemas";
import { ID, MARKER, injectedError, type WriteOperation } from "./helpers/supabase-write-mock";

const holder = vi.hoisted(() => ({ mock: null as any }));
vi.mock("@/lib/supabase/server", () => ({
  isSupabaseServerConfigured: () => true,
  createSupabaseServerClient: async () => holder.mock.client,
}));
vi.mock("@/lib/db", () => ({
  withTenantDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
  withAnonDb: vi.fn(() => { throw new Error("Unexpected local database call"); }),
}));

import { createSupabaseWriteMock } from "./helpers/supabase-write-mock";

const mock = createSupabaseWriteMock();
holder.mock = mock;

const preferences = () => extractedPreferencesSchema.parse({ budget_min: 1000 });

interface Case {
  site: string;
  table: string;
  operation: WriteOperation;
  run: () => Promise<unknown>;
  existingRenewal?: boolean;
}

const cases: Case[] = [
  { site: "upsertPropertyLocatorNotes", table: "property_locator_notes", operation: "upsert",
    run: () => properties.upsertPropertyLocatorNotes(ID, ID, { management_company: "Test" }) },
  { site: "createSharedProperty property", table: "properties", operation: "insert",
    run: () => properties.createSharedProperty(ID, { property_name: "Test Property", address: "1 Test St", city: "Dallas", postal_code: "75201" }) },
  { site: "createSharedProperty source", table: "property_sources", operation: "insert",
    run: () => properties.createSharedProperty(ID, { property_name: "Test Property", address: "1 Test St", city: "Dallas", postal_code: "75201" }) },
  { site: "updateSharedProperty", table: "properties", operation: "update",
    run: () => properties.updateSharedProperty(ID, ID, { description: "Updated" }) },
  { site: "addFloorPlanToProperty", table: "floor_plans", operation: "insert",
    run: () => properties.addFloorPlanToProperty(ID, ID, { floor_plan_name: "A1", bedrooms: 1, bathrooms: 1 }) },
  { site: "recordPropertyVerificationAndPricing source", table: "property_sources", operation: "insert",
    run: () => properties.recordPropertyVerificationAndPricing(ID, ID, verification()) },
  { site: "recordPropertyVerificationAndPricing pricing", table: "property_pricing", operation: "insert",
    run: () => properties.recordPropertyVerificationAndPricing(ID, ID, verification()) },
  { site: "createCommissionRecord commission", table: "commissions", operation: "insert",
    run: () => commissions.createCommissionRecord(ID, ID, { client_id: ID, monthly_rent: 1500, referral_type: "ESCORT", commission_pct: 50 }) },
  { site: "createCommissionRecord client", table: "clients", operation: "update",
    run: () => commissions.createCommissionRecord(ID, ID, { client_id: ID, monthly_rent: 1500, referral_type: "ESCORT", commission_pct: 50 }) },
  { site: "updateCommissionRecord", table: "commissions", operation: "update",
    run: () => commissions.updateCommissionRecord(ID, ID, { notes: "Updated" }) },
  { site: "createClientRecord client", table: "clients", operation: "insert",
    run: () => crm.createClientRecord(ID, ID, { full_name: "Test Client", notes: "Test note" }) },
  { site: "createClientRecord preferences", table: "renter_preferences", operation: "upsert",
    run: () => crm.createClientRecord(ID, ID, { full_name: "Test Client", notes: "Test note" }) },
  { site: "createClientRecord lead", table: "leads", operation: "insert",
    run: () => crm.createClientRecord(ID, ID, { full_name: "Test Client", notes: "Test note" }) },
  { site: "createClientRecord interaction", table: "interactions", operation: "insert",
    run: () => crm.createClientRecord(ID, ID, { full_name: "Test Client", notes: "Test note" }) },
  { site: "ensureLeaseRenewalTask update", table: "tasks", operation: "update", existingRenewal: true,
    run: () => crm.ensureLeaseRenewalTask(ID, ID, ID, "Test Client", "2027-12-01") },
  { site: "ensureLeaseRenewalTask insert", table: "tasks", operation: "insert",
    run: () => crm.ensureLeaseRenewalTask(ID, ID, ID, "Test Client", "2027-12-01") },
  { site: "updateClientRecord", table: "clients", operation: "update",
    run: () => crm.updateClientRecord(ID, ID, { full_name: "Updated Client" }) },
  { site: "deleteClientSafely", table: "clients", operation: "delete",
    run: () => crm.deleteClientSafely(ID, ID) },
  { site: "upsertRenterPreferences preferences", table: "renter_preferences", operation: "upsert",
    run: () => crm.upsertRenterPreferences(ID, ID, ID, preferences()) },
  { site: "upsertRenterPreferences client sync", table: "clients", operation: "update",
    run: () => crm.upsertRenterPreferences(ID, ID, ID, preferences()) },
  { site: "addInteractionRecord", table: "interactions", operation: "insert",
    run: () => crm.addInteractionRecord(ID, ID, { client_id: ID, interaction_type: "NOTE", content: "Test note" }) },
  { site: "updateLeadStatus", table: "leads", operation: "update",
    run: () => crm.updateLeadStatus(ID, ID, "CONTACTED") },
  { site: "createTaskRecord", table: "tasks", operation: "insert",
    run: () => crm.createTaskRecord(ID, ID, { client_id: ID, title: "Test task" }) },
  { site: "updateTaskStatus", table: "tasks", operation: "update",
    run: () => crm.updateTaskStatus(ID, ID, "COMPLETED") },
  { site: "createTourRecord tour", table: "tours", operation: "insert",
    run: () => crm.createTourRecord(ID, ID, { client_id: ID, property_id: ID, scheduled_at: "2027-12-01T15:00:00Z" }) },
  { site: "createTourRecord interaction", table: "interactions", operation: "insert",
    run: () => crm.createTourRecord(ID, ID, { client_id: ID, property_id: ID, scheduled_at: "2027-12-01T15:00:00Z" }) },
  { site: "updateTourRecord", table: "tours", operation: "update",
    run: () => crm.updateTourRecord(ID, ID, { notes: "Updated" }) },
];

function verification(): Parameters<typeof properties.recordPropertyVerificationAndPricing>[2] {
  const parsed = pricingCreateSchema.parse({ minimum_price: 1200 });
  return { ...parsed, floor_plan_id: null, source_url: null };
}

async function capture(run: () => Promise<unknown>): Promise<any> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
}

beforeEach(() => {
  mock.reset();
});

describe("Supabase write errors", () => {
  it.each(cases)("$site throws when $operation on $table fails", async (c) => {
    mock.setExistingRenewal(Boolean(c.existingRenewal));
    const cause = injectedError();
    mock.override(c.table, c.operation, { data: null, error: cause });

    const error = await capture(c.run);

    expect(mock.calls).toContainEqual(expect.objectContaining({ table: c.table, operation: c.operation }));
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("SupabaseWriteError");
    expect(error.operation).toBe(c.operation);
    expect(error.table).toBe(c.table);
    expect(error.message).toBe(`Supabase ${c.operation} failed on ${c.table}`);
    expect(error.message).not.toContain(MARKER);
    expect(error.cause).toBe(cause);
  });

  it.each(cases.filter((c) =>
    ["updateSharedProperty", "createCommissionRecord client", "upsertRenterPreferences client sync"].includes(c.site)
  ))("$site throws when the update matches zero rows", async (c) => {
    // The original updates do not return rows. Return no data to either query form.
    mock.override(c.table, c.operation, { data: [], error: null });

    const error = await capture(c.run);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("SupabaseWriteError");
    expect(error.message).toBe(`Supabase update failed on ${c.table}`);
    expect(error.zeroRows).toBe(true);
    expect(mock.calls).toContainEqual({ table: c.table, operation: "update", selected: "id" });
  });
});
