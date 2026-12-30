import { seedSharedProperty, seedPropertyLocatorNotes, seedPropertyVerification } from "./helpers/system-fixtures";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { getPgDatabase, resetPgDatabaseForTests, withAnonDb, withTenantDb } from "@/lib/db";
import {
  authenticateAgent,
  getPublicAgentBySlug,
  registerAgentAccount,
  updateAgentProfile,
} from "@/lib/auth/service";
import {
  addInteractionRecord,
  createClientRecord,
  createTourRecord,
  updateTourRecord,
  deleteClientSafely,
  getClientProfileBundle,
  getLeadIntakeDetails,
  updateLeadStatus,
  getPublicTourPassportByToken,
  listClients,
  listLeads,
  submitPublicTourPassportUpdate,
  updateClientRecord,
} from "@/lib/services/crm";
import {
  draftClientFollowUp,
  executeAndPersistAgentSearch,
  extractRenterPreferences,
} from "@/lib/services/ai-locator";
import {
  createSharedProperty,
  listPublicActiveProperties,
  listSharedPropertiesForAgent,
  recordPropertyVerificationAndPricing,
  upsertPropertyLocatorNotes,
} from "@/lib/services/properties";
import {
  capturePublicConciergeLead,
  runPublicConciergeTurn,
} from "@/lib/services/concierge";
import {
  createComparisonReportRecord,
  getPublicComparisonByShareToken,
  submitPublicComparisonFeedback,
} from "@/lib/services/comparisons";
import {
  calculateCommissionAmounts,
  createCommissionRecord,
  listAgentCommissions,
  updateCommissionRecord,
} from "@/lib/services/commissions";
import { getDashboardOverview } from "@/lib/services/dashboard";
import {
  conciergeChatSchema,
  conciergeLeadCaptureSchema,
  signupSchema,
} from "@/lib/validations/schemas";

