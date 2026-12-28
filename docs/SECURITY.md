# Security Architecture & Tenant Isolation

**Project:** Project Apartment Intelligence

---

## 1. PostgreSQL Row Level Security (RLS)

The current shared/private policy boundary is defined by `supabase/migrations/20261227000000_shared_private_rls.sql`. All 21 scoped tables have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. See [the per-table policy changes and rollback](RLS_POLICY_CHANGE.md) for exact scope, verification and the retained anonymous renter-sharing exception.

### Tenant Identity Function
Policies resolve the authenticated agent's `profile_id` via `private.current_agent_profile_id()`, which maps `auth.uid()` (from Supabase JWT `sub` claim / `request.jwt.claim.sub`) to `profiles.id`.

### Policy Matrix
| Table | Authenticated Agent Access | Public (`anon`) Access |
|---|---|---|
| `profiles` | Read/Update own row (`auth_user_id = auth.uid()`) | Public Concierge reads only intentionally public branding columns via controlled server query by `agent_slug` |
| `clients` | Full CRUD where `agent_id = current_agent_profile_id()` | None (inserts via validated public lead-capture endpoint with explicit consent) |
| `renter_preferences` | Own agent and linked client only | None |
| `searches` | Own agent and linked client (if present) only | None |
| `matches` | Full CRUD where parent `searches.agent_id = current_agent_profile_id()` | None |
| `comparisons` | Own agent and linked client (if present) only | Read-only lookup by unguessable 256-bit `share_token` when `status = 'SHARED'` |
| `comparison_properties` | Full CRUD via parent `comparisons.agent_id` | Read-only via shared comparison token |
| `interactions` | Own agent and linked client (if present) only | None |
| `tasks` | Own agent and linked client (if present) only | None |
| `tours` | Own agent and linked client (if present) only | None |
| `leads` | Own agent and linked client only | None |
| `properties`, `floor_plans`, `property_sources`, `property_pricing` | Shared read; system-only writes | Public read of active properties on concierge & shared reports |

## 2. Secret & Key Protection

- **Zero Service-Role Keys in Client Bundles:** `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, and `LOCAL_AUTH_JWT_SECRET` are strictly non-`NEXT_PUBLIC_` variables accessed exclusively in Node.js server modules (`import "server-only"` semantics / Next.js server boundaries).
- **Session Cookies:** Stored as `HttpOnly`, `SameSite=Lax`, `Secure` (in production) signed JWT cookies (`pai_session`) or Supabase SSR cookies.

## 3. Public Endpoint Controls & Rate Limiting

- **Input Validation:** Every `POST`/`PATCH`/`DELETE` endpoint parses inputs through strict Zod schemas (`src/lib/validations/*`), rejecting malformed UUIDs, oversized payloads, or unexpected enum values with `400 Bad Request`.
- **Rate Limiting:** Public endpoints (`/api/concierge/*`, `/api/auth/*`) enforce sliding-window IP rate limits (`src/lib/security/rate-limit.ts`) returning `429 Too Many Requests` when exceeded.
- **Unguessable Comparison Links:** Generated with Node.js `crypto.randomBytes(24).toString("base64url")` (192+ bits of cryptographic entropy).
- **Explicit Renter Consent:** Personal contact information submitted on `/search/[agentSlug]` requires an explicit boolean `consentGranted: true` checkbox acknowledging AI assistance and locator contact permission; timestamp and consent copy are persisted on the `leads` table.
