import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const openAiState = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = {
      completions: {
        create: openAiState.create,
      },
    };
  },
}));

import {
  computeSoftBudget,
  computeStretchDelta,
  defaultShowStretch,
  formatStretchChipLabel,
  SOFT_BUDGET_CAP,
  SOFT_BUDGET_INFERRED_CONFIDENCE,
  SOFT_BUDGET_PCT,
  SOFT_BUDGET_ROUND_INCREMENT,
} from "@/lib/config/budget";
import {
  RenterChoiceCard,
  RenterStretchToggle,
} from "@/components/concierge/renter-concierge-experience";
import { registerAgentAccount } from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import {
  extractRenterPreferences,
  parseMoveInDateText,
  resetOpenAiClientForTests,
  searchProperties,
} from "@/lib/services/ai-locator";
import {
  createClientRecord,
  getClientProfileBundle,
  upsertRenterPreferences,
} from "@/lib/services/crm";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import {
  createSharedProperty,
  hydratePropertiesFromExecutor,
  updateSharedProperty,
} from "@/lib/services/properties";
import { renterChoice } from "@/lib/services/renter-choices";
import {
  extractedPreferencesSchema,
  propertyCreateSchema,
} from "@/lib/validations/schemas";
import type {
  ExtractedSearchCriteria,
  PropertyWithIntelligence,
} from "@/types/domain";

const T1_MIGRATION =
  "20261229030000_t1_criteria_provenance_verification_schema.sql";
const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");

const baseCriteria: ExtractedSearchCriteria = {
  preferred_cities: [],
  preferred_neighborhoods: [],
  commute_destination: null,
  maximum_commute_minutes: null,
  budget_min: null,
  budget_max: null,
  budget_soft: null,
  bedroom_count: null,
  bathroom_count: null,
  amenities: [],
  pet_requirements: null,
  pets_required: "unknown",
  parking_requirements: null,
  parking_required: null,
  lifestyle_preferences: null,
  move_in_date: null,
  move_in_month: null,
  move_in_year: null,
  move_in_flexible: false,
  additional_requirements: null,
  field_provenance: {},
};

