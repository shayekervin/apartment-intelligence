# Development Changelog

## 2026-12-27 · Local private pilot

- Verified the merged PR #4 security work against the local schema. Added administrator-only catalog writes, private property notes, explicit consent receipts, local session revocation and reduced renter projections.
- Preserved existing intake and match workflows. Added same-plan filtering, current comparison checks, booking evidence, canceled-tour history, lease attribution and a print-only invoice.
- Added `pnpm pilot`, `pnpm pilot:browser`, [practice instructions](PILOT_WALKTHROUGH.md) and [verification evidence](PILOT_QA.md). No merge, deployment or hosted migration took place in this pass.

## Historical entries

These describe previous milestones. In particular, the early hosted migration count, shared locator notes and renter guest-card controls have been superseded as descriptions of the current checkout. See [security](SECURITY.md) and [schema](DATABASE_SCHEMA.md) for present behavior.

## [2.0.0-locator-advantage] — 2026-12-10
### Added & Verified
- **Competitive Market Research (`docs/COMPETITIVE_RESEARCH.md`):** Documented DFW & Texas locator pain points and feature requests across comparable software platforms.
- **Multi-Turn AI Concierge Conversation Overhaul:** Wired full conversation `history` into extraction and a dedicated `generateConciergeReply` service (with OpenAI diagnostics, hyphenated layout parsing, contextual short-reply interpretation, follow-up topic deduplication, chat auto-scroll, and one-tap chips).
- **1. Interactive Comparison Portals (`comparison_properties` + `/comparisons/[shareToken]`):** Renters can mark communities **Love / Like / Pass** and leave comments that sync directly back to the locator's comparison dashboard and CRM interaction timeline via capability-gated RPC `submit_public_comparison_feedback`.
- **2. Commission Pipeline, Invoicing & Brokerage Split Studio (`public.commissions` + `/dashboard/commissions`):** Full tracking from `PENDING_MOVE_IN` → `INVOICE_SENT` → `OVERDUE` / `PAID`, auto-populated Send/Escort/Flat math, brokerage split take-home calculation, aging warnings, and one-click printable/copyable property invoices with TREC license details.
- **3. Guest-Card Protection & Mobile Tour Passports (`public.tours` + `/tours/[passportToken]`):** Auto-generated capability tokens (`passport_token`) on every tour, mobile renter itinerary with leasing contacts, prominent guest-card attribution safeguard, 1-tap renter guest-card confirmation, and 1–5 star post-tour feedback.
- **4. Lease-Expiration Renewal Tracker (`public.clients` + Dashboard Overview):** Recording `lease_end_date` automatically schedules a deduplicated 75-day pre-expiration renewal task and surfaces upcoming 120-day renewals on the main Overview dashboard.
- **5. Private Second-Chance Screening & Payout Speed Intelligence (`public.property_locator_notes`):** Added `payout_speed_rating`, `min_credit_score`, `accepts_broken_leases`, `accepts_evictions`, `accepts_criminal_background`, `accepts_co_signers`, and `restricted_dog_breeds` filters strictly isolated to authenticated locators (`REVOKE ALL FROM anon`).

## [1.2.0-trec-and-commissions] — 2026-12-10
### Added & Verified
- **Texas Real Estate Commission (TREC) Brokerage Compliance (`0006_trec_compliance_and_locator_commissions.sql`):**
  - Added `trec_license_number`, `sponsoring_broker_name`, `iabs_url`, and `consumer_protection_url` to `public.profiles`, editable in `/dashboard/settings`.
  - Added `<TrecComplianceFooter />` displaying agent license, sponsoring broker, TREC Consumer Protection Notice link, and TREC Information About Brokerage Services (IABS) link across `/search/[agentSlug]` and `/comparisons/[shareToken]`.
