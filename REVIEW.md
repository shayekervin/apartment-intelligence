# Security Review

Audit date: December 26, 2026
Scope: `src/app/api/**`, `src/lib/**`, `src/components/**`, `src/app/**` and `supabase/migrations/**`, checked against every item in `docs/SECURITY_REVIEW_PROMPT.md`.
Branch: `security/audit-and-high-fixes` (based on `main` after PR #3 merged)

## Summary

| Severity | Found | Patched | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 2 | 2 | 0 |
| Medium | 5 | 5 | 0 |
| Low | 5 | 0 | 5 |

Both High findings and all five Medium findings are patched in this branch. No Critical findings were found. Low findings are listed for later and were not changed.

## Critical

No Critical findings.

## High

### H1. Hardcoded fallback session signing secret (Patched)

- File: `src/lib/auth/session.ts` lines 6 to 11 (before the patch)
- Problem: When `LOCAL_AUTH_JWT_SECRET` was unset, local session JWTs were signed with a predictable constant committed to this public repository. There was no production guard.
- Why it matters: If the app ever runs in embedded local PostgreSQL mode in production (Supabase env vars missing or removed), anyone who reads the repo could forge a `pai_session` cookie for any `auth.users` id and take over any locator account.
- Fix: Patched in `src/lib/auth/session.ts`. The fallback is now used only outside production. In production, signing or verifying a local session without `LOCAL_AUTH_JWT_SECRET` throws, so forged cookies cannot be accepted. Development and tests keep the existing fallback. Supabase cloud mode does not use this secret and is unaffected.
- Follow-up: The fallback has now been removed entirely. Startup requires `LOCAL_AUTH_JWT_SECRET` and an explicit database location in every environment; see `docs/runtime-configuration.md`. The earlier development/test exception above no longer applies.
- Status: Patched.

### H2. `javascript:` and `data:` URLs accepted and rendered as links (Patched)

- Files: `src/lib/validations/schemas.ts` (`iabsUrl`, `consumerProtectionUrl`, `website_url` and both `source_url` fields), `src/components/public/trec-compliance-footer.tsx` lines 15 and 51, `src/app/comparisons/[shareToken]/page.tsx` lines 148 and 308, `src/components/public/tour-passport-client.tsx` line 237, `src/components/dashboard/property-detail-studio.tsx` line 330 and `src/components/dashboard/properties-catalog.tsx` line 543
- Problem: Zod's `.url()` accepts any scheme. A check confirmed `javascript:alert(1)` and `data:text/html,x` both pass. Those stored values were placed directly into `href` attributes, including the TREC footer that appears on every renter page.
- Why it matters: A locator account (or a compromised one, or imported feed data) could store a `javascript:` link that runs script in a renter's browser on `/comparisons/[shareToken]`, `/tours/[passportToken]` or `/search/[agentSlug]` when clicked. That is stored cross site scripting on public renter pages.
- Fix: Patched. `src/lib/validations/schemas.ts` now validates these fields with an `httpUrl` helper that only allows `http:` and `https:` and returns `400` otherwise. `src/lib/utils.ts` adds `safeExternalUrl()`, and every listed render site uses it so previously stored unsafe URLs are not rendered as links. The consumer protection link falls back to the official TREC PDF when the stored value is unsafe.
- Status: Patched.

## Medium

All five Medium findings were fixed after the initial audit, at Shaye's request.

### M1. Passport tokens generated with `md5()` and `random()` in the database (Fixed)

- Original location: `supabase/migrations/0007_locator_advantage_v2.sql` lines 258 and 271
- Problem: The backfill and the `private.ensure_tour_passport_token()` trigger built passport tokens from `md5(... random() ...)`. `random()` is not a cryptographic generator.
- Fix: New forward migration `supabase/migrations/20261226223000_security_medium_fixes.sql` replaces `private.ensure_tour_passport_token()` so database generated tokens are two `gen_random_uuid()` values with hyphens removed (64 hex characters, 244 bits of cryptographic entropy). `gen_random_uuid()` is built into PostgreSQL and PGlite. `pgcrypto` `gen_random_bytes()` was tested and is not available in the embedded PGlite runtime, so it was not used. Existing tokens are not rotated so links already sent to renters keep working. The migration applied cleanly in PGlite.
- Status: Fixed.

### M2. Public comparison RPC returns internal `client_id` and `agent_id` (Fixed)

- Original location: `supabase/migrations/0007_locator_advantage_v2.sql` lines 81 and 82
- Problem: `public.get_public_comparison_by_token` is executable by `anon` and included the comparison's `client_id` and `agent_id`, plus the agent profile `id` inside the agent object.
- Fix: The same new migration redefines `public.get_public_comparison_by_token` without `client_id`, `agent_id` or the agent profile `id`. `src/lib/services/comparisons.ts` maps public reports with `client_id: null` and `agent_id` taken from the agent object when present (otherwise an empty string). The shared comparison view does not use these ids and still renders.
- Status: Fixed.

### M3. Records can reference another agent's client id (Fixed)

- Original locations: `src/lib/services/crm.ts` (`addInteractionRecord`, `createTaskRecord`, `createTourRecord`) and `src/lib/services/comparisons.ts` (`createComparisonReportRecord`)
- Problem: These inserts stored a caller supplied `client_id` without confirming the client belongs to the current agent.
- Fix: `src/lib/services/crm.ts` adds `assertClientOwnedByAgent()`, which looks up the client under the caller's own RLS context and throws `Client not found.` when it is missing. It runs before inserts in `addInteractionRecord`, `createTaskRecord`, `createTourRecord` and `createComparisonReportRecord`. The new migration also adds restrictive RLS `INSERT` and `UPDATE` policies on `tours`, `tasks`, `interactions` and `comparisons` that call `private.client_belongs_to_current_agent(client_id)`, so direct table writes are blocked too. Null `client_id` values remain allowed.
- Status: Fixed.

### M4. Preference arrays and strings have no size limits (Fixed)

- File: `src/lib/validations/schemas.ts` (`extractedPreferencesSchema`)
- Problem: Arrays and free text fields had no maximum length or item count, and the public concierge chat accepts these criteria.
- Fix: `preferred_cities` and `preferred_neighborhoods` allow at most 20 items of 80 characters, `amenities` at most 30 items of 80 characters. String limits: `commute_destination` 200, `pet_requirements`, `parking_requirements` and `lifestyle_preferences` 500, `move_in_date` 80 and `additional_requirements` 1500. Oversized public input now returns `400`.
- Status: Fixed.

### M5. Rate limiting is in memory and trusts `x-forwarded-for` (Fixed in code, distributed limiting optional)

- File: `src/lib/security/rate-limit.ts`
- Problem: The client IP came from the first `x-forwarded-for` value without validation, and the in memory store only pruned expired keys after 2000 entries, so active spoofed keys could grow memory.
- Fix: `getClientIp()` now prefers `x-vercel-forwarded-for`, then `x-real-ip`, then `x-forwarded-for`. Each candidate is capped at 64 characters and must look like an IPv4 or IPv6 address, otherwise the next header is tried and finally `unknown` is used. The store now tracks keys in least recently used order, prunes expired keys and enforces a hard cap of `MAX_RATE_LIMIT_BUCKETS` (5000) by evicting the least recently used keys.
- Remaining note: Counters are still per server instance. A shared distributed rate limiter (for example Redis or Upstash) remains an optional future infrastructure upgrade and is not required for this fix. Outside Vercel, `x-real-ip` and `x-forwarded-for` are only trustworthy if the hosting proxy overwrites them.
- Status: Fixed in code.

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

After the High and Medium patches, the full gate passed:

- `pnpm lint` (`tsc --noEmit`): passed with no type errors.
- `pnpm test`: passed. Vitest ran 13 files and 40 tests, all passed, including 4 new tests in `tests/security-medium-fixes.test.ts` covering M1 to M5. The `node --test` enrichment suite passed 1 of 1.
- `pnpm build`: compiled successfully and generated all routes.
