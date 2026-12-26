# Security Review

Audit date: December 26, 2026
Scope: `src/app/api/**`, `src/lib/**`, `src/components/**`, `src/app/**` and `supabase/migrations/**`, checked against every item in `docs/SECURITY_REVIEW_PROMPT.md`.
Branch: `security/audit-and-high-fixes` (based on `main` after PR #3 merged)

## Summary

| Severity | Found | Patched | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 2 | 2 | 0 |
| Medium | 5 | 0 | 5 |
| Low | 5 | 0 | 5 |

Both High findings are patched in this branch. No Critical findings were found. Medium and Low findings are listed for later and were not changed.

## Critical

No Critical findings.

## High

### H1. Hardcoded fallback session signing secret (Patched)

- File: `src/lib/auth/session.ts` lines 6 to 11 (before the patch)
- Problem: When `LOCAL_AUTH_JWT_SECRET` was unset, local session JWTs were signed with the constant `"project-apartment-intelligence-local-dev-secret-key-32b"`, which is committed to this public repository. There was no production guard.
- Why it matters: If the app ever runs in embedded local PostgreSQL mode in production (Supabase env vars missing or removed), anyone who reads the repo could forge a `pai_session` cookie for any `auth.users` id and take over any locator account.
- Fix: Patched in `src/lib/auth/session.ts`. The fallback is now used only outside production. In production, signing or verifying a local session without `LOCAL_AUTH_JWT_SECRET` throws, so forged cookies cannot be accepted. Development and tests keep the existing fallback. Supabase cloud mode does not use this secret and is unaffected.
- Status: Patched.

### H2. `javascript:` and `data:` URLs accepted and rendered as links (Patched)

- Files: `src/lib/validations/schemas.ts` (`iabsUrl`, `consumerProtectionUrl`, `website_url` and both `source_url` fields), `src/components/public/trec-compliance-footer.tsx` lines 15 and 51, `src/app/comparisons/[shareToken]/page.tsx` lines 148 and 308, `src/components/public/tour-passport-client.tsx` line 237, `src/components/dashboard/property-detail-studio.tsx` line 330 and `src/components/dashboard/properties-catalog.tsx` line 543
- Problem: Zod's `.url()` accepts any scheme. A check confirmed `javascript:alert(1)` and `data:text/html,x` both pass. Those stored values were placed directly into `href` attributes, including the TREC footer that appears on every renter page.
- Why it matters: A locator account (or a compromised one, or imported feed data) could store a `javascript:` link that runs script in a renter's browser on `/comparisons/[shareToken]`, `/tours/[passportToken]` or `/search/[agentSlug]` when clicked. That is stored cross site scripting on public renter pages.
- Fix: Patched. `src/lib/validations/schemas.ts` now validates these fields with an `httpUrl` helper that only allows `http:` and `https:` and returns `400` otherwise. `src/lib/utils.ts` adds `safeExternalUrl()`, and every listed render site uses it so previously stored unsafe URLs are not rendered as links. The consumer protection link falls back to the official TREC PDF when the stored value is unsafe.
- Status: Patched.

## Medium

### M1. Passport tokens generated with `md5()` and `random()` in the database

- File: `supabase/migrations/0007_locator_advantage_v2.sql` lines 258 and 271
- Problem: The backfill and the `private.ensure_tour_passport_token()` trigger build passport tokens from `md5(... random() ...)`. `random()` is not a cryptographic generator.
- Why it matters: `docs/SECURITY.md` requires cryptographic entropy for share and passport tokens. Impact is limited because the trigger input also includes `gen_random_uuid()`, which is cryptographic, and app created tours set `crypto.randomBytes(24)` in `src/lib/services/crm.ts` line 1236. The trigger path is used when tours are created by `public.capture_public_concierge_lead` (`supabase/migrations/0004_supabase_auth_and_public_rpcs.sql` line 339) without a token.
- Recommended fix: Add a new migration that replaces the trigger expression with cryptographic bytes, for example two concatenated `gen_random_uuid()` values with hyphens removed, and decide whether to rotate existing trigger generated tokens (rotation breaks links already sent to renters).
- Status: Open, left for later.

### M2. Public comparison RPC returns internal `client_id` and `agent_id`

- File: `supabase/migrations/0007_locator_advantage_v2.sql` lines 81 and 82
- Problem: `public.get_public_comparison_by_token` is executable by `anon` and includes the comparison's `client_id` and `agent_id`.
- Why it matters: Anyone holding a share link can call the RPC directly and learn internal record identifiers. No commission or contact data is exposed this way, but internal ids are not needed by renters.
- Recommended fix: Remove `client_id` and `agent_id` from the returned JSON in a new migration and from the mapping in `src/lib/services/comparisons.ts`.
- Status: Open, left for later.

### M3. Records can reference another agent's client id

- Files: `src/lib/services/crm.ts` lines 922 to 958 (`addInteractionRecord`), lines 1105 onward (`createTaskRecord`) and line 1218 onward (`createTourRecord`), plus `src/lib/services/comparisons.ts` lines 73 to 80
- Problem: These inserts store a caller supplied `client_id` without confirming the client belongs to the current agent. Foreign keys only check that the client exists, and RLS checks only the new row's own `agent_id`. Only commissions enforce same agent ownership (`supabase/migrations/20261214060445_tour_commission_workflow.sql` lines 17 to 19).
- Why it matters: A locator who knows another agent's client UUID could attach tours, tasks, interactions or comparisons to it. Reads still go through RLS joins so the other client's details are not returned, but this weakens tenant integrity.
- Recommended fix: Check client ownership before insert (as `upsertRenterPreferences` does locally at `src/lib/services/crm.ts` lines 844 to 850) or add a database trigger that enforces `clients.agent_id = NEW.agent_id`.
- Status: Open, left for later.

### M4. Preference arrays and strings have no size limits

- File: `src/lib/validations/schemas.ts` lines 102, 117, 125 and nearby fields in `extractedPreferencesSchema`
- Problem: Arrays such as `preferred_cities`, `preferred_neighborhoods` and `amenities` and strings such as `commute_destination` and `pet_requirements` have no maximum length or item count.
- Why it matters: The public concierge chat accepts `currentCriteria` with this schema. The guided mode caps total size at 6000 characters (`src/app/api/concierge/[agentSlug]/chat/route.ts` line 34) but normal chat mode does not, so large payloads can be stored or sent to the AI provider.
- Recommended fix: Add `.max()` limits to each array and string in `extractedPreferencesSchema`.
- Status: Open, left for later.

### M5. Rate limiting is in memory and trusts `x-forwarded-for`

- File: `src/lib/security/rate-limit.ts` lines 8 and 60
- Problem: Counters live in a process local `Map`, and the client IP is taken from the first `x-forwarded-for` value.
- Why it matters: On serverless hosting each instance keeps its own counters, so limits on `/api/auth/*` and `/api/concierge/*` are weaker than configured. If a proxy does not overwrite `x-forwarded-for`, a client could rotate the header to bypass limits.
- Recommended fix: Use a shared store for counters and prefer a platform provided client IP header.
- Status: Open, left for later.

## Low

### L1. Shared locator notes are editable by every authenticated locator

- File: `supabase/migrations/0006_trec_compliance_and_locator_commissions.sql` lines 46 to 60
- Problem: Policies allow any authenticated user to read and update `property_locator_notes`.
- Why it matters: The catalog is intentionally shared, and `anon` has no access, so renters cannot see it. Still, one locator can overwrite another locator's commission notes.
- Recommended fix: Confirm this shared edit model is intended or restrict writes to intake admins.
- Status: Open, left for later.

### L2. Intake report fields have no maximum length

- File: `src/app/api/intake/route.ts` lines 65 to 67
- Problem: `area`, `issue` and `provider` in the `report` action are unbounded strings.
- Why it matters: Only authenticated intake admins can call this route, so risk is low.
- Recommended fix: Add `.max()` limits.
- Status: Open, left for later.

### L3. No security response headers configured

- File: `next.config.mjs`
- Problem: No `Content-Security-Policy`, `X-Frame-Options`, `Referrer-Policy` or `Strict-Transport-Security` headers are set.
- Why it matters: Headers add defense in depth against clickjacking and script injection.
- Recommended fix: Add a `headers()` block in `next.config.mjs`.
- Status: Open, left for later.

### L4. Login returns raw error messages

- File: `src/app/api/auth/login/route.ts` line 34
- Problem: Any thrown error message is returned to the client with status 401.
- Why it matters: Internal error details could leak. Invalid credentials already return a generic message.
- Recommended fix: Return a generic message for unexpected errors.
- Status: Open, left for later.

### L5. Path ids are not always checked as UUIDs

- Files: `src/app/api/clients/[id]/route.ts` and other `[id]` routes
- Problem: Route `id` params are passed to queries without a UUID check, unlike `src/app/api/leads/[id]/intake/route.ts` line 11.
- Why it matters: A malformed id causes a database error that is returned as `400`. RLS still prevents cross tenant access.
- Recommended fix: Validate path ids with `z.string().uuid()` and return `400` or `404`.
- Status: Open, left for later.

## Checklist Results

1. Input validation and bounds: Every `POST`, `PATCH`, `PUT` and `DELETE` handler under `src/app/api/` either validates with Zod and returns `400` or takes no body (logout and client delete). `PUT` routes for preferences and locator notes also use Zod. Gaps are unbounded preference fields (M4) and intake report fields (L2). URL scheme checks were missing (H2, patched).
2. Tenant isolation and RLS: Every agent owned table, including `commissions` and `property_locator_notes`, has `ENABLE` and `FORCE ROW LEVEL SECURITY`. Private API routes call `getCurrentAgentSession()` and return `401` without a session. Local queries run under `SET LOCAL ROLE authenticated` with the JWT subject set. Gap: cross tenant `client_id` references (M3).
3. Renter data boundary: `renterChoice()` projects only public fields. Public comparison and passport RPCs do not return commissions, splits or locator notes. Tour `notes` are labeled "Notes visible to renter" in the dashboard. Comparison `agent_notes` and `summary_note` are written for the renter. Internal ids are returned by the comparison RPC (M2).
4. Public endpoint protections: Sliding window limits are applied on `/api/concierge/*`, `/api/auth/login`, `/api/auth/signup`, `/api/auth/forgot-password`, comparison feedback and passport updates. `consentGranted: true` is enforced by `z.literal(true)` and again in the database. Comparison share tokens and app created passport tokens use `crypto.randomBytes(24)`. Database generated passport tokens use `md5()` (M1). Rate limit storage is noted in M5.
5. Secrets and auth: No server only secret is referenced in client components. The settings page passes only booleans. Session cookies use `httpOnly: true`, `sameSite: "lax"` and `secure` in production. No hardcoded keys were found in tracked files. The hardcoded fallback JWT secret was H1 and is patched.
6. Compliance: The AI extraction prompt forbids protected characteristics. `TrecComplianceFooter` with the TREC Consumer Protection Notice, IABS and Equal Housing Opportunity text is rendered on the concierge, comparison and tour passport pages. The comparison page shows the non guaranteed pricing disclosure.

## Verification

After the patches, the full gate passed:

- `pnpm lint` (`tsc --noEmit`): passed with no type errors.
- `pnpm test`: passed. Vitest ran 12 files and 36 tests, all passed, and the `node --test` enrichment suite passed 1 of 1.
- `pnpm build`: compiled successfully and generated all routes.
