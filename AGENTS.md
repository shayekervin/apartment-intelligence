# AGENTS.md

Instructions for any coding agent working in this repository, including Codex, Antigravity, ChatGPT and Grok.

## Project Overview

Apartment Intelligence is an AI-powered platform for independent Dallas-Fort Worth (DFW) apartment locators with two experiences on one PostgreSQL backend:

- **Locator Workspace (`/dashboard/*`):** Private multi-tenant SaaS for managing leads, client CRM profiles, preference extraction, shared DFW property intelligence with verification tracking, apartment matching, tours, follow-up tasks, comparisons and commissions.
- **Renter Concierge (`/search/[agentSlug]`):** Free, mobile-first, agent-branded apartment search for renters, plus the shared renter pages `/comparisons/[shareToken]` and `/tours/[passportToken]`.

## Tech Stack

- **Framework:** Next.js 15 (App Router, Node.js runtime) + TypeScript
- **Styling and UI:** Tailwind CSS + shadcn/ui style primitives in `src/components/ui/*` + Lucide icons
- **Database and RLS:** PostgreSQL with migrations in `supabase/migrations/*.sql`
  - Cloud mode: Supabase PostgreSQL + Supabase Auth when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set
  - Local mode: embedded persistent PostgreSQL (PGlite) in `./.data/pglite` running the same migrations and enforcing Row Level Security
- **AI:** OpenAI structured JSON outputs (`openai` + `zod`) in `src/lib/services/ai-locator.ts`, with a clearly labeled Deterministic Fallback Mode when `OPENAI_API_KEY` is unset
- **Tests:** `pnpm test` runs Vitest (`tests/`) and `node --test scripts/enrichment/*.test.mjs`
- **Lint:** `pnpm lint` runs `tsc --noEmit`

## Required Reading Before Editing

- `docs/ARCHITECTURE.md` for system topology, dual-mode database and directory layout
- `docs/DATABASE_SCHEMA.md` for tables, ownership and multi-tenancy
- `docs/UI_UX_DESIGN_STANDARD.md` for the official design standard (Charcoal `#17191F`, Electric Blue `#2864F0`, `Inter`, responsive mobile cards, progressive disclosure)
- `docs/SECURITY.md` for RLS policies, secret handling, rate limiting and consent
- `docs/AI_WORKFLOWS.md` for AI grounding, fallback mode and Fair Housing guardrails

## Workflow Rules

1. **Plan only first.** Before editing multiple files or adding routes or migrations, list the exact files and the schema or API changes you intend to make, then wait for approval before editing.
2. **Split independent work.** When a feature has independent slices (for example an API route, dashboard UI and tests), they can run as separate parallel tasks. Use stronger models for backend, RLS and API logic and lighter models for simple UI components. Every parallel task follows this file and `docs/UI_UX_DESIGN_STANDARD.md`.
3. **Keep secrets server-only.** Never hardcode secrets. Never expose `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `LOCAL_AUTH_JWT_SECRET` or `RESEND_API_KEY` in client bundles or `NEXT_PUBLIC_*` variables. Never commit `.env` or `.env.local` files.
4. **Preserve tenant isolation.** Every agent-owned table must stay protected by PostgreSQL RLS through `public.current_agent_profile_id()`. New agent-owned tables need `ENABLE` and `FORCE ROW LEVEL SECURITY` plus policies scoped to the owning agent.
5. **Keep the renter boundary strict.** Never expose private locator commissions, splits or internal locator notes on `/search/[agentSlug]`, `/comparisons/[shareToken]`, `/tours/[passportToken]` or their backing API routes.
6. **Validate every mutation.** Every `POST`, `PATCH` and `DELETE` API route must validate input with Zod (`src/lib/validations/schemas.ts`), including numeric bounds and string length limits. Return `400` on invalid input.
7. **Stay compliant.** Keep matching Fair-Housing-compliant and keep the TREC and non-guaranteed pricing disclosures intact on renter-facing pages.
8. **Follow the design standard.** Reuse `src/components/ui/*` primitives and the brand tokens instead of introducing new styles.

## Verification Gate

Run locally before finishing any task:

```bash
pnpm lint && pnpm test
```

Run `pnpm build` on the Vercel preview instead, because sandbox network restrictions can block build-time resources.

## Security Audit Before Merge or Deploy

Before merging or deploying, run the audit prompt in [`docs/SECURITY_REVIEW_PROMPT.md`](docs/SECURITY_REVIEW_PROMPT.md). Do not merge or deploy while any check fails or any Critical or High finding is unresolved.

## AI Hardening Task Rules

Applies in addition to the rules above, to every task in docs/ai-hardening-plan.md.

- One branch, one task, no drive-by refactors.
- Run the Verification Gate before pushing. Report failures rather than papering over them.
- No new dependencies without stating why in the PR body.
- Deterministic fallback mode must keep working identically for everything except the surface the task names.
- Use the seeded demo communities in supabase/migrations/0003_seed_demo_dfw_properties.sql. Never invent property data.
- Don't touch RLS, auth, or the verification-status enum.
- If a task needs a product decision, stop and ask in the PR body rather than choosing.
- Never auto-send locator-authored or AI-drafted messages; drafts stay editable. The renter-triggered confirmation email is an allowed exception.
- Every generated number in prose must trace to a record field and carry a recorded/estimated marker plus date.
- Every PR body must list what you changed, what you tested, and anything a human must verify in the preview.