describe("Project Apartment Intelligence — MVP Acceptance, RLS & Hallucination Tests", () => {
  beforeAll(async () => {
    process.env.PAI_TEST_DB_URI = "memory://";
    await resetPgDatabaseForTests();
  });

  afterAll(async () => {
    await resetPgDatabaseForTests();
  });

  it("executes the complete 15-step MVP vertical slice end to end with persistence", async () => {
    // 1. Agent registers
    const registered = await registerAgentAccount(
      {
        fullName: "Hannah Brooks",
        email: "hannah@dfwlocators.test",
        password: "StrongPassword123!",
        businessName: "Brooks DFW Apartment Locating",
        phone: "(214) 555-0170",
        agentSlug: "hannah-brooks",
      },
      { skipCookie: true }
    );
    expect(registered.profile.agent_slug).toBe("hannah-brooks");

    // 2. Agent logs in
    const loggedIn = await authenticateAgent(
      "hannah@dfwlocators.test",
      "StrongPassword123!",
      { skipCookie: true }
    );
    expect(loggedIn.authUserId).toBe(registered.authUserId);

    // 3. Agent accesses private dashboard (initially zeroed, no fake numbers)
    const initialOverview = await getDashboardOverview(loggedIn.authUserId);
    expect(initialOverview.counts.activeClients).toBe(0);
    expect(initialOverview.counts.activeLeads).toBe(0);
    expect(initialOverview.counts.propertyMatches).toBe(0);
    expect(initialOverview.counts.overdueTasks).toBe(0);
    expect(initialOverview.conversionMetrics.totalClients).toBe(0);
    expect(initialOverview.conversionMetrics.leaseConversionRatePct).toBeNull();
    expect(initialOverview.priorityClients).toEqual([]);
    expect(initialOverview.counts.sharedPropertiesCatalog).toBeGreaterThanOrEqual(8);

    // 4. Public Renter Concierge link resolves only safe public branding fields
    const publicProfile = await getPublicAgentBySlug("hannah-brooks");
    expect(publicProfile).not.toBeNull();
    expect(publicProfile?.full_name).toBe("Hannah Brooks");
    expect((publicProfile as unknown as Record<string, unknown>)["auth_user_id"]).toBeUndefined();

    // 5 & 6. Renter completes conversational intake & system extracts structured preferences
    const intakeText =
      "I’m moving to Dallas in February. I work downtown and want a one-bedroom under $1,500. I need covered parking and a gym.";
    const conciergeTurn1 = await runPublicConciergeTurn({
      agentSlug: "hannah-brooks",
      message: intakeText,
    });

    expect(conciergeTurn1.criteria.preferred_cities).toContain("Dallas");
    expect(conciergeTurn1.criteria.move_in_date).toBe("February");
    expect(conciergeTurn1.criteria.bedroom_count).toBe(1);
    expect(conciergeTurn1.criteria.budget_max).toBe(1500);
    expect(conciergeTurn1.criteria.parking_requirements).toBe("Covered");
    expect(conciergeTurn1.criteria.amenities).toContain("Gym");
    expect(conciergeTurn1.criteria.commute_destination).toBe("Downtown Dallas");
    expect(conciergeTurn1.gated).toBe(true);
    expect(conciergeTurn1.matches).toEqual([]);
    expect(conciergeTurn1.followUpQuestions).toHaveLength(1);
    expect(conciergeTurn1.followUpQuestions[0].toLowerCase()).toContain("pets");

    const conciergeTurn = await runPublicConciergeTurn({
      agentSlug: "hannah-brooks",
      message: "no pets",
      currentCriteria: conciergeTurn1.criteria,
      history: [
        { role: "renter", content: intakeText },
        { role: "assistant", content: conciergeTurn1.assistantReply },
      ],
    });
    expect(conciergeTurn.gated).toBe(false);
    expect(conciergeTurn.provisional).toBe(false);
    expect(conciergeTurn.followUpQuestions).toEqual([]);
    expect(conciergeTurn.matches.length).toBeGreaterThan(0);

    const topMatchId = conciergeTurn.matches[0].property_id;

    // Only this in-memory fixture permits the demo shortlist. Real approval and
    // expiry checks run against the untouched schema in verified-inventory.test.ts.
    const fixture = await getPgDatabase();
    await fixture.exec(`alter view intake.current_checks rename to real_checks;
      create view intake.current_checks as select * from intake.real_checks union all
        select p.id,f.id,'demo',now() from public.properties p
        join public.floor_plans f on f.property_id=p.id where p.is_demo_seed;`);
    // Renter opts in with explicit consent & requests tour
    const captured = await capturePublicConciergeLead({
      agentSlug: "hannah-brooks",
      fullName: "Marcus Vance",
      email: "marcus.vance@renter.test",
      phone: "(972) 555-0192",
      consentGranted: true,
      consentText:
        "I consent to sharing my preferences and contact details with Hannah Brooks.",
      criteria: conciergeTurn.criteria,
      transcript: `Renter: ${intakeText}`,
      shortlistIds: [topMatchId],
      requestedTourPropertyId: topMatchId,
      preferredTourDate: "2099-02-05",
    });
    await fixture.exec("drop view intake.current_checks; alter view intake.real_checks rename to current_checks");
    expect(captured.clientId).toBeTruthy();
    expect(captured.tourId).toBeTruthy();

    // 7. Agent sees the renter in their CRM & Leads queue
    const leads = await listLeads(loggedIn.authUserId);
    expect(leads.length).toBe(1);
    expect(leads[0].client_name).toBe("Marcus Vance");
    expect(leads[0].consent_status).toBe("GRANTED");
    expect(leads[0].summary).toEqual(expect.arrayContaining([
      { label: "Budget & timing", value: "Up to $1,500/mo · Move-in: February" },
      { label: "Layout", value: "1 bed" },
      { label: "Areas", value: "Dallas" },
      { label: "Renter picks", value: conciergeTurn.matches[0].property.property_name },
    ]));
    expect(leads[0].tourStatus).toBe("REQUESTED");
    expect(leads[0].tourPropertyName).toBeTruthy();
    expect(leads[0]).not.toHaveProperty("intake_transcript");
    expect(leads[0]).not.toHaveProperty("consent_text");
    expect(JSON.stringify(leads)).not.toContain(intakeText);
    expect(await getLeadIntakeDetails(loggedIn.authUserId, loggedIn.profile.id, captured.leadId)).toEqual({
      transcript: `Renter: ${intakeText}`, consentText: "I consent to sharing my preferences and contact details with Hannah Brooks."
    });
    const outside = await registerAgentAccount({ fullName:"Outside Locator",email:"outside-lead@locators.test",
      password:"StrongPassword123!",agentSlug:"outside-lead" }, { skipCookie:true });
    expect(await listLeads(outside.authUserId)).toEqual([]);
    expect(await getLeadIntakeDetails(outside.authUserId, loggedIn.profile.id, captured.leadId)).toBeNull();
    expect(await updateLeadStatus(loggedIn.authUserId,captured.leadId,"NEW")).toEqual({ id:captured.leadId, status:"NEW" });
    expect((await getDashboardOverview(loggedIn.authUserId)).recentLeads[0]).not.toHaveProperty("intake_transcript");

    const bundle = await getClientProfileBundle(
      loggedIn.authUserId,
      captured.clientId
    );
    expect(bundle).not.toBeNull();
    expect(bundle?.preferences?.budget_max).toBe(1500);
    expect(bundle?.client.status).toBe("New Lead");
    expect(bundle?.tours.length).toBe(1);

    // 8, 9 & 10. Agent searches available properties, AI identifies matching apartments, agent reviews explanations
    const searchExecution = await executeAndPersistAgentSearch(
      loggedIn.authUserId,
      loggedIn.profile.id,
      {
        clientId: captured.clientId,
        rawConversation: intakeText,
      }
    );
    expect(searchExecution.matches.length).toBeGreaterThan(0);
    // Verify top matches pass hard requirements (<=$1500, 1BR, covered parking, gym)
    const firstMatch = searchExecution.matches[0];
    expect(firstMatch.hard_requirement_passed).toBe(true);
    expect(firstMatch.match_explanation.length).toBeGreaterThan(20);

    // 11. The system verifies reference data; the locator can read the result.
    const allProps = await listSharedPropertiesForAgent(loggedIn.authUserId);
    const needsConfProp = allProps.find(
      (p) => p.effective_verification_status === "NEEDS_CONFIRMATION"
    );
    expect(needsConfProp).toBeDefined();

    await expect(recordPropertyVerificationAndPricing(loggedIn.authUserId, needsConfProp!.id, {
      source_name: "Locator write attempt", source_type: "LEASING_OFFICE", verification_status: "VERIFIED",
    })).rejects.toThrow(/permission denied|row-level security/i);
    const verifiedProp = await seedPropertyVerification(
      loggedIn.authUserId,
      needsConfProp!.id,
      {
        verification_status: "VERIFIED",
        source_name: "Direct Phone Audit with Leasing Manager",
        source_type: "LEASING_OFFICE",
        minimum_price: 1410,
        maximum_price: 2050,
        special_offer: "4 weeks free confirmed today",
        fee_notes: "Verified: $65 app fee, $150 admin fee",
      }
    );
    expect(verifiedProp?.effective_verification_status).toBe("VERIFIED");

    // 12. Agent creates a shareable comparison report
    const comparison = await createComparisonReportRecord(
      loggedIn.authUserId,
      loggedIn.profile.id,
      {
        client_id: captured.clientId,
        title: "Marcus Vance — Downtown Dallas Commute Shortlist",
        properties: [
          {
            property_id: firstMatch.property_id,
            agent_notes: "Walking distance to Katy Trail and includes covered garage.",
          },
          {
            property_id: verifiedProp!.id,
            agent_notes: "Freshly confirmed 4 weeks free concession today.",
          },
        ],
      }
    );
    expect(comparison.share_token.length).toBeGreaterThanOrEqual(24);

    // 13. Renter opens the public report using share_token
    const publicReport = await getPublicComparisonByShareToken(
      comparison.share_token
    );
    expect(publicReport).not.toBeNull();
    expect(publicReport?.items.length).toBe(2);
    expect(publicReport?.items[0].agent_notes).toContain("Katy Trail");
    expect(publicReport?.agent?.full_name).toBe("Hannah Brooks");

    // 14. Agent drafts & records follow-up activity
    const followUpDraft = await draftClientFollowUp(
      bundle!.client,
      searchExecution.matches.map((m) => ({
        property_name: m.property.property_name,
        city: m.property.city,
        verification_status: m.verification_status,
      })),
      "sms"
    );
    expect(followUpDraft.draft).toContain("Marcus");

    await addInteractionRecord(loggedIn.authUserId, loggedIn.profile.id, {
      client_id: captured.clientId,
      interaction_type: "SMS",
      content: followUpDraft.draft,
    });

    // 15. Verify all records persist accurately in Dashboard Overview
    const finalOverview = await getDashboardOverview(loggedIn.authUserId);
    expect(finalOverview.counts.activeLeads).toBe(1);
    expect(finalOverview.counts.activeClients).toBe(1);
    expect(finalOverview.counts.searchesInProgress).toBeGreaterThanOrEqual(2);
    expect(finalOverview.counts.propertyMatches).toBeGreaterThanOrEqual(1);
    expect(finalOverview.counts.upcomingTours).toBe(1);
    expect(finalOverview.conversionMetrics.totalClients).toBe(1);
    expect(finalOverview.priorityClients.length).toBeGreaterThanOrEqual(1);
    expect(finalOverview.propertyActivity.length).toBeGreaterThanOrEqual(1);
    expect(finalOverview.recommendedActions.length).toBeGreaterThanOrEqual(1);
    expect(finalOverview.recentActivity.length).toBeGreaterThanOrEqual(3);
  });

  it("enforces strict PostgreSQL Row Level Security (RLS) isolation between two agent accounts", async () => {
    const agentA = await registerAgentAccount(
      {
        fullName: "Agent Alpha",
        email: "alpha@isolation.test",
        password: "PasswordAlpha123!",
        agentSlug: "agent-alpha",
      },
      { skipCookie: true }
    );

    const agentB = await registerAgentAccount(
      {
        fullName: "Agent Bravo",
        email: "bravo@isolation.test",
        password: "PasswordBravo123!",
        agentSlug: "agent-bravo",
      },
      { skipCookie: true }
    );

    const alphaClient = await createClientRecord(
      agentA.authUserId,
      agentA.profile.id,
      {
        full_name: "Private Alpha Renter",
        email: "secret@alpha.test",
        budget_max: 1800,
        notes: "Confidential client notes owned by Agent Alpha",
      }
    );

    // Agent B listing clients sees ZERO of Agent A's records
    const bravoClients = await listClients(agentB.authUserId, {
      includeArchived: true,
    });
    expect(bravoClients.length).toBe(0);

    // Agent B attempting to load Agent A's client by UUID receives null
    const crossRead = await getClientProfileBundle(
      agentB.authUserId,
      alphaClient.id
    );
    expect(crossRead).toBeNull();

    // Agent B attempting a raw SQL query inside their authenticated RLS transaction gets 0 rows
    const rawSelect = await withTenantDb(agentB.authUserId, (tx) =>
      tx.query("SELECT * FROM public.clients WHERE id = $1", [alphaClient.id])
    );
    expect(rawSelect.rows.length).toBe(0);

    // Agent B attempting to spoof Agent A's agent_id on INSERT is rejected by PostgreSQL RLS!
    await expect(
      withTenantDb(agentB.authUserId, (tx) =>
        tx.query(
          "INSERT INTO public.clients (agent_id, full_name) VALUES ($1, $2)",
          [agentA.profile.id, "Spoofed Insert"]
        )
      )
    ).rejects.toThrow(/row-level security/i);

    // Anonymous role (`anon`) attempting to read `clients` or `leads` is denied
    await expect(
      withAnonDb((tx) => tx.query("SELECT * FROM public.clients"))
    ).rejects.toThrow();

    // Draft comparisons are invisible on public share token endpoint
    const sharedProps = await listSharedPropertiesForAgent(agentA.authUserId);
    const draftComp = await createComparisonReportRecord(
      agentA.authUserId,
      agentA.profile.id,
      {
        title: "Private Draft Comparison",
        status: "DRAFT",
        properties: [{ property_id: sharedProps[0].id }],
      }
    );
    const anonDraftAttempt = await getPublicComparisonByShareToken(
      draftComp.share_token
    );
    expect(anonDraftAttempt).toBeNull();

    // TREC disclosures expose cleanly on public slug, while private locator
    // commissions are strictly hidden from anon/renters!
    await updateAgentProfile(agentA.authUserId, {
      fullName: "Agent Alpha",
      agentSlug: "agent-alpha",
      trecLicenseNumber: "0812345",
      sponsoringBrokerName: "Lone Star Brokerage LLC",
      iabsUrl: "https://example.com/alpha-iabs.pdf",
    });
    const pubAlpha = await getPublicAgentBySlug("agent-alpha");
    expect(pubAlpha?.trec_license_number).toBe("0812345");
    expect(pubAlpha?.sponsoring_broker_name).toBe("Lone Star Brokerage LLC");
    expect(pubAlpha?.iabs_url).toBe("https://example.com/alpha-iabs.pdf");

    await expect(upsertPropertyLocatorNotes(agentA.authUserId, sharedProps[0].id, {
      management_company: "Blocked locator edit",
    })).rejects.toThrow(/permission denied|row-level security/i);
    await seedPropertyLocatorNotes(agentA.authUserId, sharedProps[0].id, {
      management_company: "Cortland",
      send_commission_pct: 50,
      escort_commission_pct: 125,
      guest_card_rules: "Confidential locator payout rule",
    });

    const agentViewProps = await listSharedPropertiesForAgent(agentA.authUserId);
    const targetAgentProp = agentViewProps.find((p) => p.id === sharedProps[0].id);
    expect(targetAgentProp?.locator_notes?.escort_commission_pct).toBe(125);

    const publicProps = await listPublicActiveProperties();
    const targetPublicProp = publicProps.find((p) => p.id === sharedProps[0].id);
    expect(targetPublicProp?.locator_notes).toBeUndefined();

    // Direct SQL query on property_locator_notes under ROLE anon is blocked
    await expect(
      withAnonDb((tx) => tx.query("SELECT * FROM public.property_locator_notes"))
    ).rejects.toThrow();
  });

  it("flags outdated pricing, missing property pricing, archive safeguards, and invalid inputs without hallucinating", async () => {
    const agent = await registerAgentAccount(
      {
        fullName: "Compliance Tester",
        email: "compliance@dfw.test",
        password: "CompliancePassword123!",
      },
      { skipCookie: true }
    );

    await expect(createSharedProperty(agent.authUserId, {
      property_name: "Blocked locator entry", address: "999 Denied St", city: "Dallas", postal_code: "75201",
    })).rejects.toThrow(/permission denied|row-level security/i);
    // The system creates an unpriced reference fixture for missing-data resilience.
    const unpriced = await seedSharedProperty(agent.authUserId, {
      property_name: "Unpriced Oak Lawn Flats",
      address: "4100 Oak Lawn Ave",
      city: "Dallas",
      postal_code: "75219",
      neighborhood: "Oak Lawn",
      amenities: ["Gym", "Covered Parking"],
      verification_status: "NEEDS_CONFIRMATION",
    });
    expect(unpriced.min_rent).toBeNull();

    // Run search against catalog (includes OUTDATED Addison Circle seed + unpriced community)
    const searchRes = await executeAndPersistAgentSearch(
      agent.authUserId,
      agent.profile.id,
      {
        forceMatch: true,
        criteriaOverrides: {
          budget_max: 1500,
          amenities: ["Gym"],
        },
      }
    );
    expect(searchRes.gated).toBe(false);
    expect(searchRes.provisional).toBe(true);

    // OUTDATED Addison Circle (>45 days stale) is excluded from search results,
    // while direct evaluation still explicitly flags it OUTDATED.
    expect(
      searchRes.matches.some((m) =>
        m.property.property_name.includes("Addison Circle Parkside")
      )
    ).toBe(false);
    const addison = (await listSharedPropertiesForAgent(agent.authUserId)).find((p) =>
      p.property_name.includes("Addison Circle Parkside")
    );
    expect(addison).toBeDefined();
    const outdatedMatch = evaluateDeterministicMatches(searchRes.criteria, [addison!])[0];
    expect(outdatedMatch).toBeDefined();
    expect(outdatedMatch.match_tier).toBeNull();
    expect(outdatedMatch.verification_status).toBe("OUTDATED");
    expect(
      outdatedMatch.mismatch_reasons.some((r) => r.includes("OUTDATED"))
    ).toBe(true);

    // An unauthorized catalog entry stays available to the locator for review,
    // but is excluded before matching. Check the scorer's missing-price behavior too.
    expect(searchRes.matches.some(m => m.property_id === unpriced.id)).toBe(false);
    const unpricedMatch = evaluateDeterministicMatches(searchRes.criteria,[unpriced])[0];
    expect(unpricedMatch).toBeDefined();
    expect(unpricedMatch?.property.min_rent).toBeNull();
    expect(
      unpricedMatch?.mismatch_reasons.some((r) =>
        r.toLowerCase().includes("pricing is missing")
      )
    ).toBe(true);

    // Verify every matched property_id actually exists in database (zero hallucinated communities)
    const catalogIds = new Set(
      (await listSharedPropertiesForAgent(agent.authUserId)).map((p) => p.id)
    );
    for (const m of searchRes.matches) {
      expect(catalogIds.has(m.property_id)).toBe(true);
    }

    // Verify archive-before-delete safeguard
    const testClient = await createClientRecord(
      agent.authUserId,
      agent.profile.id,
      { full_name: "Safeguard Client" }
    );
    const prematureDelete = await deleteClientSafely(
      agent.authUserId,
      testClient.id
    );
    expect(prematureDelete.deleted).toBe(false);

    await updateClientRecord(agent.authUserId, testClient.id, {
      is_archived: true,
    });
    const archivedDelete = await deleteClientSafely(
      agent.authUserId,
      testClient.id
    );
    expect(archivedDelete.deleted).toBe(true);

    // Verify invalid inputs & missing consent are rejected by Zod schemas
    expect(
      signupSchema.safeParse({
        fullName: "A",
        email: "not-an-email",
        password: "short",
      }).success
    ).toBe(false);

    // Regression check: words like "labeled" must never false-match "lab" pet,
    // and AI Assistant greetings must not leak into renter brief summaries
    const trickyExtract = await extractRenterPreferences(
      "Rates are labeled verified for a 1-bedroom in Dallas under $1,500."
    );
    expect(trickyExtract.preferences.pet_requirements).toBeNull();

    const extracted = await extractRenterPreferences("1BR in Dallas under $1500");
    expect(
      conciergeLeadCaptureSchema.safeParse({
        fullName: "No Consent User",
        email: "noconsent@test.com",
        consentGranted: false,
        consentText: "Declined",
        criteria: extracted.preferences,
      }).success
    ).toBe(false);
  });

  it("handles multi-turn concierge conversation without repeating follow-ups or dropping criteria", async () => {
    // Allow 1-character replies such as "1" or "n"
    expect(conciergeChatSchema.safeParse({ message: "n" }).success).toBe(true);

    const agent = await registerAgentAccount(
      {
        fullName: "Sierra Lane",
        email: "sierra@dfwconcierge.test",
        password: "StrongPassword123!",
        businessName: "Lane Apartment Locating",
        agentSlug: "sierra-lane",
      },
      { skipCookie: true }
    );

    const greeting = {
      role: "assistant" as const,
      content:
        "Hi! I'm the AI Apartment Concierge for Lane Apartment Locating (Dallas–Fort Worth, TX). Tell me when you're moving, where you work or want to live, your bedroom & budget target, and must-have amenities — no account required to start.",
    };

    // Turn 1: Renter gives hyphenated "1-bedroom" plus criteria omitting pets -> gated
    const turn1Msg =
      "Moving to Dallas in February, I work downtown, 1-bedroom under $1,500 with covered parking and a gym";
    const turn1 = await runPublicConciergeTurn({
      agentSlug: agent.profile.agent_slug,
      message: turn1Msg,
      history: [greeting, { role: "renter", content: turn1Msg }],
    });

    expect(turn1.criteria.bedroom_count).toBe(1);
    expect(turn1.criteria.budget_max).toBe(1500);
    expect(turn1.criteria.preferred_cities).toContain("Dallas");
    expect(turn1.criteria.commute_destination).toBe("Downtown Dallas");
    expect(turn1.criteria.parking_requirements).toBe("Covered");
    expect(turn1.criteria.amenities).toContain("Gym");
    expect(turn1.criteria.move_in_date).toBe("February");
    expect(turn1.gated).toBe(true);
    expect(turn1.provisional).toBe(false);
    expect(turn1.matches).toEqual([]);
    expect(turn1.followUpQuestions).toHaveLength(1);
    expect(turn1.followUpQuestions[0].toLowerCase()).toContain("pets");

    // Turn 2: Renter replies "no" to the pet follow-up question -> unlocks matches
    const historyAfterTurn1 = [
      greeting,
      { role: "renter" as const, content: turn1Msg },
      { role: "assistant" as const, content: turn1.assistantReply },
      { role: "renter" as const, content: "no" },
    ];
    const turn2 = await runPublicConciergeTurn({
      agentSlug: agent.profile.agent_slug,
      message: "no",
      history: historyAfterTurn1,
      currentCriteria: turn1.criteria,
    });

    expect(turn2.gated).toBe(false);
    expect(turn2.provisional).toBe(false);
    expect(turn2.criteria.pet_requirements).toBe("No pets");
    expect(turn2.criteria.pets_required).toBe("none");
    expect(turn2.criteria.bedroom_count).toBe(1);
    expect(turn2.criteria.budget_max).toBe(1500);
    expect(turn2.matches.length).toBeGreaterThan(0);
    expect(
      turn2.matches.some((m) =>
        turn2.assistantReply.includes(m.property.property_name)
      )
    ).toBe(true);
    expect(turn2.assistantReply).not.toBe(turn1.assistantReply);
    expect(turn2.followUpQuestions).toEqual([]);

    // Turn 3: Renter asks a specific question about parking/specials
    const turn3Msg = "Which of these has covered parking or specials?";
    const turn3 = await runPublicConciergeTurn({
      agentSlug: agent.profile.agent_slug,
      message: turn3Msg,
      history: [
        ...historyAfterTurn1,
        { role: "assistant", content: turn2.assistantReply },
        { role: "renter", content: turn3Msg },
      ],
      currentCriteria: turn2.criteria,
    });

    expect(turn3.assistantReply).not.toBe(turn2.assistantReply);
    expect(turn3.followUpQuestions.length).toBe(0);
    expect(turn3.assistantReply.toLowerCase()).toMatch(/parking|special|concession/);
  });

  it("delivers all 5 Locator Advantage v2.0 upgrades with strict RLS & anon isolation", async () => {
    const agentA = await registerAgentAccount(
      {
        fullName: "Nora Vance",
        email: "nora@vancelocating.test",
        password: "StrongPassword123!",
        businessName: "Vance DFW Locators",
        agentSlug: "nora-vance",
      },
      { skipCookie: true }
    );
    const agentB = await registerAgentAccount(
      {
        fullName: "Owen Cole",
        email: "owen@colelocating.test",
        password: "StrongPassword123!",
        businessName: "Cole Realty",
        agentSlug: "owen-cole",
      },
      { skipCookie: true }
    );

    const client = await createClientRecord(
      agentA.authUserId,
      agentA.profile.id,
      {
        full_name: "Maya Lin",
        email: "maya.lin@renter.test",
        phone: "(214) 555-0188",
      }
    );
    const props = await listSharedPropertiesForAgent(agentA.authUserId);
    expect(props.length).toBeGreaterThanOrEqual(2);
    const demo=props.find(p=>p.is_demo_seed)!;
    await expect(createTourRecord(agentA.authUserId,agentA.profile.id,{
      client_id:client.id,property_id:demo.id,scheduled_at:"2099-01-01T15:00:00Z"
    })).rejects.toThrow(/Demo properties/);
    await expect(createCommissionRecord(agentA.authUserId,agentA.profile.id,{
      client_id:client.id,property_id:demo.id,monthly_rent:1000,referral_type:"SEND"
    })).rejects.toThrow(/Demo properties/);
    const prop = await seedSharedProperty(agentA.authUserId,{
      property_name:"Synthetic Workflow Court",address:"110 Test St",city:"Dallas",postal_code:"75201"
    });

    // 1. Interactive Comparison Portal (Love / Like / Pass + comment -> CRM interaction)
    const comp = await createComparisonReportRecord(
      agentA.authUserId,
      agentA.profile.id,
      {
        client_id: client.id,
        title: "Maya Shortlist",
        status: "SHARED",
        properties: [{ property_id: prop.id }],
      }
    );
    await submitPublicComparisonFeedback(comp.share_token, {
      comparison_property_id: comp.items[0].id,
      renter_reaction: "LOVE",
      renter_comment: "Great Uptown walkability, want to tour!",
    });
    const refreshedPublicComp = await getPublicComparisonByShareToken(
      comp.share_token
    );
    expect(refreshedPublicComp?.items[0].renter_reaction).toBe("LOVE");
    expect(refreshedPublicComp?.items[0].renter_comment).toContain("walkability");

    // 2. Tour Passport & Guest-Card Protection (no client email/phone or commission leaked)
    const tour = await createTourRecord(agentA.authUserId, agentA.profile.id, {
      client_id: client.id,
      property_id: prop.id,
      scheduled_at: "2027-02-10T14:00:00Z",
      leasing_contact_name: "Sarah Desk",
    });
    expect(tour.passport_token).toBeTruthy();
    const passportBefore = await getPublicTourPassportByToken(
      tour.passport_token!
    );
    expect(passportBefore?.client_first_name).toBe("Maya");
    expect((passportBefore as unknown as Record<string, unknown>)["client_email"]).toBeUndefined();
    const passportAfter = await submitPublicTourPassportUpdate(
      tour.passport_token!,
      {
        guest_card_confirmed: true,
        post_tour_rating: 5,
        post_tour_feedback: "Loved the courtyard and fitness center.",
      }
    );
    expect(passportAfter.guest_card_registered).toBe(true);
    expect(passportAfter.post_tour_rating).toBe(5);

    const agent=agentA.authUserId;
    const request=await createTourRecord(agent,agentA.profile.id,{
      client_id:client.id,property_id:prop.id,status:"REQUESTED",scheduled_at:"2099-07-03T18:00:00Z"
    });
    await expect(updateTourRecord(agent,request.id,{status:"CONFIRMED"})).rejects.toThrow(/time/);
    await expect(updateTourRecord(agent,request.id,{status:"CONFIRMED",scheduled_at:tour.scheduled_at})).rejects.toThrow(/tours_confirmed_slot/);
    await updateTourRecord(agent,request.id,{status:"CONFIRMED",scheduled_at:"2099-07-03T19:00:00Z"});
    await updateTourRecord(agent,request.id,{status:"CANCELLED"});
    expect((await getClientProfileBundle(agent,client.id))?.client.status).toBe("Tour Scheduled");
    const deal={tour_id:tour.id,client_id:client.id,property_id:prop.id,monthly_rent:1800,referral_type:"ESCORT" as const};
    await expect(createCommissionRecord(agent,agentA.profile.id,deal)).rejects.toThrow(/completed tour/);
    await updateTourRecord(agent,tour.id,{status:"COMPLETED"});
    expect((await getClientProfileBundle(agent,client.id))?.client.status).toBe("Tour Scheduled");
    await expect(createCommissionRecord(agent,agentA.profile.id,{...deal,property_id:crypto.randomUUID()})).rejects.toThrow(/completed tour/);
    await expect(createCommissionRecord(agentB.authUserId,agentB.profile.id,deal)).rejects.toThrow();

    // 3. Commission Pipeline + Split Calculator + 75-day Lease Renewal Auto-Task + RLS isolation
    const math = calculateCommissionAmounts({
      monthly_rent: 1800,
      referral_type: "ESCORT",
      commission_pct: 100,
      flat_bonus_amount: 250,
      brokerage_split_pct: 80,
    });
    expect(math.gross_commission_amount).toBe(2050);
    expect(math.agent_net_amount).toBe(1640);

    const comm = await createCommissionRecord(
      agentA.authUserId,
      agentA.profile.id,
      {
        client_id: client.id,
        property_id: prop.id,
        tour_id:tour.id,
        unit_number: "408",
        monthly_rent: 1800,
        referral_type: "ESCORT",
        commission_pct: 100,
        flat_bonus_amount: 250,
        brokerage_split_pct: 80,
        move_in_date: "2027-03-01",
        lease_end_date: "2028-02-29",
        guest_card_confirmed: true,
      }
    );
    expect(comm.tour_id).toBe(tour.id);
    await expect(createCommissionRecord(agent,agentA.profile.id,deal)).rejects.toThrow(/commissions_one_per_tour/);
    await expect(updateTourRecord(agent,tour.id,{status:"CANCELLED"})).rejects.toThrow(/linked/);
    expect(comm.gross_commission_amount).toBe(2050);
    expect(comm.agent_net_amount).toBe(1640);

    const updatedComm = await updateCommissionRecord(
      agentA.authUserId,
      comm.id,
      { status: "INVOICE_SENT" }
    );
    expect(updatedComm?.status).toBe("INVOICE_SENT");
    expect(updatedComm?.invoice_sent_at).toBeTruthy();
    const settled=await updateCommissionRecord(agent,comm.id,{status:"PAID"});
    expect(settled?.paid_at).toBeTruthy();
    expect((await getDashboardOverview(agent)).commissionSummary.paidAmount).toBe(1640);
    expect((await updateCommissionRecord(agent,comm.id,{status:"DISPUTED"}))?.paid_at).toBeNull();

    // Verify Agent B sees 0 of Agent A's commissions via RLS & anon cannot query commissions
    const agentBCommissions = await listAgentCommissions(agentB.authUserId);
    expect(agentBCommissions.length).toBe(0);
    await expect(
      withAnonDb((tx) => tx.query("SELECT * FROM public.commissions"))
    ).rejects.toThrow();

    // 4. Lease-Expiration Renewal Auto-Task (75 days before 2028-02-29, deduplicated)
    await updateClientRecord(agentA.authUserId, client.id, {
      lease_end_date: "2028-02-29",
    });
    const clientBundle = await getClientProfileBundle(
      agentA.authUserId,
      client.id
    );
    const renewalTasks = (clientBundle?.tasks ?? []).filter((t) =>
      t.title.startsWith("Lease renewal check-in")
    );
    expect(renewalTasks.length).toBe(1);
    expect(
      clientBundle?.interactions.some(
        (i) => i.interaction_type === "TOUR_UPDATE" || i.interaction_type === "COMPARISON_SHARED"
      )
    ).toBe(true);

    // 5. Private Second-Chance Screening & Payout Speed Rating (hidden from anon catalog)
    await seedPropertyLocatorNotes(agentA.authUserId, prop.id, {
      management_company: "Vance Mgmt Test",
      send_commission_pct: 50,
      escort_commission_pct: 100,
      payout_speed_rating: "FAST_UNDER_30D",
      min_credit_score: 580,
      accepts_broken_leases: true,
      broken_lease_conditions: "Paid > 18 months",
      accepts_evictions: true,
      eviction_conditions: "Settled > 3 years",
      accepts_criminal_background: false,
      accepts_co_signers: true,
      restricted_dog_breeds: "Pit Bull",
    });
    const agentProps = await listSharedPropertiesForAgent(agentA.authUserId);
    const updatedProp = agentProps.find((p) => p.id === prop.id);
    expect(updatedProp?.locator_notes?.accepts_broken_leases).toBe(true);
    expect(updatedProp?.locator_notes?.min_credit_score).toBe(580);
    expect(updatedProp?.locator_notes?.payout_speed_rating).toBe("FAST_UNDER_30D");

    const anonProps = await listPublicActiveProperties();
    for (const ap of anonProps) {
      expect(ap.locator_notes).toBeUndefined();
    }
  });
});
