import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { POST as followUpPost } from "@/app/api/ai/follow-up/route";
import { DraftHardeningPanel } from "@/components/ui/draft-hardening-panel";
import * as authService from "@/lib/auth/service";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { hasGroundedProse } from "@/lib/provenance";
import {
  draftClientFollowUp,
  executeAndPersistAgentSearch,
  getOpenAiClient,
  resetOpenAiClientForTests,
} from "@/lib/services/ai-locator";
import { createClientRecord } from "@/lib/services/crm";
import {
  SMS_HARD_MAX_CHARS,
  buildChannelFollowUpDraft,
  buildFollowUpMatchRecord,
  calculateSmsSegments,
  dropNumberFromDraft,
  lintDraftNumbers,
} from "@/lib/services/draft-hardening";
import { hydratePropertiesFromExecutor } from "@/lib/services/properties";
import { formatDateShort } from "@/lib/utils";
import type {
  FollowUpClientContext,
  FollowUpMatchRecord,
  PropertyWithIntelligence,
} from "@/types/domain";
import { seedSharedProperty, withSystemActor } from "./helpers/system-fixtures";

function mockChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-t7-test",
      object: "chat.completion",
      created: 1700000000,
      model: "gpt-4o-mini",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

describe("T7 draft hardening", () => {
  let agentA = { authUserId: "", profileId: "", fullName: "Hannah Brooks" };
  let agentB = { authUserId: "", profileId: "", fullName: "Other Locator" };
  let clientId = "";
  let demoProperties: PropertyWithIntelligence[] = [];

  beforeAll(async () => {
    vi.stubEnv("PAI_TEST_DB_URI", "memory://");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
    await resetPgDatabaseForTests();

    const a = await authService.registerAgentAccount(
      {
        fullName: "Hannah Brooks",
        email: "t7-alpha@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    agentA = {
      authUserId: a.authUserId,
      profileId: a.profile.id,
      fullName: a.profile.full_name,
    };

    const b = await authService.registerAgentAccount(
      {
        fullName: "Other Locator",
        email: "t7-beta@local.invalid",
        password: "StrongPassword123!",
      },
      { skipCookie: true }
    );
    agentB = {
      authUserId: b.authUserId,
      profileId: b.profile.id,
      fullName: b.profile.full_name,
    };

    const client = await createClientRecord(agentA.authUserId, agentA.profileId, {
      full_name: "Jordan Rivera",
      budget_max: 2000,
      move_in_date: "February 2027",
      bedroom_count: 1,
    });
    clientId = client.id;

    // Seed structured fee_schedule & private locator_notes on a demo community
    // to confirm widened route passes fees and never leaks locator_notes.
    await withSystemActor(agentA.authUserId, async (tx) => {
      await tx.query(
        `UPDATE public.properties
         SET fee_schedule = $2::jsonb,
             last_verified_at = '2099-01-01T00:00:00Z'
         WHERE slug = $1`,
        [
          "mckinney-trail-lofts-demo",
          JSON.stringify({
            application_fee: 75,
            admin_fee: 175,
            trash_fee: 25,
          }),
        ]
      );
      await tx.query(
        `INSERT INTO public.property_locator_notes (
           property_id, send_commission_pct, escort_commission_pct, guest_card_rules
         )
         SELECT id, 125, 150, 'PRIVATE COMMISSION NOTE DO NOT LEAK'
         FROM public.properties
         WHERE slug = 'mckinney-trail-lofts-demo'
         ON CONFLICT (property_id) DO UPDATE
           SET send_commission_pct = 125,
               escort_commission_pct = 150,
               guest_card_rules = 'PRIVATE COMMISSION NOTE DO NOT LEAK'`
      );
    });

    await executeAndPersistAgentSearch(agentA.authUserId, agentA.profileId, {
      clientId,
      rawConversation:
        "1BR in Dallas under $2,000 with dog and covered parking for February 2027",
      criteriaOverrides: {
        preferred_cities: ["Dallas"],
        bedroom_count: 1,
        budget_max: 2000,
        pets_required: "dog",
        parking_required: true,
        move_in_month: 2,
        move_in_year: 2027,
        move_in_date: "February 2027",
      },
      forceMatch: true,
    });

    demoProperties = await hydratePropertiesFromExecutor(await getPgDatabase(), {
      onlyActive: true,
      includeLocatorNotes: true,
    });
    expect(demoProperties.filter((p) => p.is_demo_seed).length).toBe(8);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv("OPENAI_API_KEY", "");
    resetOpenAiClientForTests();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
    vi.unstubAllEnvs();
    resetOpenAiClientForTests();
  });

  it("widens POST /api/ai/follow-up with price/fee records and authoritative verification dates without leaking locator_notes or auto-sending", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const sessionSpy = vi
      .spyOn(authService, "getCurrentAgentSession")
      .mockResolvedValue({
        authUserId: agentA.authUserId,
        profile: {
          id: agentA.profileId,
          full_name: agentA.fullName,
        } as never,
      });

    // Email request
    const emailRes = await followUpPost(
      new Request("http://localhost/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, channel: "email" }),
      })
    );
    expect(emailRes.status).toBe(200);
    const emailData = (await emailRes.json()) as {
      draft: string;
      provider: string;
      channel: string;
      allowed_records: FollowUpMatchRecord[];
      client_context: FollowUpClientContext;
      citations: Array<{ source_field: string; formatted_value: string }>;
      lint: { clean: boolean; flags: unknown[] };
      metrics: { charCount: number; segmentCount: number };
    };

    expect(emailData.provider).toBe("deterministic-fallback");
    expect(emailData.channel).toBe("email");
    expect(emailData.lint.clean).toBe(true);
    expect(emailData.allowed_records.length).toBeGreaterThan(0);

    const mckinney = emailData.allowed_records.find((r) =>
      r.property_name.includes("McKinney Trail Lofts")
    )!;
    expect(mckinney).toBeDefined();
    expect(mckinney.min_rent).toBe(1445);
    expect(mckinney.price_records?.length).toBeGreaterThan(0);
    expect(mckinney.fee_entries?.map((f) => [f.key, f.amount])).toEqual([
      ["application_fee", 75],
      ["admin_fee", 175],
      ["trash_fee", 25],
    ]);
    // Uses latest VERIFIED source's last_checked_at, never properties.last_verified_at (2099).
    expect(mckinney.verification_date).toBeTruthy();
    expect(mckinney.verification_date).not.toContain("2099");
    expect(JSON.stringify(emailData)).not.toContain("locator_notes");
    expect(JSON.stringify(emailData)).not.toContain(
      "PRIVATE COMMISSION NOTE DO NOT LEAK"
    );

    // Email structural check: greeting, body (bullets + cited prices/fees), signoff.
    const emailSections = emailData.draft.split("\n\n");
    expect(emailSections.length).toBeGreaterThanOrEqual(4);
    expect(emailSections[0]).toBe("Hi Jordan,");
    expect(emailSections[emailSections.length - 1]).toBe("Best,\nHannah Brooks");
    expect(emailData.draft).toContain("recorded ");
    expect(emailData.draft).toContain("[floor_plans.pricing_min]");
    expect(emailData.draft).toContain("[properties.fee_schedule.application_fee]");
    expect(emailData.draft).not.toContain("2099");
    expect(hasGroundedProse(emailData.draft, [emailData.draft])).toBe(true);

    // SMS request
    const smsRes = await followUpPost(
      new Request("http://localhost/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, channel: "sms" }),
      })
    );
    expect(smsRes.status).toBe(200);
    const smsData = (await smsRes.json()) as {
      draft: string;
      channel: string;
      lint: { clean: boolean };
      metrics: { encoding: string; charCount: number; segmentCount: number; warnsAboveLimit: boolean };
    };
    expect(smsData.channel).toBe("sms");
    expect(smsData.draft.length).toBeLessThan(320);
    expect(smsData.draft.length).toBeLessThanOrEqual(SMS_HARD_MAX_CHARS);
    expect(smsData.draft).not.toContain("\n");
    expect(smsData.draft).toContain("recorded ");
    expect(smsData.draft).toContain("(floor_plans.pricing_min)");
    expect(smsData.lint.clean).toBe(true);
    expect(smsData.metrics.encoding).toBe("GSM-7");
    expect(smsData.metrics.segmentCount).toBeLessThanOrEqual(2);
    expect(smsData.metrics.warnsAboveLimit).toBe(false);
    expect(hasGroundedProse(smsData.draft, [smsData.draft])).toBe(true);

    // Email and SMS differ structurally.
    expect(emailData.draft).toContain("\n\n");
    expect(smsData.draft).not.toContain("\n\n");
    expect(emailData.draft).toContain("Best,\nHannah Brooks");
    expect(smsData.draft).not.toContain("Best,");

    // Validation & cross-tenant isolation & unauthenticated checks.
    const badRes = await followUpPost(
      new Request("http://localhost/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "not-a-uuid", channel: "sms" }),
      })
    );
    expect(badRes.status).toBe(400);

    sessionSpy.mockResolvedValue({
      authUserId: agentB.authUserId,
      profile: { id: agentB.profileId, full_name: agentB.fullName } as never,
    });
    const crossTenantRes = await followUpPost(
      new Request("http://localhost/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, channel: "sms" }),
      })
    );
    expect(crossTenantRes.status).toBe(404);

    sessionSpy.mockResolvedValue(null);
    const unauthRes = await followUpPost(
      new Request("http://localhost/api/ai/follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, channel: "sms" }),
      })
    );
    expect(unauthRes.status).toBe(401);

    // Zero outbound HTTP calls (no auto-send via Resend/SMS provider).
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("uses estimated marker when no VERIFIED source date exists", async () => {
    const unverifiedProp = await seedSharedProperty(agentA.authUserId, {
      property_name: "Unverified Draft Test",
      address: "900 Unverified Way",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      verification_status: "NEEDS_CONFIRMATION",
    });

    await withSystemActor(agentA.authUserId, async (tx) => {
      await tx.query(
        `INSERT INTO public.floor_plans (property_id, floor_plan_name, bedrooms, bathrooms, pricing_min, pricing_max, availability_status)
         VALUES ($1, 'U1', 1, 1, 1525, 1625, 'AVAILABLE')`,
        [unverifiedProp.id]
      );
    });

    const hydrated = await hydratePropertiesFromExecutor(await getPgDatabase(), {
      propertyId: unverifiedProp.id,
    });
    const record = buildFollowUpMatchRecord(hydrated[0], {
      property_id: unverifiedProp.id,
      property_name: unverifiedProp.property_name,
      city: "Dallas",
      verification_status: "NEEDS_CONFIRMATION",
    });
    expect(record.verification_date).toBeNull();

    const emailDraft = buildChannelFollowUpDraft(
      { full_name: "Jordan Rivera", budget_max: 1800, move_in_date: "March 2027" },
      [record],
      "email",
      { agentName: "Hannah Brooks" }
    );
    expect(emailDraft.draft).toContain("$1,525/mo (estimated)");
    expect(emailDraft.draft).not.toContain("(recorded ");
    expect(emailDraft.lint.clean).toBe(true);
  });

  it("calculates GSM-7 and UCS-2 SMS segment counts accurately and warns above 2 segments", () => {
    // GSM-7 exact boundaries
    expect(calculateSmsSegments("")).toEqual({
      charCount: 0,
      encoding: "GSM-7",
      unitCount: 0,
      segmentCount: 0,
      perSegmentLimit: 160,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("a".repeat(160))).toMatchObject({
      charCount: 160,
      encoding: "GSM-7",
      unitCount: 160,
      segmentCount: 1,
      perSegmentLimit: 160,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("a".repeat(161))).toMatchObject({
      charCount: 161,
      encoding: "GSM-7",
      unitCount: 161,
      segmentCount: 2,
      perSegmentLimit: 153,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("a".repeat(306))).toMatchObject({
      charCount: 306,
      encoding: "GSM-7",
      unitCount: 306,
      segmentCount: 2,
      perSegmentLimit: 153,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("a".repeat(307))).toMatchObject({
      charCount: 307,
      encoding: "GSM-7",
      unitCount: 307,
      segmentCount: 3,
      perSegmentLimit: 153,
      warnsAboveLimit: true,
    });

    // GSM-7 extended char (€, [, ]) counts as 2 septets and does not split across 153 boundary
    expect(calculateSmsSegments("a".repeat(152) + "€" + "a".repeat(10))).toMatchObject({
      charCount: 163,
      encoding: "GSM-7",
      unitCount: 164,
      segmentCount: 2,
      perSegmentLimit: 153,
      warnsAboveLimit: false,
    });

    // UCS-2 exact boundaries (em-dash triggers UCS-2)
    expect(calculateSmsSegments("—" + "a".repeat(69))).toMatchObject({
      charCount: 70,
      encoding: "UCS-2",
      unitCount: 70,
      segmentCount: 1,
      perSegmentLimit: 70,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("—" + "a".repeat(70))).toMatchObject({
      charCount: 71,
      encoding: "UCS-2",
      unitCount: 71,
      segmentCount: 2,
      perSegmentLimit: 67,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("—" + "a".repeat(133))).toMatchObject({
      charCount: 134,
      encoding: "UCS-2",
      unitCount: 134,
      segmentCount: 2,
      perSegmentLimit: 67,
      warnsAboveLimit: false,
    });
    expect(calculateSmsSegments("—" + "a".repeat(134))).toMatchObject({
      charCount: 135,
      encoding: "UCS-2",
      unitCount: 135,
      segmentCount: 3,
      perSegmentLimit: 67,
      warnsAboveLimit: true,
    });

    // Panel renders warning only above 2 segments
    const twoSegHtml = renderToStaticMarkup(
      <DraftHardeningPanel draft={"a".repeat(306)} channel="sms" />
    );
    expect(twoSegHtml).toContain("306 chars · 2 segments · GSM-7");
    expect(twoSegHtml).not.toContain("sms-segment-warning");

    const threeSegHtml = renderToStaticMarkup(
      <DraftHardeningPanel draft={"a".repeat(307)} channel="sms" />
    );
    expect(threeSegHtml).toContain("307 chars · 3 segments · GSM-7");
    expect(threeSegHtml).toContain("sms-segment-warning");
  });

  it("lints before render, flags injected fake fees (including a date-day collision), highlights them, and drops them cleanly", () => {
    const verifiedAt = "2026-12-27T12:00:00.000Z";
    const formattedDate = formatDateShort(verifiedAt);
    const clientCtx: FollowUpClientContext = {
      full_name: "Jordan Rivera",
      budget_max: 2000,
      move_in_date: "February 2027",
    };
    const record: FollowUpMatchRecord = {
      property_name: "McKinney Trail Lofts",
      city: "Dallas",
      verification_status: "VERIFIED",
      verification_date: verifiedAt,
      min_rent: 1445,
      rent_source_field: "floor_plans.pricing_min",
      fee_entries: [
        {
          key: "application_fee",
          label: "Application fee",
          amount: 75,
          frequency: "one_time",
          source_field: "properties.fee_schedule.application_fee",
          verification_date: verifiedAt,
        },
      ],
    };

    const clean = buildChannelFollowUpDraft(clientCtx, [record], "email", {
      agentName: "Hannah Brooks",
    });
    expect(clean.lint.clean).toBe(true);
    expect(clean.lint.flags).toEqual([]);

    // Inject both a fake $399 amenity fee AND a fake $27 trash fee colliding with Dec 27, 2026.
    const injected = `${clean.draft}\n\nNote: includes a $399 mandatory amenity fee and a $27 trash fee verified ${formattedDate}.`;
    const lintResult = lintDraftNumbers(injected, clientCtx, [record]);
    expect(lintResult.clean).toBe(false);
    expect(lintResult.flags.map((f) => f.raw)).toEqual(["$399", "$27"]);
    expect(lintResult.flags.every((f) => f.isCurrency)).toBe(true);

    // Highlighted preview + one-click Drop number buttons rendered before user sends/logs.
    const panelHtml = renderToStaticMarkup(
      <DraftHardeningPanel
        draft={injected}
        channel="email"
        clientContext={clientCtx}
        allowedRecords={[record]}
        citations={clean.citations}
      />
    );
    expect(panelHtml).toContain("draft-number-lint-warning");
    expect(panelHtml).toContain('data-ungrounded-number="$399"');
    expect(panelHtml).toContain('data-ungrounded-number="$27"');
    expect(panelHtml).toContain('aria-label="Drop number $399"');
    expect(panelHtml).toContain('aria-label="Drop number $27"');
    expect(panelHtml).toContain("Drop number");

    // Drop $399 first -> only $27 remains flagged; drop $27 -> completely clean.
    const afterDrop1 = dropNumberFromDraft(injected, lintResult.flags[0]);
    expect(afterDrop1).not.toContain("$399");
    const relint1 = lintDraftNumbers(afterDrop1, clientCtx, [record]);
    expect(relint1.clean).toBe(false);
    expect(relint1.flags.map((f) => f.raw)).toEqual(["$27"]);

    const afterDrop2 = dropNumberFromDraft(afterDrop1, relint1.flags[0]);
    expect(afterDrop2).not.toContain("$27");
    expect(lintDraftNumbers(afterDrop2, clientCtx, [record]).clean).toBe(true);

    const cleanPanelHtml = renderToStaticMarkup(
      <DraftHardeningPanel
        draft={afterDrop2}
        channel="email"
        clientContext={clientCtx}
        allowedRecords={[record]}
        citations={clean.citations}
      />
    );
    expect(cleanPanelHtml).toContain("draft-number-lint-clean");
    expect(cleanPanelHtml).not.toContain("draft-number-lint-warning");
  });

  it("falls back to deterministic grounded draft when OpenAI injects an ungrounded fake fee", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test-t7");
    resetOpenAiClientForTests();
    const client = getOpenAiClient();
    if (!client) throw new Error("Expected OpenAI client");
    vi.spyOn(
      client as unknown as { fetch: typeof fetch },
      "fetch"
    ).mockImplementation(async () =>
      mockChatCompletionResponse(
        "Hi Jordan!\n\nMcKinney Trail Lofts has a $425 admin fee (estimated) [properties.fee_schedule.admin_fee].\n\nBest,\nHannah Brooks"
      )
    );

    const record: FollowUpMatchRecord = {
      property_name: "McKinney Trail Lofts",
      city: "Dallas",
      verification_status: "VERIFIED",
      verification_date: "2026-12-27T12:00:00.000Z",
      min_rent: 1445,
      rent_source_field: "floor_plans.pricing_min",
      fee_entries: [
        {
          key: "admin_fee",
          label: "Admin fee",
          amount: 175,
          frequency: "one_time",
          source_field: "properties.fee_schedule.admin_fee",
          verification_date: "2026-12-27T12:00:00.000Z",
        },
      ],
    };

    const result = await draftClientFollowUp(
      { full_name: "Jordan Rivera", budget_max: 2000, move_in_date: "February 2027" },
      [record],
      "email",
      { agentName: "Hannah Brooks" }
    );
    expect(result.provider).toBe("deterministic-fallback");
    expect(result.draft).not.toContain("$425");
    expect(result.draft).toContain("$175");
    expect(result.lint.clean).toBe(true);
  });
});