describe("T1 migration on seeded PGlite DB", () => {
  it("applies cleanly, backfills move_in_year, defaults pets_required, preserves data, verification_status, and RLS", async () => {
    const pg = await PGlite.create();
    try {
      const migrationFiles = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql") && f < T1_MIGRATION)
        .sort();

      for (const file of migrationFiles) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
        await pg.transaction((tx) => tx.exec(sql));
      }

      // Confirm seeded demo properties from 0003 exist.
      const beforeProps = (
        await pg.query<{
          id: string;
          property_name: string;
          city: string;
          amenities: string[];
          is_demo_seed: boolean;
        }>(
          "SELECT id, property_name, city, amenities, is_demo_seed FROM public.properties ORDER BY id"
        )
      ).rows;
      expect(beforeProps.length).toBe(8);
      expect(beforeProps.every((p) => p.is_demo_seed)).toBe(true);

      // Seed agent, clients, and renter_preferences rows across diverse move_in_date inputs.
      const authUserId = randomUUID();
      const agentId = randomUUID();
      await pg.query(
        "INSERT INTO auth.users(id, email, encrypted_password) VALUES ($1, $2, 'fixture')",
        [authUserId, "t1-migration@local.invalid"]
      );
      await pg.query(
        "INSERT INTO public.profiles(id, auth_user_id, full_name, email, agent_slug) VALUES ($1, $2, $3, $4, $5)",
        [agentId, authUserId, "T1 Agent", "t1-migration@local.invalid", "t1-agent"]
      );

      const seededInputs = [
        { name: "Row 1", moveIn: "February 2027", expectedYear: 2027, budgetMax: 1500, pets: "1 dog", cities: ["Dallas"] },
        { name: "Row 2", moveIn: "2026-08-15", expectedYear: 2026, budgetMax: 1800, pets: "Cat", cities: ["Irving"] },
        { name: "Row 3", moveIn: "03/2028", expectedYear: 2028, budgetMax: 2100, pets: null, cities: ["Frisco"] },
        { name: "Row 4", moveIn: "Mid-February", expectedYear: null, budgetMax: 1400, pets: "No pets", cities: ["Dallas"] },
        { name: "Row 5", moveIn: "Immediate / ASAP", expectedYear: null, budgetMax: null, pets: null, cities: ["Fort Worth"] },
        { name: "Row 6", moveIn: null, expectedYear: null, budgetMax: 3000, pets: "2 dogs", cities: ["Addison"] },
      ];

      const prefIds: string[] = [];
      for (const row of seededInputs) {
        const clientId = randomUUID();
        const prefId = randomUUID();
        prefIds.push(prefId);
        await pg.query(
          "INSERT INTO public.clients(id, agent_id, full_name, move_in_date, budget_max) VALUES ($1, $2, $3, $4, $5)",
          [clientId, agentId, row.name, row.moveIn, row.budgetMax]
        );
        await pg.query(
          `INSERT INTO public.renter_preferences(id, client_id, agent_id, preferred_cities, budget_max, pet_requirements, move_in_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [prefId, clientId, agentId, row.cities, row.budgetMax, row.pets, row.moveIn]
        );
      }

      const snapshotPolicies = async () =>
        (
          await pg.query(
            "SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check FROM pg_policies ORDER BY 1,2,3"
          )
        ).rows;
      const snapshotVerificationConstraints = async () =>
        (
          await pg.query(
            `SELECT c.conrelid::regclass::text AS table_name, c.conname, pg_get_constraintdef(c.oid) AS def
             FROM pg_constraint c
             WHERE pg_get_constraintdef(c.oid) ILIKE '%verification_status%'
             ORDER BY 1,2`
          )
        ).rows;

      const policiesBefore = await snapshotPolicies();
      const verificationConstraintsBefore = await snapshotVerificationConstraints();

      // Apply T1 migration.
      const t1Sql = fs.readFileSync(path.join(MIGRATIONS_DIR, T1_MIGRATION), "utf8");
      await pg.transaction((tx) => tx.exec(t1Sql));

      // Verify zero RLS policy changes and verification_status constraints untouched.
      expect(await snapshotPolicies()).toEqual(policiesBefore);
      expect(await snapshotVerificationConstraints()).toEqual(
        verificationConstraintsBefore
      );

      // Verify zero data loss on properties.
      const afterProps = (
        await pg.query<{
          id: string;
          property_name: string;
          city: string;
          amenities: string[];
          is_demo_seed: boolean;
          verification_source: string | null;
          verified_at: string | null;
          fee_schedule: unknown;
        }>(
          "SELECT id, property_name, city, amenities, is_demo_seed, verification_source, verified_at, fee_schedule FROM public.properties ORDER BY id"
        )
      ).rows;
      expect(afterProps).toHaveLength(beforeProps.length);
      for (let i = 0; i < beforeProps.length; i++) {
        expect(afterProps[i]).toMatchObject(beforeProps[i]);
        expect(afterProps[i].verification_source).toBeNull();
        expect(afterProps[i].verified_at).toBeNull();
        expect(afterProps[i].fee_schedule).toBeNull();
      }

      // Verify single JSONB provenance column (not 40+ columns).
      const prefCols = (
        await pg.query<{ column_name: string; data_type: string }>(
          `SELECT column_name, data_type
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'renter_preferences'
           ORDER BY ordinal_position`
        )
      ).rows;
      expect(prefCols.length).toBeLessThan(30);
      expect(
        prefCols.find((c) => c.column_name === "field_provenance")?.data_type
      ).toBe("jsonb");
      expect(prefCols.some((c) => c.column_name === "move_in_date")).toBe(true);

      // Verify backfill, pets_required default, move_in_date preservation & parsing.
      const afterPrefs = (
        await pg.query<{
          id: string;
          preferred_cities: string[];
          budget_max: number | null;
          budget_soft: string | null;
          pet_requirements: string | null;
          pets_required: string;
          parking_required: boolean | null;
          move_in_date: string | null;
          move_in_month: number | null;
          move_in_year: number | null;
          move_in_flexible: boolean;
          field_provenance: Record<string, unknown>;
        }>("SELECT * FROM public.renter_preferences")
      ).rows;
      const byId = new Map(afterPrefs.map((r) => [r.id, r]));
      expect(afterPrefs).toHaveLength(seededInputs.length);

      for (let i = 0; i < seededInputs.length; i++) {
        const expected = seededInputs[i];
        const actual = byId.get(prefIds[i])!;
        expect(actual.move_in_date).toBe(expected.moveIn);
        expect(actual.move_in_year).toBe(expected.expectedYear);
        expect(actual.pets_required).toBe("unknown");
        expect(actual.budget_max).toBe(expected.budgetMax);
        expect(actual.budget_soft).toBeNull();
        expect(actual.parking_required).toBeNull();
        expect(actual.move_in_flexible).toBe(false);
        expect(actual.pet_requirements).toBe(expected.pets);
        expect(actual.preferred_cities).toEqual(expected.cities);
        expect(actual.field_provenance).toEqual({});
        expect(parseMoveInDateText(actual.move_in_date).year).toBe(
          expected.expectedYear
        );
      }

      // Verify parseMoveInDateText extracts month/year/flexible cleanly.
      expect(parseMoveInDateText("February 2027")).toEqual({
        month: 2,
        year: 2027,
        flexible: false,
      });
      expect(parseMoveInDateText("2026-08-15")).toEqual({
        month: 8,
        year: 2026,
        flexible: false,
      });
      expect(parseMoveInDateText("03/2028")).toEqual({
        month: 3,
        year: 2028,
        flexible: false,
      });
      expect(parseMoveInDateText("Mid-February")).toEqual({
        month: 2,
        year: null,
        flexible: false,
      });
      expect(parseMoveInDateText("Flexible")).toEqual({
        month: null,
        year: null,
        flexible: true,
      });

      // Verify properties enum and jsonb check constraints.
      const propId = afterProps[0].id;
      for (const source of ["leasing_office", "mls", "website", "manual"]) {
        await pg.query(
          "UPDATE public.properties SET verification_source = $1::public.verification_source, verified_at = NOW(), fee_schedule = $2::jsonb WHERE id = $3",
          [source, JSON.stringify({ application_fee: 75 }), propId]
        );
      }
      await expect(
        pg.query(
          "UPDATE public.properties SET verification_source = 'invalid_source'::public.verification_source WHERE id = $1",
          [propId]
        )
      ).rejects.toThrow();
      await expect(
        pg.query(
          "UPDATE public.properties SET fee_schedule = '[]'::jsonb WHERE id = $1",
          [propId]
        )
      ).rejects.toThrow();
    } finally {
      await pg.close();
    }
  });
});

describe("T1 schema validation, persistence, and soft budget behavior", () => {
  let demoProperties: PropertyWithIntelligence[] = [];

  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.OPENAI_API_KEY;
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();
    const db = await getPgDatabase();
    demoProperties = await hydratePropertiesFromExecutor(db, { onlyActive: true });
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    resetOpenAiClientForTests();
    openAiState.create.mockReset();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  it("validates full criteria & property payloads with all new fields and rejects invalid values", async () => {
    const fullCriteria = {
      preferred_cities: ["Dallas"],
      preferred_neighborhoods: ["Uptown"],
      commute_destination: "Downtown Dallas",
      maximum_commute_minutes: 25,
      budget_min: 1200,
      budget_max: 1500,
      budget_soft: computeSoftBudget(1500),
      bedroom_count: 1,
      bathroom_count: 1,
      amenities: ["Gym", "Pool"],
      pet_requirements: "1 dog, 40 lbs",
      pets_required: "dog" as const,
      parking_requirements: "Covered",
      parking_required: true,
      lifestyle_preferences: "Close to transit",
      move_in_date: "March 2027",
      move_in_month: 3,
      move_in_year: 2027,
      move_in_flexible: false,
      additional_requirements: "Balcony preferred",
      field_provenance: {
        budget_max: {
          source_span: "around $1,500",
          confidence: 1,
          method: "literal" as const,
        },
        budget_soft: {
          source_span: "around $1,500",
          confidence: SOFT_BUDGET_INFERRED_CONFIDENCE,
          method: "inferred" as const,
        },
        pets_required: {
          source_span: "1 dog, 40 lbs",
          confidence: 1,
          method: "literal" as const,
        },
      },
    };

    const parsedCriteria = extractedPreferencesSchema.safeParse(fullCriteria);
    expect(parsedCriteria.success).toBe(true);
    if (!parsedCriteria.success) return;

    // Invalid criteria bounds/enums reject
    expect(
      extractedPreferencesSchema.safeParse({ ...fullCriteria, move_in_month: 0 }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({ ...fullCriteria, move_in_month: 13 }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({ ...fullCriteria, pets_required: "bird" }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({ ...fullCriteria, budget_soft: -10 }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({
        ...fullCriteria,
        field_provenance: {
          budget_soft: { source_span: "x", confidence: 1.5, method: "inferred" },
        },
      }).success
    ).toBe(false);
    expect(
      extractedPreferencesSchema.safeParse({
        ...fullCriteria,
        field_provenance: {
          budget_soft: { source_span: "x", confidence: 0.5, method: "guessed" },
        },
      }).success
    ).toBe(false);

    // Round-trip through upsertRenterPreferences and getClientProfileBundle
    const agent = await registerAgentAccount(
      {
        fullName: "T1 Persistence Agent",
        email: "t1-persist@local.invalid",
        password: "StrongPassword123!",
        agentSlug: "t1-persist",
      },
      { skipCookie: true }
    );
    const client = await createClientRecord(agent.authUserId, agent.profile.id, {
      full_name: "T1 Client",
    });

    const saved = await upsertRenterPreferences(
      agent.authUserId,
      agent.profile.id,
      client.id,
      parsedCriteria.data
    );
    expect(typeof saved.budget_soft).toBe("number");
    expect(saved.budget_soft).toBe(computeSoftBudget(1500));
    expect(saved.move_in_month).toBe(3);
    expect(saved.move_in_year).toBe(2027);
    expect(saved.move_in_flexible).toBe(false);
    expect(saved.pets_required).toBe("dog");
    expect(saved.parking_required).toBe(true);
    expect(saved.field_provenance).toEqual(fullCriteria.field_provenance);

    const bundle = await getClientProfileBundle(agent.authUserId, client.id);
    expect(bundle?.preferences?.budget_soft).toBe(computeSoftBudget(1500));
    expect(bundle?.preferences?.pets_required).toBe("dog");
    expect(bundle?.preferences?.field_provenance).toEqual(
      fullCriteria.field_provenance
    );

    // Property schema validation & persistence
    const validProperty = {
      property_name: "T1 Verified Lofts",
      address: "100 Elm St",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      verification_source: "leasing_office" as const,
      verified_at: "2026-12-28T16:00:00Z",
      fee_schedule: {
        application_fee: 75,
        admin_fee: 175,
        pet_rent: 25,
        notes: "Confirmed via phone",
      },
    };
    const parsedProp = propertyCreateSchema.safeParse(validProperty);
    expect(parsedProp.success).toBe(true);
    expect(
      propertyCreateSchema.safeParse({
        ...validProperty,
        verification_source: "rumor",
      }).success
    ).toBe(false);

    const created = await createSharedProperty(
      agent.authUserId,
      {
        ...parsedProp.data!,
        website_url: null,
        source_url: null,
        verified_at: parsedProp.data!.verified_at || null,
      },
      "local-admin"
    );
    expect(created.verification_source).toBe("leasing_office");
    expect(created.verified_at).toBeTruthy();
    expect(created.fee_schedule).toEqual(validProperty.fee_schedule);

    const updated = await updateSharedProperty(
      agent.authUserId,
      created.id,
      {
        verification_source: "mls",
        fee_schedule: { application_fee: 65, admin_fee: 150 },
      },
      "local-admin"
    );
    expect(updated?.verification_source).toBe("mls");
    expect(updated?.fee_schedule).toEqual({
      application_fee: 65,
      admin_fee: 150,
    });
  });

  it("enforces soft budget cap formula and constants at $900, $1,500, $1,600, and $3,000", () => {
    const expectedFor = (max: number) =>
      Math.min(
        Math.ceil(
          Math.round(max * (1 + SOFT_BUDGET_PCT) * 100) /
            100 /
            SOFT_BUDGET_ROUND_INCREMENT
        ) * SOFT_BUDGET_ROUND_INCREMENT,
        max + SOFT_BUDGET_CAP
      );

    expect(computeSoftBudget(900)).toBe(expectedFor(900));
    expect(computeSoftBudget(900)).toBe(1000);
    expect(computeSoftBudget(1500)).toBe(expectedFor(1500));
    expect(computeSoftBudget(1500)).toBe(1650);
    expect(computeSoftBudget(1600)).toBe(expectedFor(1600));
    expect(computeSoftBudget(1600)).toBe(1775);
    expect(computeSoftBudget(3000)).toBe(expectedFor(3000));
    expect(computeSoftBudget(3000)).toBe(3000 + SOFT_BUDGET_CAP);
    expect(computeSoftBudget(3000)).toBe(3200);
  });

  it.each([
    ["around", "Looking in Dallas around $1,500", 1500],
    ["about", "Looking in Dallas about $900", 900],
    ["roughly", "Looking in Dallas roughly $1,600", 1600],
    ["ideally", "Ideally $3,000 in Dallas", 3000],
    ["budget is", "My budget is $1,500 in Dallas", 1500],
    ["somewhere near", "Somewhere near $1,500 for a 1BR", 1500],
  ])("soft phrase %j expands budget_soft with inferred provenance", async (_label, utterance, max) => {
    const { preferences } = await extractRenterPreferences(utterance);
    expect(preferences.budget_max).toBe(max);
    expect(preferences.budget_soft).toBe(computeSoftBudget(max));
    expect(preferences.field_provenance?.budget_soft).toEqual({
      source_span: expect.any(String),
      confidence: SOFT_BUDGET_INFERRED_CONFIDENCE,
      method: "inferred",
    });
  });

  it.each([
    ["max", "1BR in Dallas max $1,500"],
    ["under", "1BR in Dallas under $1,500"],
    ["up to", "1BR in Dallas up to $1,500"],
    ["can't go over", "1BR in Dallas, can't go over $1,500"],
    ["ceiling", "1BR in Dallas, ceiling $1,500"],
    ["bare amount", "1BR in Dallas $1,500"],
    ["budget is ... max", "My budget is $1,500 max"],
    ["budget is under", "My budget is under $1,500"],
    ["max budget is", "Max budget is $1,500"],
    ["ideally under", "Ideally under $1,500"],
  ])("firm phrase %j does not expand budget_soft", async (_label, utterance) => {
    const { preferences } = await extractRenterPreferences(utterance);
    expect(preferences.budget_max).toBe(1500);
    expect(preferences.budget_soft).toBeNull();
    expect(preferences.field_provenance?.budget_soft).toBeUndefined();
  });

  it("clears prior soft budget on a firm follow-up and blocks OpenAI from expanding firm language", async () => {
    const turn1 = await extractRenterPreferences("1BR in Dallas around $1,500");
    expect(turn1.preferences.budget_soft).toBe(computeSoftBudget(1500));

    const turn2 = await extractRenterPreferences(
      "Actually, I can't go over $1,400",
      turn1.preferences
    );
    expect(turn2.preferences.budget_max).toBe(1400);
    expect(turn2.preferences.budget_soft).toBeNull();
    expect(turn2.preferences.field_provenance?.budget_soft).toBeUndefined();

    // Even if OpenAI returns a budget_soft on firm language, the deterministic guard strips it.
    process.env.OPENAI_API_KEY = "sk-test-fake";
    resetOpenAiClientForTests();
    openAiState.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              preferred_cities: ["Dallas"],
              budget_max: 1500,
              budget_soft: 1700,
              pets_required: "unknown",
              field_provenance: {
                budget_soft: {
                  source_span: "under $1,500",
                  confidence: SOFT_BUDGET_INFERRED_CONFIDENCE,
                  method: "inferred",
                },
              },
            }),
          },
        },
      ],
    });
    const guarded = await extractRenterPreferences("1BR in Dallas under $1,500");
    expect(guarded.provider).toBe("openai");
    expect(guarded.preferences.budget_max).toBe(1500);
    expect(guarded.preferences.budget_soft).toBeNull();
    expect(guarded.preferences.field_provenance?.budget_soft).toBeUndefined();
  });

  it("filters on budget_soft, preserves scoring weights, and sorts stretch units below in-budget units", async () => {
    const bishopArts = demoProperties.find((p) =>
      p.property_name.includes("Bishop Courtyard")
    )!;
    const mckinney = demoProperties.find((p) =>
      p.property_name.includes("McKinney Trail")
    )!;
    const deepEllum = demoProperties.find((p) =>
      p.property_name.includes("Commerce East")
    )!;
    expect(bishopArts).toBeDefined();
    expect(mckinney).toBeDefined();
    expect(deepEllum).toBeDefined();

    // In seeded demo properties:
    // Bishop Courtyard Z1 1BR = $1,325
    // Commerce East C1 1BR = $1,375
    // McKinney Trail A1 1BR = $1,445
    // With budget_max = 1400, firm search passes Bishop ($1,325) & Commerce ($1,375) and fails McKinney ($1,445).
    const firmCriteria: ExtractedSearchCriteria = {
      ...baseCriteria,
      preferred_cities: ["Dallas"],
      bedroom_count: 1,
      budget_max: 1400,
      budget_soft: null,
    };
    const firmMatches = evaluateDeterministicMatches(firmCriteria, [
      bishopArts,
      deepEllum,
      mckinney,
    ]);
    const firmById = new Map(firmMatches.map((m) => [m.property_id, m]));
    expect(firmById.get(bishopArts.id)?.hard_requirement_passed).toBe(true);
    expect(firmById.get(deepEllum.id)?.hard_requirement_passed).toBe(true);
    expect(firmById.get(mckinney.id)?.hard_requirement_passed).toBe(false);

    // With budget_soft = computeSoftBudget(1400) = 1550, McKinney ($1,445) passes as stretch (+$45 over)
    // and sorts strictly after all in-budget units even if it has a higher match score.
    const softBudget = computeSoftBudget(1400);
    const softCriteria: ExtractedSearchCriteria = {
      ...firmCriteria,
      preferred_neighborhoods: ["Uptown"], // biases McKinney score higher than Bishop/Commerce
      budget_soft: softBudget,
    };
    const softMatches = evaluateDeterministicMatches(softCriteria, [
      mckinney,
      bishopArts,
      deepEllum,
    ]);
    const passing = softMatches.filter((m) => m.hard_requirement_passed);
    expect(passing.map((m) => m.property_id)).toEqual(
      expect.arrayContaining([bishopArts.id, deepEllum.id, mckinney.id])
    );
    const mckinneyMatch = passing.find((m) => m.property_id === mckinney.id)!;
    const bishopMatch = passing.find((m) => m.property_id === bishopArts.id)!;
    expect(mckinneyMatch.is_stretch).toBe(true);
    expect(mckinneyMatch.stretch_over_by).toBe(45);
    expect(mckinneyMatch.score_breakdown.budget).toBe(25); // scoring weight unchanged (0..25)
    expect(mckinneyMatch.match_score).toBeGreaterThan(bishopMatch.match_score);
    expect(passing[passing.length - 1].property_id).toBe(mckinney.id);
    expect(bishopMatch.is_stretch).toBe(false);
    expect(bishopMatch.stretch_over_by).toBeNull();

    // searchProperties also honors budget_soft when non-null.
    const demoCandidates = await searchProperties(softCriteria);
    expect(demoCandidates.length).toBeGreaterThan(0);

    // Stretch chip rendering on RenterChoiceCard + strict renter boundary.
    const stretchChoice = renterChoice(mckinneyMatch, softCriteria);
    const inBudgetChoice = renterChoice(bishopMatch, softCriteria);
    expect(stretchChoice).not.toHaveProperty("match_score");
    expect(stretchChoice).not.toHaveProperty("sources");
    expect(stretchChoice.is_stretch).toBe(true);
    expect(stretchChoice.stretch_over_by).toBe(45);

    const stretchHtml = renderToStaticMarkup(
      <RenterChoiceCard
        choice={stretchChoice}
        showStretch={true}
        saved={false}
        disablePick={false}
        tourSelected={false}
        onTogglePick={() => {}}
        onToggleTour={() => {}}
      />
    );
    expect(stretchHtml).toContain(formatStretchChipLabel(45));
    expect(stretchHtml).toContain("stretch, +$45 over");

    const inBudgetHtml = renderToStaticMarkup(
      <RenterChoiceCard
        choice={inBudgetChoice}
        showStretch={true}
        saved={false}
        disablePick={false}
        tourSelected={false}
        onTogglePick={() => {}}
        onToggleTour={() => {}}
      />
    );
    expect(inBudgetHtml).not.toContain("stretch, +$");

    // Verify stretch chip helper directly.
    expect(computeStretchDelta(1445, 1400, softBudget)).toBe(45);
    expect(computeStretchDelta(1400, 1400, softBudget)).toBeNull();
    expect(computeStretchDelta(softBudget + 1, 1400, softBudget)).toBeNull();
    expect(computeStretchDelta(1445, 1400, null)).toBeNull();
  });

  it("flips the show stretch toggle default with budget_soft nullability", () => {
    expect(defaultShowStretch(null)).toBe(false);
    expect(defaultShowStretch(undefined)).toBe(false);
    expect(defaultShowStretch(computeSoftBudget(1500))).toBe(true);

    const offHtml = renderToStaticMarkup(
      <RenterStretchToggle
        showStretch={defaultShowStretch(null)}
        budgetSoft={null}
        onToggle={() => {}}
      />
    );
    expect(offHtml).toContain("Show stretch");
    expect(offHtml).not.toContain('checked=""');

    const onHtml = renderToStaticMarkup(
      <RenterStretchToggle
        showStretch={defaultShowStretch(computeSoftBudget(1500))}
        budgetSoft={computeSoftBudget(1500)}
        onToggle={() => {}}
      />
    );
    expect(onHtml).toContain("Show stretch");
    expect(onHtml).toContain('checked=""');
    expect(onHtml).toContain("$1,650");
  });
});
