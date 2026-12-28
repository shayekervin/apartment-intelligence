# Shared reference data and private locator records

Migration: `supabase/migrations/20261227000000_shared_private_rls.sql`.
Rollback: `supabase/rollbacks/20261227000000_shared_private_rls.sql`.

This change only alters row policies, RLS flags and privileges. It does not change
columns, tables, data, indexes, triggers, function bodies or application code.
Every table below has both `ENABLE ROW LEVEL SECURITY` and
`FORCE ROW LEVEL SECURITY`. Authenticated callers are tested as a non-superuser
PostgreSQL role with distinct `auth.uid()` claims, not as the database owner.

## Table-by-table changes

Published shared tables get `<table>_shared_read`: authenticated users with a non-null
JWT subject can select reference rows. No shared table has an authenticated write
policy. Raw intake tables instead revoke ALL privileges from `authenticated`,
`anon` and `PUBLIC`, with no raw SELECT policy. Only source-rights-filtered
views expose eligible facts; held evidence is not published.
Trusted database owners/BYPASSRLS system connections remain responsible for writes
and need the relevant table privileges. Existing curated anonymous catalog SELECT
policies are retained.

| Shared table | Previous rule changed |
| --- | --- |
| `public.properties` | Replace authenticated SELECT; remove authenticated INSERT and UPDATE policies. |
| `public.floor_plans` | Replace authenticated SELECT; remove authenticated INSERT and UPDATE policies. |
| `public.property_sources` | Replace authenticated SELECT; remove authenticated INSERT policy. |
| `public.property_pricing` | Replace authenticated SELECT; remove authenticated INSERT policy. |
| `public.property_locator_notes` | Replace authenticated SELECT; remove authenticated INSERT and UPDATE policies. This is property-wide reference information, not an owned deal. Anonymous access remains denied. |
| `intake.units` | System-only raw unit details; FORCE RLS. Only authorized unit facts appear in filtered views. |
| `intake.observations` | System-only raw JSON, held observations, and match candidates; FORCE RLS. |
| `intake.identities` | System-only raw provider identity mappings; FORCE RLS. |
| `intake.providers` | System-only provider permission/configuration metadata; FORCE RLS. |
| `intake.directory_leasing_authorizations` | System-only authorization evidence; FORCE RLS. |

Each private table gets `<table>_owner_only`, a `FOR ALL TO authenticated` policy
with both `USING` (existing rows) and `WITH CHECK` (new/updated rows). The tenant
anchor remains `private.current_agent_profile_id()`, the actual existing helper.
TRUNCATE, REFERENCES and TRIGGER privileges are also explicitly revoked from
`authenticated`, `anon` and `PUBLIC` on private tables: TRUNCATE bypasses RLS and
must not be inherited from hosted default grants. The prior source migrations
never granted these private privileges; rollback restores that canonical baseline,
not any out-of-band ACL expansion.

| Private table | Rule after replacement |
| --- | --- |
| `public.clients` | Own `agent_id`; retains existing owner-only CRUD semantics. |
| `public.renter_preferences` | Own `agent_id` **and** own linked client; closes the cross-client reference gap. |
| `public.searches` | Own `agent_id` and own linked client, if present; closes the cross-client reference gap. |
| `public.matches` | Own parent search, including its client boundary. These are renter-specific recommendations, not shared identity-match suggestions. |
| `public.comparisons` | Own `agent_id` and own linked client, if present; folds prior restrictive INSERT/UPDATE checks into all-action protection. |
| `public.comparison_properties` | Own parent comparison, including its client boundary. |
| `public.interactions` | Own `agent_id` and own linked client; consolidates prior restrictive write checks and applies them to visibility too. |
| `public.tasks` | Own `agent_id` and own linked client, if present; consolidates prior restrictive write checks and applies them to visibility too. |
| `public.tours` | Own `agent_id` and own linked client; consolidates prior restrictive write checks and applies them to visibility too. |
| `public.leads` | Own `agent_id` and own linked client; closes the cross-client reference gap. |
| `public.commissions` | Replace four action-specific policies with own `agent_id`, own linked client and own linked tour when present. Existing trigger checks remain. Deals and invoices both live here. |

The later source-rights, alias, proposal and historical-observation migrations also keep raw evidence and writes system-only. Ordinary locators can read authorized fact and confirmed-alias projections.

Tables outside these groups retain their existing rules. In particular, operator
membership (`intake.admins`), raw acquisition/job tracking, and separately gated
name-evidence staging tables are not made shared. No new alias, suggestion, deal
or invoice tables are invented.

