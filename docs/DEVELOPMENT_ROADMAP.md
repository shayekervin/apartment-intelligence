# Development Roadmap & Task Checklist

**Status Legend:** `Not started` | `In progress` | `Blocked` | `Complete`

---

## Sprint 1: Application Foundation
- [Complete] Inspect repository and local runtime environment
- [Complete] Initialize Next.js 15.5 + TypeScript + Tailwind CSS project
- [Complete] Configure Supabase SSR client & embedded persistent PostgreSQL (PGlite) adapter
- [Complete] Author PostgreSQL migrations (`0001_initial_schema.sql`, `0002_rls_policies.sql`, `0003_seed_demo_dfw_properties.sql`)
- [Complete] Implement authentication (`/login`, `/signup`, `/forgot-password`, session protection)
- [Complete] Build Agent Workspace layout (`/dashboard` sidebar, mobile navigation, live database metrics)

## Sprint 2: Client CRM
- [Complete] Client management (`/dashboard/clients` — create, search, filter, status pipeline, archive safeguard)
- [Complete] Client detail profile (`/dashboard/clients/[id]` — preferences, searches, matches, notes/interactions, tasks, tours)
- [Complete] Lead queue (`/dashboard/leads` — consent tracking, intake summary, status updates)
- [Complete] Tasks (`/dashboard/tasks`) and Tours (`/dashboard/tours`) management
- [Complete] Agent profile & branding settings (`/dashboard/settings`)

## Sprint 3: AI Locator Engine
- [Complete] Implement all 8 server-side AI functions (`extractRenterPreferences`, `generateFollowUpQuestions`, `searchProperties`, `matchApartments`, `explainPropertyMatch`, `generateComparisonReport`, `summarizeClientConversation`, `draftClientFollowUp`)
- [Complete] OpenAI API integration with Zod schema validation + honest deterministic fallback mode
- [Complete] Agent AI Apartment Search workspace (`/dashboard/search` — conversational extraction, editable criteria, saved searches)

## Sprint 4: Property Intelligence Engine
- [Complete] Shared property catalog (`/dashboard/properties` — DFW submarket filter, verification status filter, manual property entry)
- [Complete] Property detail & verification studio (`/dashboard/properties/[id]` — edit details, floor plans, pricing snapshots, source attribution, one-click verification audit)
- [Complete] Prominent `VERIFIED` / `NEEDS CONFIRMATION` / `OUTDATED` status computation & UI badges
- [Complete] Deterministic Fair-Housing-compliant apartment matching engine

## Sprint 5: Renter Experience & Comparison Reports
- [Complete] Public marketing & legal placeholder routes (`/`, `/how-it-works`, `/for-locators`, `/privacy`, `/terms`)
- [Complete] Agent-branded Renter Concierge (`/search/[agentSlug]` — AI disclosure, conversational intake, grounded property recommendations, explicit consent lead capture & tour requests)
- [Complete] Shareable Apartment Comparison Reports (`/dashboard/comparisons` builder + public `/comparisons/[shareToken]` mobile-friendly view)

## Sprint 6: Testing & Pilot Preparation
- [Complete] Automated multi-agent RLS tenant isolation & persistence tests (`tests/mvp-acceptance-and-security.test.ts`)
- [Complete] AI schema validation, hallucination-resistance, invalid input, and outdated pricing tests
- [Complete] End-to-end 15-step MVP acceptance workflow verification
- [Complete] Live browser UI & mobile responsiveness (`390x844`) verification + post-UAT fixes

---

## Remaining External Setup Items for Cloud Deployment (Non-Blocking Locally)
- [Complete] Provisioned hosted Supabase Cloud project `apartment-intelligence` (`iyfsfnsmsqtktiihnvet`, `us-east-2` in `ShayeOS`), deployed all 5 SQL migrations + RLS + capability-gated RPCs, wired `.env.local` (`NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and verified live multi-account JWT Row Level Security isolation.
- [Blocked — Awaiting API Key] Populate `OPENAI_API_KEY` in `.env.local` to switch from labeled Deterministic Fallback Mode to live OpenAI LLM structured output inference.
- [Not started — Later Phase] Legal counsel review of `/privacy` and `/terms` placeholders prior to commercial launch.
- [Not started — Later Phase] Stripe subscription billing, Google Maps API key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`), PostHog analytics, and n8n automation webhooks.
