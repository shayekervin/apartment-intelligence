# Security review · 27 December 2026

**Decision** — Proceed with the isolated fictional exercise only. Keep real renter use and hosted release blocked. This is a code and local enforcement review, not a penetration test of any hosted system or a legal compliance opinion.

The reference is [main after PR #4](https://github.com/shayekervin/apartment-intelligence/blob/bda166a5c8e8b7e587a36d31b075d3cfeeeb1e03/REVIEW.md). Findings below refer to the pilot checkout. SQL line numbers under “Pilot migration” refer to [20261227000000_pilot_integrity.sql](supabase/migrations/20261227000000_pilot_integrity.sql). See [pilot QA](docs/PILOT_QA.md) for exact builds and evidence.

## Critical

No open critical finding identified in the local exercise. Hosted policy and provider configuration were out of scope.

## High

| Finding and location | Impact | Resolution and check |
| --- | --- | --- |
| Shared catalog writes and property notes · Pilot migration lines 15–54, `src/app/api/properties/route.ts` line 27 | An ordinary account could change shared facts and see another locator’s terms. This raises the prior L1 finding for a multi-locator pilot. | Restricted catalog writes to intake administrators. Notes now require the owner and property together. Unowned legacy entries stay hidden. Direct inserts and updates were tested by role. |
| Client references and opt-in · Pilot migration lines 56–106, `src/lib/validations/schemas.ts` lines 365–379 | An owner-bound row could point at an unrelated client. A manual CRM entry could look like consent and arbitrary text could be recorded. | Reused the merged ownership helper, matched consent copy in API and SQL, required the chat clause where applicable, made manual entries pending and limited lead updates to workflow status. Tested foreign references, false consent and receipt changes. |
| Public tour administration · Pilot migration lines 247–380, `src/app/api/tours/[passportToken]/passport/route.ts` line 23 | A passport exposed administrative state and accepted guest-card assertions from a link holder. | Replaced the projection, rejected the legacy field and limited feedback to completed visits. Checked anonymous SQL, API, HTML and browser responses. |
| Local session replay · `src/lib/auth/session.ts` lines 16–123, `src/middleware.ts` lines 60–70 | A copied cookie could survive logout or rely on a shared development default. | Local sessions require a live, expiring database row and a validated key. Logout revokes the identifier. Replayed cookies were denied at the API and dashboard. |

No open High finding was identified for the isolated local workflow. Retest these controls after any hosted migration.

## Medium

| Finding and location | Impact and recommendation | State |
| --- | --- | --- |
| Booking and referral evidence · Pilot migration lines 108–244 | An unconfirmed date or unqualified visit could drive a deal. Require explicit evidence, eligible method, elapsed start, owner-matched visit and private history. | Fixed locally. Unknown policies fail closed. Only test checks were assigned policies. Verify real policy evidence before live operation. |
| Stale reports · Pilot migration lines 382–414 and `src/lib/services/comparisons.ts` lines 380–412 | Previously shared costs could survive withdrawal or a plan change. Recheck every property and rebuild cost details. | Fixed for checked data. Review authored introductions and notes manually when prices change. |
| Rate limit coverage · `src/lib/security/rate-limit.ts` lines 10–100 and Pilot migration line 106 | Process-local limits do not cover multiple instances or direct provider RPC access. Local callers share one route budget. | Local invalid requests and throttling tested. Verify independent hosted protections, origin configuration and provider signup restrictions before live use. |
| Hosted consistency · `docs/PROVIDER_HANDOFF.md` line 69 and `src/lib/services/commissions.ts` lines 140–187, 260–270 | Historical hosted schema divergence and separate hosted deal, client and renewal writes may leave inconsistent records. | Open for hosting. Reconcile schema and grants on a disposable copy. Verify rollback or repair on partial writes. Do not replay initial migrations. |
| Legacy capabilities · `supabase/migrations/0007_locator_advantage_v2.sql` lines 258–271 and `20261226223000_security_medium_fixes.sql` lines 6–23 | The merged generator affects new tokens. Old links can stay usable, and anyone holding a valid link can read the intended public fields. | Inventory historical links and approve rotation or expiry before live use. No historical links were modified. |

## Low

- **Private error handling** — `src/app/api/tasks/route.ts` lines 47 and 77, `src/app/api/clients/route.ts` line 46 and `src/app/api/profile/route.ts` line 36 still forward some authenticated service errors. Replace with fixed messages and apply the bounded reader consistently across remaining private JSON routes. Public routes and the pilot booking and ledger handlers already limit error detail.
- **Custom header handlers** — `src/app/api/auth/logout/route.ts` line 5 is bodyless. Provider handlers under `src/app/api/intake` in `rentcast-bulk/route.ts` line 4, `rentcast-test/route.ts` line 9 and `housingfeed-test/route.ts` line 5 use custom ticket and header checks. Standardize input validation before enabling these operational paths. Practice mode disables provider calls.
- **Invite-only navigation** — `src/app/login/page.tsx` line 114 still offers general workspace creation. The pilot redirects signup to login and denies the API. Sign in with the issued account. A dedicated hosted invite experience should hide the generic registration link.

## Recheck against the audit prompt

- **Merged H1 and H2** — Tested production key rejection plus HTTP(S) validation and safe rendering of stored links in `tests/security-medium-fixes.test.ts` lines 72–169. The pilot removes the remaining known development fallback.
- **Merged M1–M5** — Rechecked new UUID passport generation, omitted comparison identity fields, client ownership, preference bounds and proxy handling in that suite. Comparison and application-issued passport tokens use 24 random bytes. The limiter ignores untrusted forwarding headers locally.
- **Prior L1–L5** — Per-owner note enforcement, intake report limits, response headers, generic login errors and UUID path validation are present on this branch. Pilot checks include the response headers and a second account.
- **Inputs and isolation** — Reviewed 31 API route files including bodyless and ticket exceptions above. Dashboard pages use `requireAgentSession`. The local tests inspected forced RLS flags for every application table and exercised anonymous, independent locator and reviewer roles. No claim of exhaustive hosted policy coverage.
- **Secrets** — Reviewed changes, tracked environment files, client components and production JS for private environment accesses. No live credential or server-only value was identified in the browser assets. Only `.env.example` is tracked as an environment file. The launcher generates its own credentials.
- **Public content** — Checked rendered search, comparison and passport screens for TREC Consumer Protection Notice, IABS information, Equal Housing Opportunity and non-guaranteed pricing. Matching uses housing criteria. The fixture has a request-for-IABS fallback. Real broker credentials, documents and live AI outputs require separate review.