## Elevated function access

RLS does not constrain a SECURITY DEFINER function owned by a bypass-capable role.
EXECUTE is therefore revoked from `authenticated` and `PUBLIC` for both the public
wrappers and their direct intake targets:

- `public.provider_intake` / `intake.dispatch`
- `public.rc_review` / `intake.rc_review`
- `public.inventory_review` / `intake.inventory`
- `public.get_public_comparison_by_token`
- `public.submit_public_comparison_feedback`
- `public.get_public_tour_passport_by_token`
- `public.submit_public_tour_passport_update`
- `public.capture_public_concierge_lead`

These multi-action intake functions cannot safely remain callable by authenticated
admins just for their read operations without changing function bodies. They now
require a trusted system connection; membership in `intake.admins` alone is not
sufficient. Existing explicit service-role function grants are preserved.

**Anonymous renter sharing is an explicit exception to owner-only access.** The
existing anonymous token/consent RPC grants are preserved. Anyone holding a valid
comparison/passport link can still use that published renter view while signed
out. This change guarantees tenant isolation for authenticated SQL/RPC access,
not elimination of intentional bearer-link sharing. Signed-in users calling those
public RPCs now receive permission errors. Removing anonymous sharing entirely
would be a separate product behavior change.

## Local verification

`tests/shared-private-rls.test.ts` applies the real migrations to disposable local
PGlite PostgreSQL databases and creates two distinct auth users and locator
profiles. User B is also an intake admin, to verify that membership is no bypass.
It checks:

- Published reference rows are readable; raw intake/held rows are denied even to authenticated intake admins.
- Every shared INSERT/UPDATE/DELETE/TRUNCATE is denied and data is unchanged.
- Every private table hides A's rows from B on SELECT, INSERT, UPDATE, DELETE and
  UPSERT, while B can perform full CRUD on B's own data.
- Spoofed owner IDs, owner transfers, cross-owner parent/client references and
  missing JWT subjects cannot bypass the policies.
- RLS is enabled/forced, no shared write policies/grants remain, and elevated RPCs
  reject authenticated users even with intake-admin membership.
- Rollback restores the complete prior policy, table ACL/RLS and function ACL
  catalogs; reapplication restores the secured catalogs.
- An unexpected policy causes migration failure and transactional rollback.
- Private TRUNCATE and structural privileges are denied, even after simulating
  broader hosted grants before applying the migration.

Existing acceptance tests seed shared reference data through explicit test-only
system helpers. Real locator service calls are additionally asserted to fail on
shared creation, verification and notes writes. No production bypass is added.

Run `pnpm lint`, `pnpm test`, and `pnpm build`. For a slow cold PGlite startup, the
same tests can be run with an explicit time allowance (assertions unchanged):

```sh
pnpm exec vitest run tests --testTimeout=120000 --hookTimeout=120000
node --test scripts/enrichment/*.test.mjs
```

## Undo and operational limits

The rollback file lives outside `supabase/migrations` so startup cannot apply it
accidentally. Run either direction atomically through the existing migration
runner, or use a trusted owner connection:

```sh
psql "$DATABASE_URL" --set ON_ERROR_STOP=1 --single-transaction \
  --file supabase/rollbacks/20261227000000_shared_private_rls.sql
```

Prefer shipping this rollback SQL as a new, later migration so migration history
remains consistent. For a manual rollback, stop the app and coordinate the source
revision and migration ledger: local tracking is `public._schema_migrations`,
while Supabase tracks its own migration history. Do not delete the forward
migration's ledger entry while leaving its file active, or startup will reapply
it. The rollback is for the immediate preceding state, before later policy
migrations, and deliberately restores the old weaknesses. The catalog round-trip
test verifies the repository baseline, not unreviewed deployment-specific ACLs.
The forward migration refuses unknown policies rather than silently retaining a
permissive override.

Existing shared editing, verification and intake-admin screens will receive
permission errors until a separately authorized system workflow supplies writes.
This is the intended rule change; the UI and services have not been redesigned.
All rows/columns of the five newly readable intake tables, including raw held
observations and authorization evidence, become readable to logged-in locators.
That follows the requested shared classification and should be understood before
applying to a populated database.

Existing rows with mismatched owner/client or owner/tour links become invisible
under the stricter rules; no data is repaired or deleted. Review any such legacy
links before deployment, including foreign-key cascades, which PostgreSQL enforces
outside normal row-policy checks. No hosted database or production data was
inspected or modified by this local work.
