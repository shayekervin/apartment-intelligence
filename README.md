# Project Apartment Intelligence

**AI-Powered Operating System for Independent Apartment Locators & Conversational Renter Concierge**
*Initial Market: Dallas–Fort Worth (DFW), Texas*

---

## Overview

Project Apartment Intelligence connects two experiences on one grounded PostgreSQL + AI property intelligence backend:

1. **Agent Workspace (`/dashboard/*`):** Private multi-tenant SaaS operating system for independent apartment locators — managing leads, client CRM profiles, conversational preference extraction, shared DFW property intelligence with strict verification tracking (`VERIFIED`, `NEEDS CONFIRMATION`, `OUTDATED`), Fair-Housing-compliant apartment matching, tours, follow-up tasks, and shareable comparison reports.
2. **Renter Concierge (`/search/[agentSlug]`):** Free, mobile-first, agent-branded AI apartment search where renters describe their housing needs conversationally without creating an account upfront, inspect transparent property verification badges, and opt in with explicit consent to connect with their locator or request tours.

---

## Technology Stack

- **Framework:** Next.js 15 (App Router, Node.js runtime) + TypeScript
- **Styling & UI:** Tailwind CSS + shadcn/ui component primitives + Lucide icons
- **Database & RLS:** PostgreSQL (`supabase/migrations/*.sql`)
  - **Cloud Mode:** Supabase PostgreSQL + Supabase Auth (`@supabase/ssr`) when `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured.
  - **Local Zero-Docker Mode:** Persistent embedded PostgreSQL (`@electric-sql/pglite` stored in `./.data/pglite`) executing the exact Supabase SQL migrations and enforcing PostgreSQL Row Level Security (`SET LOCAL ROLE authenticated` + `auth.uid()`).
- **AI Engine:** OpenAI API Structured JSON Outputs (`openai` + `zod`), with clearly labeled Deterministic Fallback Mode when `OPENAI_API_KEY` is unconfigured.
- **Testing:** Vitest integration suite covering persistence, multi-agent RLS isolation, AI schema validation, outdated pricing alerts, and end-to-end acceptance workflows.

---

## Getting Started

1. **Install dependencies:**
   ```bash
   pnpm install
   ```
2. **Configure environment (optional for local run, required for cloud services):**
   ```bash
   cp .env.example .env.local
   ```
   - Leave `NEXT_PUBLIC_SUPABASE_URL` blank to use the built-in persistent local PostgreSQL engine (`./.data/pglite`), or populate your Supabase project URL & anon key.
   - Add `OPENAI_API_KEY` to enable live OpenAI LLM extraction/explanations (otherwise runs in labeled Deterministic Fallback Mode).
   - Add `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` to enable embedded interactive Google Maps embeds.
3. **Start the development server:**
   ```bash
   pnpm dev
   ```
   Open `http://localhost:3000`. The database migrations and clearly labeled `[DEMO SEED]` Dallas–Fort Worth apartment records initialize automatically on first boot.

   Demo data comes from the SQL migrations, including `supabase/migrations/0003_seed_demo_dfw_properties.sql` (properties, floor plans, sources, and pricing) and `0006_trec_compliance_and_locator_commissions.sql` (demo `property_locator_notes` commission intel). The embedded database initializer applies pending migrations automatically; `pnpm db:migrate` uses the same runner when `PAI_DB_URI` is set in its environment. For Supabase, apply these files through the normal migration workflow. No separate `db:seed` command is needed.

4. **Run automated integration & security tests:**
   ```bash
   pnpm test
   ```

---

## Project Documentation

- [`/docs/PRODUCT_REQUIREMENTS.md`](docs/PRODUCT_REQUIREMENTS.md)
- [`/docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`/docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md)
- [`/docs/AI_WORKFLOWS.md`](docs/AI_WORKFLOWS.md)
- [`/docs/SECURITY.md`](docs/SECURITY.md)
- [`/docs/DEVELOPMENT_ROADMAP.md`](docs/DEVELOPMENT_ROADMAP.md)
- [`/docs/CHANGELOG.md`](docs/CHANGELOG.md)
