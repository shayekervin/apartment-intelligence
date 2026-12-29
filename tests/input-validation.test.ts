import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class NextNotFoundError extends Error {
  constructor() {
    super("NEXT_NOT_FOUND");
    this.name = "NextNotFoundError";
  }
}

const sessionState = vi.hoisted(() => ({
  authUserId: "",
  profileId: "",
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new NextNotFoundError();
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));

vi.mock("@/lib/auth/service", () => ({
  getCurrentAgentSession: async () => ({
    authUserId: sessionState.authUserId,
    profile: { id: sessionState.profileId },
  }),
  requireAgentSession: async () => ({
    authUserId: sessionState.authUserId,
    profile: { id: sessionState.profileId },
  }),
}));

import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { createTaskRecord } from "@/lib/services/crm";
import * as clientsRoute from "@/app/api/clients/route";
import * as clientByIdRoute from "@/app/api/clients/[id]/route";
import * as clientPreferencesRoute from "@/app/api/clients/[id]/preferences/route";
import * as propertiesRoute from "@/app/api/properties/route";
import * as propertyByIdRoute from "@/app/api/properties/[id]/route";
import * as floorPlansRoute from "@/app/api/properties/[id]/floor-plans/route";
import * as locatorNotesRoute from "@/app/api/properties/[id]/locator-notes/route";
import * as verifyRoute from "@/app/api/properties/[id]/verify/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as commissionsRoute from "@/app/api/commissions/route";
import ClientDetailPage from "@/app/dashboard/clients/[id]/page";
import PropertyDetailPage from "@/app/dashboard/properties/[id]/page";
import DashboardSearchPage from "@/app/dashboard/search/page";

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

function idContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("M3 input validation", () => {
  const authUserId = randomUUID();
  const profileId = randomUUID();
  let clientId = "";
  let propertyId = "";

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await resetPgDatabaseForTests();

    const pg = await getPgDatabase();
    await pg.query(
      "INSERT INTO auth.users(id, email, encrypted_password) VALUES ($1, $2, 'fixture')",
      [authUserId, "m3-validation@local.invalid"]
    );
    await pg.query(
      "INSERT INTO public.profiles(id, auth_user_id, full_name, email, agent_slug) VALUES ($1, $2, $3, $4, $5)",
      [profileId, authUserId, "M3 Agent", "m3-validation@local.invalid", "m3-agent"]
    );
    await pg.query("INSERT INTO intake.admins(user_id) VALUES ($1)", [authUserId]);
    await pg.exec(`
      INSERT INTO public.source_rights(source, field_group, can_store, can_locator_view, can_renter_display, can_ai_match, evidence_ref)
      SELECT 'direct', g, true, true, g NOT IN ('locator', 'unit'), g NOT IN ('locator', 'unit'), 'synthetic test permission'
      FROM unnest(array['raw_record', 'identity', 'property', 'locator', 'layout', 'unit', 'pricing']) g
    `);

    sessionState.authUserId = authUserId;
    sessionState.profileId = profileId;

    const clientRes = await clientsRoute.POST(
      jsonRequest("http://localhost/api/clients", "POST", {
        full_name: "Validation Fixture Client",
        status: "New Lead",
      })
    );
    expect(clientRes.status).toBe(201);
    clientId = (await clientRes.json()).client.id;

    const propRes = await propertiesRoute.POST(
      jsonRequest("http://localhost/api/properties", "POST", {
        property_name: "Validation Fixture Flats",
        address: "100 Main St",
        city: "Dallas",
        state: "TX",
        postal_code: "75201",
      })
    );
    expect(propRes.status).toBe(201);
    propertyId = (await propRes.json()).property.id;
  });

  beforeEach(() => {
    sessionState.authUserId = authUserId;
    sessionState.profileId = profileId;
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  describe("UUID validation on dynamic [id] API routes", () => {
    const badIds = ["not-a-uuid", "123"];

    it.each(badIds)("returns 400 across all changed [id] API handlers for %j", async (badId) => {
      const getClient = await clientByIdRoute.GET(
        jsonRequest(`http://localhost/api/clients/${badId}`, "GET"),
        idContext(badId)
      );
      expect(getClient.status).toBe(400);
      expect(getClient.headers.get("cache-control")).toBe("private, no-store");

      const patchClient = await clientByIdRoute.PATCH(
        jsonRequest(`http://localhost/api/clients/${badId}`, "PATCH", { notes: "Test" }),
        idContext(badId)
      );
      expect(patchClient.status).toBe(400);

      const deleteClient = await clientByIdRoute.DELETE(
        jsonRequest(`http://localhost/api/clients/${badId}`, "DELETE"),
        idContext(badId)
      );
      expect(deleteClient.status).toBe(400);

      const putPrefs = await clientPreferencesRoute.PUT(
        jsonRequest(`http://localhost/api/clients/${badId}/preferences`, "PUT", {}),
        idContext(badId)
      );
      expect(putPrefs.status).toBe(400);

      const getProperty = await propertyByIdRoute.GET(
        jsonRequest(`http://localhost/api/properties/${badId}`, "GET"),
        idContext(badId)
      );
      expect(getProperty.status).toBe(400);
      expect(getProperty.headers.get("cache-control")).toBe("private, no-store");

      const patchProperty = await propertyByIdRoute.PATCH(
        jsonRequest(`http://localhost/api/properties/${badId}`, "PATCH", { description: "Test" }),
        idContext(badId)
      );
      expect(patchProperty.status).toBe(400);

      const postFloorPlan = await floorPlansRoute.POST(
        jsonRequest(`http://localhost/api/properties/${badId}/floor-plans`, "POST", {
          floor_plan_name: "A1",
          bedrooms: 1,
          bathrooms: 1,
        }),
        idContext(badId)
      );
      expect(postFloorPlan.status).toBe(400);

      const putLocatorNotes = await locatorNotesRoute.PUT(
        jsonRequest(`http://localhost/api/properties/${badId}/locator-notes`, "PUT", {
          management_company: "Test Mgmt",
        }),
        idContext(badId)
      );
      expect(putLocatorNotes.status).toBe(400);

      const postVerify = await verifyRoute.POST(
        jsonRequest(`http://localhost/api/properties/${badId}/verify`, "POST", {
          minimum_price: 1400,
          verification_status: "VERIFIED",
          source_name: "Leasing office",
          source_type: "LEASING_OFFICE",
        }),
        idContext(badId)
      );
      expect(postVerify.status).toBe(400);
    });
  });

  describe("UUID validation on Server Component pages", () => {
    it("calls notFound() on ClientDetailPage for malformed UUID", async () => {
      await expect(
        ClientDetailPage({ params: Promise.resolve({ id: "not-a-uuid" }) })
      ).rejects.toBeInstanceOf(NextNotFoundError);
    });

    it("calls notFound() on PropertyDetailPage for malformed UUID", async () => {
      await expect(
        PropertyDetailPage({ params: Promise.resolve({ id: "not-a-uuid" }) })
      ).rejects.toBeInstanceOf(NextNotFoundError);
    });

    it("ignores malformed clientId query param on DashboardSearchPage without throwing", async () => {
      const element = await DashboardSearchPage({
        searchParams: Promise.resolve({ clientId: "not-a-uuid" }),
      });
      expect(element).toBeTruthy();
      expect((element as { props: { initialClientId?: string } }).props.initialClientId).toBeUndefined();
    });
  });

  describe("Date validation", () => {
    it.each(["not-a-date", "2027-02-30", "2027-02-30T14:00:00Z", "February 2027", "   "])(
      "returns 400 from POST /api/tasks for invalid due_date %j",
      async (due_date) => {
        const res = await tasksRoute.POST(
          jsonRequest("http://localhost/api/tasks", "POST", {
            title: "Follow up",
            due_date,
          })
        );
        expect(res.status).toBe(400);
      }
    );

    it("rejects direct createTaskRecord call with invalid due_date without throwing RangeError", async () => {
      await expect(
        createTaskRecord(authUserId, profileId, {
          title: "Direct bad date",
          due_date: "not-a-date",
        })
      ).rejects.toThrow(/Invalid due date/);
    });

    it.each(["not-a-date", "2027-02-30", "03/15/2027"])(
      "returns 400 from PATCH /api/clients/[id] for invalid lease dates %j",
      async (badDate) => {
        const resStart = await clientByIdRoute.PATCH(
          jsonRequest(`http://localhost/api/clients/${clientId}`, "PATCH", {
            lease_start_date: badDate,
          }),
          idContext(clientId)
        );
        expect(resStart.status).toBe(400);

        const resEnd = await clientByIdRoute.PATCH(
          jsonRequest(`http://localhost/api/clients/${clientId}`, "PATCH", {
            lease_end_date: badDate,
          }),
          idContext(clientId)
        );
        expect(resEnd.status).toBe(400);
      }
    );

    it.each(["not-a-date", "2027-02-29", "February 2027"])(
      "returns 400 from POST /api/commissions for invalid dates %j",
      async (badDate) => {
        const resMoveIn = await commissionsRoute.POST(
          jsonRequest("http://localhost/api/commissions", "POST", {
            monthly_rent: 1800,
            referral_type: "ESCORT",
            commission_pct: 100,
            move_in_date: badDate,
          })
        );
        expect(resMoveIn.status).toBe(400);

        const resLeaseEnd = await commissionsRoute.POST(
          jsonRequest("http://localhost/api/commissions", "POST", {
            monthly_rent: 1800,
            referral_type: "ESCORT",
            commission_pct: 100,
            lease_end_date: badDate,
          })
        );
        expect(resLeaseEnd.status).toBe(400);
      }
    );
  });

  describe("Array bounds", () => {
    it("returns 400 for oversized preferred_locations on POST and PATCH clients", async () => {
      const tooMany = Array.from({ length: 21 }, (_, i) => `Area ${i}`);
      const tooLong = ["a".repeat(81)];

      for (const preferred_locations of [tooMany, tooLong]) {
        const createRes = await clientsRoute.POST(
          jsonRequest("http://localhost/api/clients", "POST", {
            full_name: "Oversized Locations",
            preferred_locations,
          })
        );
        expect(createRes.status).toBe(400);

        const updateRes = await clientByIdRoute.PATCH(
          jsonRequest(`http://localhost/api/clients/${clientId}`, "PATCH", {
            preferred_locations,
          }),
          idContext(clientId)
        );
        expect(updateRes.status).toBe(400);
      }
    });

    it("returns 400 for oversized amenities on POST and PATCH properties", async () => {
      const tooMany = Array.from({ length: 31 }, (_, i) => `Amenity ${i}`);
      const tooLong = ["x".repeat(81)];

      for (const amenities of [tooMany, tooLong]) {
        const createRes = await propertiesRoute.POST(
          jsonRequest("http://localhost/api/properties", "POST", {
            property_name: "Oversized Amenities Flats",
            address: "200 Main St",
            city: "Dallas",
            postal_code: "75201",
            amenities,
          })
        );
        expect(createRes.status).toBe(400);

        const updateRes = await propertyByIdRoute.PATCH(
          jsonRequest(`http://localhost/api/properties/${propertyId}`, "PATCH", {
            amenities,
          }),
          idContext(propertyId)
        );
        expect(updateRes.status).toBe(400);
      }
    });
  });

  describe("Valid UI payloads still pass", () => {
    it.each([
      "2027-03-15",
      "2027-03-15T14:00:00Z",
      "2027-03-15T09:00:00-05:00",
      null,
      "",
    ])("POST /api/tasks accepts valid due_date %j", async (due_date) => {
      const res = await tasksRoute.POST(
        jsonRequest("http://localhost/api/tasks", "POST", {
          client_id: clientId,
          title: `Valid task ${String(due_date)}`,
          due_date,
        })
      );
      expect(res.status, await res.clone().text()).toBe(201);
    });

    it("POST /api/clients accepts free-text move_in_date and 20x80 preferred_locations", async () => {
      const locations = Array.from({ length: 20 }, (_, i) =>
        `${i}-`.padEnd(80, "a")
      );
      const res = await clientsRoute.POST(
        jsonRequest("http://localhost/api/clients", "POST", {
          full_name: "Boundary Client",
          email: null,
          phone: null,
          status: "New Lead",
          move_in_date: "February 2027",
          budget_max: 1850,
          bedroom_count: 1,
          preferred_locations: locations,
          notes: null,
        })
      );
      expect(res.status, await res.clone().text()).toBe(201);
    });

    it("PATCH /api/clients/[id] accepts UI lease renewal and blank date payloads", async () => {
      const resWithDates = await clientByIdRoute.PATCH(
        jsonRequest(`http://localhost/api/clients/${clientId}`, "PATCH", {
          status: "Leased",
          leased_property_id: "",
          lease_start_date: "2027-03-01",
          lease_end_date: "2028-02-29",
        }),
        idContext(clientId)
      );
      expect(resWithDates.status, await resWithDates.clone().text()).toBe(200);

      const resBlank = await clientByIdRoute.PATCH(
        jsonRequest(`http://localhost/api/clients/${clientId}`, "PATCH", {
          lease_start_date: "",
          lease_end_date: "",
        }),
        idContext(clientId)
      );
      expect(resBlank.status, await resBlank.clone().text()).toBe(200);
    });

    it("POST /api/commissions accepts ISO dates and null dates from UI", async () => {
      const resWithDates = await commissionsRoute.POST(
        jsonRequest("http://localhost/api/commissions", "POST", {
          client_id: clientId,
          property_id: propertyId,
          monthly_rent: 1800,
          lease_term_months: 12,
          referral_type: "ESCORT",
          commission_pct: 100,
          flat_bonus_amount: 0,
          brokerage_split_pct: 80,
          expected_payout_days: 45,
          move_in_date: "2027-03-01",
          lease_end_date: "2028-02-29",
          property_accounting_email: "",
          guest_card_confirmed: false,
          notes: null,
        })
      );
      expect(resWithDates.status, await resWithDates.clone().text()).toBe(201);

      const resNullDates = await commissionsRoute.POST(
        jsonRequest("http://localhost/api/commissions", "POST", {
          client_id: null,
          property_id: propertyId,
          monthly_rent: 1800,
          lease_term_months: 12,
          referral_type: "ESCORT",
          commission_pct: 100,
          flat_bonus_amount: 0,
          brokerage_split_pct: 80,
          expected_payout_days: 45,
          move_in_date: null,
          lease_end_date: null,
          property_accounting_email: "",
          guest_card_confirmed: false,
          notes: null,
        })
      );
      expect(resNullDates.status, await resNullDates.clone().text()).toBe(201);
    });

    it("POST and PATCH properties accept default UI amenities and 30x80 amenities", async () => {
      const createRes = await propertiesRoute.POST(
        jsonRequest("http://localhost/api/properties", "POST", {
          property_name: "Boundary Property",
          address: "300 Main St",
          city: "Dallas",
          state: "TX",
          postal_code: "75201",
          amenities: ["Gym", "Covered Parking", "Pool", "In-Unit Washer/Dryer"],
        })
      );
      expect(createRes.status, await createRes.clone().text()).toBe(201);
      const createdId = (await createRes.json()).property.id;

      const maxAmenities = Array.from({ length: 30 }, (_, i) =>
        `${i}-`.padEnd(80, "b")
      );
      const patchRes = await propertyByIdRoute.PATCH(
        jsonRequest(`http://localhost/api/properties/${createdId}`, "PATCH", {
          amenities: maxAmenities,
        }),
        idContext(createdId)
      );
      expect(patchRes.status, await patchRes.clone().text()).toBe(200);
    });
  });
});
