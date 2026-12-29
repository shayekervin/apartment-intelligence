import { afterAll, beforeAll, expect, it } from "vitest";
import { resetPgDatabaseForTests, withTenantDb } from "@/lib/db";
import { registerAgentAccount } from "@/lib/auth/service";
import { createClientRecord, createTourRecord, updateTourRecord } from "@/lib/services/crm";
import { seedSharedProperty } from "./helpers/system-fixtures";

beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  await resetPgDatabaseForTests();
});
afterAll(resetPgDatabaseForTests);

it.each([
  ["COMPLETED", "Tour Scheduled"],
  ["CANCELLED", "Searching"],
  ["REQUESTED", "Searching"],
] as const)("CONFIRMED -> %s leaves the client at %s", async (status, expectedStage) => {
  const agent = await registerAgentAccount({
    fullName: "Tour Agent", email: `${status.toLowerCase()}@tour-stage.test`,
    password: "TourStagePassword123!",
  }, { skipCookie: true });
  const client = await createClientRecord(agent.authUserId, agent.profile.id, {
    full_name: "Tour Renter", status: "Searching",
  });
  const property = await seedSharedProperty(agent.authUserId, {
    property_name: "Tour Stage Test Court", address: `${status} Test Street`,
    city: "Dallas", postal_code: "75201",
  });
  const tour = await createTourRecord(agent.authUserId, agent.profile.id, {
    client_id: client.id, property_id: property.id,
    scheduled_at: "2099-07-03T19:00:00Z", status: "CONFIRMED",
  });
  const stage = () => withTenantDb(agent.authUserId, async tx =>
    (await tx.query<{ status: string }>("select status from public.clients where id=$1", [client.id])).rows[0].status,
  );
  expect(await stage()).toBe("Tour Scheduled");
  await updateTourRecord(agent.authUserId, tour.id, { status });
  expect(await stage()).toBe(expectedStage);
});
