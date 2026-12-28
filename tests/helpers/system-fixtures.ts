import { randomUUID } from "node:crypto";
import { withSystemAuthDb, type SqlExecutor } from "@/lib/db";
import {
  getPropertyByIdForAgent,
  type createSharedProperty,
  type recordPropertyVerificationAndPricing,
  type upsertPropertyLocatorNotes,
} from "@/lib/services/properties";

// Test-only fixture setup. Never route a locator request through this helper.
// The system connection performs writes; the actor claim preserves audit fields
// and existing intake operator checks. All locator assertions use withTenantDb.
export function withSystemActor<T>(actor: string, callback: (tx: SqlExecutor) => Promise<T>) {
  return withSystemAuthDb(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [actor]);
    return callback(tx);
  });
}

async function insertFixture(tx: SqlExecutor, table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row);
  const result = await tx.query<{ id: string }>(
    `INSERT INTO public.${table} (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
    Object.values(row),
  );
  return result.rows[0].id;
}

export async function seedSharedProperty(actor: string, input: Parameters<typeof createSharedProperty>[1]) {
  const { source_name, source_url, source_type, verification_status, verification_notes, ...property } = input;
  const id = await withSystemActor(actor, async tx => {
    const id = await insertFixture(tx, "properties", { ...property, slug: randomUUID() });
    await insertFixture(tx, "property_sources", {
      property_id: id, source_name: source_name ?? "System fixture", source_url: source_url ?? null,
      source_type: source_type ?? "MANUAL_ENTRY", verification_status: verification_status ?? "NEEDS_CONFIRMATION",
      verification_notes: verification_notes ?? null,
    });
    return id;
  });
  const propertyRecord = await getPropertyByIdForAgent(actor, id);
  if (!propertyRecord) throw new Error("Shared fixture must be readable by its locator");
  return propertyRecord;
}

export async function seedPropertyLocatorNotes(
  actor: string, propertyId: string, input: Parameters<typeof upsertPropertyLocatorNotes>[2],
) {
  return withSystemActor(actor, async tx => {
    const row = { property_id: propertyId, ...input };
    const keys = Object.keys(row);
    await tx.query(
      `INSERT INTO public.property_locator_notes (${keys.join(",")})
       VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})
       ON CONFLICT (property_id) DO UPDATE SET ${Object.keys(input).map(k => `${k}=EXCLUDED.${k}`).join(",")}`,
      Object.values(row),
    );
  });
}

export async function seedPropertyVerification(
  actor: string, propertyId: string, input: Parameters<typeof recordPropertyVerificationAndPricing>[2],
) {
  await withSystemActor(actor, async tx => {
    const { floor_plan_id, minimum_price, maximum_price, special_offer, fee_notes, ...source } = input;
    const sourceId = await insertFixture(tx, "property_sources", { property_id: propertyId, ...source });
    await insertFixture(tx, "property_pricing", {
      property_id: propertyId, source_id: sourceId, floor_plan_id: floor_plan_id ?? null,
      minimum_price: minimum_price ?? null, maximum_price: maximum_price ?? null,
      special_offer: special_offer ?? null, fee_notes: fee_notes ?? null,
      verification_status: input.verification_status,
    });
  });
  return getPropertyByIdForAgent(actor, propertyId);
}
