# Security Review Prompt

Reusable audit prompt for Codex, Antigravity, ChatGPT or Grok. Give the agent the text below before merging or deploying.

---

Run a full security audit of the Apartment Intelligence codebase. Read `docs/SECURITY.md`, `docs/DATABASE_SCHEMA.md` and `AGENTS.md` first, then audit the actual code in `src/` and `supabase/migrations/`. Write findings to `REVIEW.md` grouped by severity: Critical, High, Medium and Low. For each finding include the file and line, what is wrong, why it matters and the recommended fix.

Check every item below:

1. **Input validation and bounds:** Verify every `POST`, `PATCH` and `DELETE` handler under `src/app/api/` validates input with Zod (`src/lib/validations/schemas.ts`), enforces maximum string lengths, numeric ranges and strict enum or UUID checks. Confirm invalid input returns `400`.
2. **Tenant isolation and RLS:** Verify agent-owned queries and mutations enforce `public.current_agent_profile_id()` and PostgreSQL RLS. Confirm they cannot read or modify another agent's clients, leads, tours, tasks, commissions, comparisons or locator notes. Verify every agent-owned table has `ENABLE` and `FORCE ROW LEVEL SECURITY`.
3. **Renter data boundary:** Verify public renter routes (`/search/[agentSlug]`, `/comparisons/[shareToken]`, `/tours/[passportToken]`) and their APIs (`/api/concierge/*`, `/api/comparisons/[shareToken]/*`, `/api/tours/[passportToken]/*`) never return private locator commission rates, splits or internal locator notes.
4. **Public endpoint protections:** Verify sliding-window rate limiting (`src/lib/security/rate-limit.ts`) on `/api/concierge/*` and `/api/auth/*`. Verify explicit `consentGranted: true` enforcement on renter lead capture and cryptographic entropy on comparison share tokens and tour passport tokens.
5. **Secrets and auth:** Verify zero server-only environment variables (`SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `LOCAL_AUTH_JWT_SECRET`, `RESEND_API_KEY`) leak into client components or `NEXT_PUBLIC_*` variables. Verify that `HttpOnly`, `SameSite=Lax` and `Secure` (in production) cookie flags remain intact and that no hardcoded keys or credentials exist in tracked files.
6. **Compliance:** Verify matching stays Fair-Housing-compliant and that TREC and non-guaranteed pricing disclosures remain on renter-facing pages.

After writing `REVIEW.md`:

- Patch every **Critical** and **High** severity finding directly in the code. List Medium and Low findings in `REVIEW.md` without changing behavior unless asked.
- Re-run `pnpm lint && pnpm test && pnpm build`.
- Summarize what was found, what was patched and whether the build is safe to deploy.
- Do not deploy or merge if any check fails or any Critical or High finding remains unresolved.
