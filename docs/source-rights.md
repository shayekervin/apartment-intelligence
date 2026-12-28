# Source permissions

Migration `20261226230000_source_rights.sql` adds two shared, operator-managed
tables and three read-only views. It does not seed permissions or change existing
catalogs, imports, application queries, screens, or the chat assistant.

`public.source_rights` has one row per `(source, field_group)`. The four switches
default to false and are independent. `evidence_ref` must describe or reference
the permission. `expires_at` is a timestamp with time zone; NULL means no scheduled
expiry. Missing rows and permissions expiring at or before the current statement
are denied. Unknown uses and NULL inputs are also denied.

Call `public.can_read(source, field_group, use)` with one of these uses:

| Use | Switch |
| --- | --- |
| `store` | `can_store` |
| `locator_view` | `can_locator_view` |
| `renter_display` | `can_renter_display` |
| `ai_match` | `can_ai_match` |

The views read the existing `intake.facts` table. `source` is the originating
observation's provider code. `field_group` is the fact's scope before the first
colon: `identity`, `property`, `pricing`, `locator`, `layout`, or `unit`.
For example, `layout:a1` uses the `layout` permission. Source and group must match
exactly; a permission for one source cannot authorize another source's facts.

- `public.facts_for_locator` is readable by authenticated locators and includes
  only facts allowed by `can_locator_view`.
- `public.facts_for_renter` is readable by renters and locators and includes only
  facts allowed by `can_renter_display`. Private `locator` facts remain excluded
  even if that permission is accidentally enabled, preserving the existing
  renter boundary for commissions and internal notes.

- `public.facts_for_ai_match` is available to the trusted system only; its facts require explicit AI-match rights and provider match permission, and exclude private locator facts. Never expose it directly to renters or locators.

All three projections require an active upstream provider permission and a linked observation for the same property; held, mismatched, withdrawn or expired source records are not publicized even when individual field switches are enabled. Locator access also requires a non-null authenticated subject. The raw intake tables are system-only; source permission evidence, observations, aliases, merge suggestions and historic evidence cannot be read directly by logged-in locators. Verified reference data and tenant-owned records keep their existing access rules.

The views start empty until matching permissions are recorded. Their barrier
filters keep unapproved facts out of queries without granting callers access to
raw intake records, permission evidence, or audit history.

Database operators (or Supabase's server-only service role) manage permissions.
`public.source_rights_audit` records every insert, update, and delete, including
before/after row snapshots and the time. It captures `auth.uid()` when a user
identity is present, the acting database role, and the database login. Direct
operator changes without a user identity are attributed to that database login;
use individual accounts when individual attribution is needed. Ordinary app
users cannot change permissions or history. Service-role users cannot rewrite
or truncate history; database owners retain administrative control.

These are additive database building blocks. Existing consumers continue to use
their existing access paths. To enforce the new permissions in a future import,
matching job, or app query, that consumer must call `can_read` or read the
appropriate view. Expiry hides facts in these views; it does not automatically
purge retained data. No deployment or production migration is performed merely
by committing this change.
