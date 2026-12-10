# System Architecture

**Project:** Project Apartment Intelligence
**Stack:** Next.js 15 (App Router) · TypeScript · Tailwind CSS + shadcn/ui primitives · PostgreSQL (Supabase + Embedded PGlite Runtime) · OpenAI Structured Outputs

---

## 1. High-Level Topology

```
+-----------------------------------------------------------------------+
|                        Next.js 15 App Router                          |
|                                                                       |
|  Public Marketing          Renter Concierge         Agent Workspace   |
|  /, /how-it-works,         /search/[agentSlug]      /dashboard/*      |
|  /for-locators             /comparisons/[token]     (Auth Protected)  |
+-------------------+-----------------+-------------------+-------------+
                    |                 |                   |
                    v                 v                   v
+-----------------------------------------------------------------------+
|             Server Route Handlers & Typed Domain Services             |
|  - Zod Input Validation & Rate Limiting (`src/lib/security`)          |
|  - Auth Session Resolution (`src/lib/auth`)                           |
|  - CRM, Property Intelligence, Matching & Comparison Services         |
|  - AI Locator Service (`src/lib/ai` — OpenAI + Deterministic Engine)  |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|           PostgreSQL Data Layer (`src/lib/db`) + RLS Policies         |
|                                                                       |
|  Mode A (Cloud): Supabase PostgreSQL + Supabase Auth (`@supabase/ssr`)|
|  Mode B (Local Zero-Docker): Persistent Embedded PostgreSQL (PGlite)  |
|    executing exact `supabase/migrations/*.sql` with `SET LOCAL ROLE   |
|    authenticated` and `request.jwt.claim.sub` enforcing RLS           |
+-----------------------------------------------------------------------+
```

## 2. Dual-Mode PostgreSQL & Auth Adapter Decision

### Context
The production specification targets **Supabase (PostgreSQL + Supabase Auth)**. On local machines or CI environments where Docker (`supabase start`) is unavailable and cloud `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` credentials have not yet been supplied, fabricating mock JSON/in-memory stores would violate core architectural rules (real SQL constraints, real persistence, real Row Level Security).

### Decision
We implement a unified PostgreSQL execution layer:
1. **Canonical Migrations (`supabase/migrations/*.sql`):** Written in standard PostgreSQL compatible with both hosted Supabase and local PostgreSQL 16+. Includes `auth.uid()` helper schema when absent, all 15 normalized tables, indexes, foreign keys, and `ENABLE/FORCE ROW LEVEL SECURITY` policies.
2. **Cloud Supabase Mode:** Activated automatically when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set. Uses `@supabase/ssr` cookie sessions and Supabase Auth.
3. **Embedded Persistent PostgreSQL Mode (PGlite):** Activated automatically when Supabase cloud env vars are omitted. Persists PostgreSQL data files to `./.data/pglite`, stores bcrypt-hashed user credentials in `auth.users`, issues HTTP-only `HS256` signed session cookies (`jose`), and wraps every tenant query in a transaction executing:
   ```sql
   SET LOCAL ROLE authenticated;
   SELECT set_config('request.jwt.claim.sub', $1, true);
   ```
   This guarantees **PostgreSQL itself enforces every RLS policy** identically in local tests and production.

## 3. Modular Directory Layout

- `supabase/migrations/` — Numbered SQL schema, RLS policy, and clearly labeled demo DFW property seed migrations.
- `src/lib/db/` — Database connection manager, RLS transaction runner, migration bootstrapper, and Supabase client factory.
- `src/lib/auth/` — Session management, password hashing, route protection helpers, and current-agent profile loader.
- `src/lib/validations/` — Zod schemas for Auth, CRM, Preferences, Properties, AI outputs, Renter intake, and Comparisons.
- `src/lib/services/` — Pure server-side domain modules:
  - `matching.ts` — Deterministic Fair-Housing-compliant apartment scoring and verification status calculation.
  - `ai-locator.ts` — All 8 required AI functions with OpenAI Structured Outputs + grounded deterministic fallback.
  - `crm.ts`, `properties.ts`, `comparisons.ts`, `concierge.ts` — Domain operations.
- `src/components/ui/` — Reusable accessible UI primitives (shadcn/ui architecture).
- `src/components/dashboard/` — Agent sidebar, topbar, verification badges, empty states, interactive forms.
- `src/components/concierge/` — Mobile-first renter chat intake, consent gate, match cards, tour request drawer.
- `src/app/` — App Router pages and `/api/*` validated endpoints.