- **Private Locator-Only Commission & Guest-Card Intelligence (`public.property_locator_notes`):**
  - Added Send %, Escort %, flat bonus, management company, minimum income multiplier, and guest-card registration rules visible inside `/dashboard/properties`, `/dashboard/properties/[id]`, and `/dashboard/search`.
  - Enforced `REVOKE ALL FROM anon` + `FORCE ROW LEVEL SECURITY` (`TO authenticated`) so renters can never read locator commission rates or payout rules.

## [1.1.0-supabase-cloud] — 2026-12-09
### Added & Verified
- Provisioned dedicated Supabase Cloud project **`apartment-intelligence`** (`iyfsfnsmsqtktiihnvet`, region `us-east-2`) in organization **`ShayeOS`**.
- Deployed 5 PostgreSQL migrations (`0001_initial_schema`, `0002_rls_policies`, `0003_seed_demo_dfw_properties`, `0004_supabase_auth_and_public_rpcs`, `0005_revoke_anon_private_table_grants`) to Supabase Cloud:
  - Added `private.handle_new_auth_user` trigger on `auth.users` for atomic profile & unique slug creation upon Supabase Auth signup.
  - Added capability-gated `public.get_public_agent_by_slug`, `public.get_public_comparison_by_token`, and consent-enforced `public.capture_public_concierge_lead` RPCs so zero `service_role` keys are required in application servers.
  - Revoked default `anon` table privileges on all 11 private CRM and comparison tables for defense-in-depth alongside `FORCE ROW LEVEL SECURITY`.
- Configured `.env.local` with `https://iyfsfnsmsqtktiihnvet.supabase.co` and modern publishable key (`sb_publishable_...`), wired all 7 server domain modules to `@supabase/ssr`, and verified live multi-account Supabase JWT RLS isolation (`Alpha clients: 1`, `Bravo clients: 0`, cross-tenant spoofed insert rejected by Postgres RLS).

## [1.0.0-mvp] — 2026-12-09
### Verified & Fixed (Sprint 6 UAT)
- Completed automated Vitest integration & security verification (`tests/mvp-acceptance-and-security.test.ts`):
  - Full 15-step end-to-end MVP workflow (Agent signup -> login -> empty dashboard -> Renter Concierge conversational intake -> consent lead capture -> CRM client & preferences -> AI search & matching -> property verification -> shareable comparison report -> public token read -> follow-up draft & persistence).
  - Multi-agent PostgreSQL Row Level Security (`auth.uid()`) isolation tests proving cross-tenant reads return 0 rows, spoofed `agent_id` inserts throw RLS violations, and `DRAFT` comparison reports remain hidden from anonymous readers.
  - Outdated pricing (`OUTDATED` >30d), missing property rent handling (zero fabricated pricing), archive-before-delete safeguard, and Zod validation tests.
- Completed live browser User Acceptance Testing and `390x844` mobile viewport verification across `/`, `/signup`, `/dashboard`, `/search/[agentSlug]`, `/dashboard/clients/[id]`, `/dashboard/comparisons`, and `/comparisons/[shareToken]`.
- Fixed 3 post-UAT polish items discovered during live browser testing:
  1. Scoped `summarizeClientConversation` to renter turns / validated criteria and tightened pet-noun word boundaries so words like `"labeled"` or assistant greetings (`"Dallas–Fort Worth"`) never leak into activity brief summaries.
  2. Aligned displayed match cards count with header count on `/dashboard/clients/[id]`.
  3. Updated Tailwind `fontFamily.sans` stack (`Inter, Segoe UI, system-ui, sans-serif`) so browsers always render geometric sans-serif without falling back on undefined CSS custom properties.

## [0.2.0-mvp-sprints-1-to-5] — 2026-12-09
### Added
- Implemented Sprints 1 through 5 across PostgreSQL schema + RLS migrations, Auth, CRM, AI Locator Engine, Property Intelligence Studio, Renter Concierge, Shareable Comparison Reports, and Public Marketing/Compliance routes.

## [0.1.0-init] — 2026-12-09
### Added
- Initialized project workspace at `scratch/apartment-intelligence` and authored baseline `/docs/*` specification suite.
