# Security boundaries

See the [security review](../REVIEW.md) for findings and [pilot QA](PILOT_QA.md) for scope. The private exercise is a loopback-only production build backed by disposable local PostgreSQL. Use fictional records only.

## Authentication and authorization

- Local HS256 sessions require a verified issuer key, typed subject, role, expiry, issued time, random identifier and a matching unexpired row in `private.local_sessions`. The seven-day cookie uses HttpOnly, SameSite=Lax and Secure in production. Logout revokes the row before removing the cookie. Development without a key uses a random process key. Production local sessions reject missing, sample or short keys.
- Local Edge middleware redirects requests missing a cookie. Node checks every protected page and API. A cookie’s presence alone grants nothing. Supabase mode obtains the authenticated user through its provider. Local tests do not establish hosted session revocation.
- The practice launcher creates random credentials, binds to loopback and disables new registrations at the application boundary. Provider signup settings and any exposed provider APIs require separate verification before hosting.
- See [table ownership](DATABASE_SCHEMA.md) for forced RLS and parent checks. Never use a service role for tenant queries. Shared writes require membership in `intake.admins`. One locator cannot read or update another’s rates, rules, notes or ledger.

## Renter boundary

- Public chat and guided search return projected choices. The submission service rechecks those choices. The API and SQL procedure require explicit consent with the exact copy in `src/lib/consent.ts`, including the extra chat clause if applicable. The checkbox starts unchecked. Manual contact creation never supplies an opt-in. Receipt text records the submission, without verifying control of an email address.
- A share URL is a bearer capability. New comparisons use 24 random bytes. New database-generated passport tokens use two random UUIDs. Links can be forwarded. Store no private details in report titles, introductions, renter-visible property notes or passport directions. Withdrawing inventory suppresses the entire affected report and feedback. Passports accept post-visit feedback only. Private commission, registration and confirmation fields stay outside the public projections.
- Public mutations use bounded JSON, Zod and rate limits. Local requests share an in-process budget by route. On Vercel the limiter recognizes only a valid platform-provided address. The store is capped at 5,000 keys per module instance. Multiple instances, restarts and direct database RPCs are outside that guarantee.

| Operation | Requests per minute per key |
| --- | ---: |
| Chat, including guided search | 25 |
| Submit inquiry | 10 |
| Comparison feedback or passport feedback | 30 each |
| Login / signup / reset / logout | 15 / 10 / 8 / 60 |

## Operational limits

Never put service-role, signing, provider or email secrets into client variables, logs or source control. Keep local environment files and `.data` private. Browser tests use fictional accounts and block off-origin browser requests. Do not publish logs containing a practice password or bearer URL.

Review `next.config.mjs` for origin, frame, referrer, cache and indexing headers. Content security policy limits embedding, object loads, base URIs and form submission. It does not specify a script allowlist. Protect hosted public RPC traffic independently of the Next.js limiter. Review consent retention, token rotation, disclosure values and hosted permissions before admitting real renters.
