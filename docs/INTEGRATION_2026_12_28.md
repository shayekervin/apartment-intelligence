# December 27 Codex change integration

This branch preserves the four completed task changes against GitHub main `bda166a5c8e8b7e587a36d31b075d3cfeeeb1e03`. The cloud commit IDs were not available on GitHub. Original recorded file edits and generation scripts were recovered, applied to a byte-verified copy of the base tree, and checked against each original commit's file count and insertion/deletion totals:

| Original commit | Work | Files | Additions / deletions |
| --- | --- | ---: | ---: |
| `1578d3f` | Startup configuration and source rights | 12 | 571 / 20 |
| `8d97a38` | Address identity and match proposals | 5 | 589 / 0 |
| `4629da0` | Immutable observation history | 4 | 381 / 0 |
| `95f6674` | Shared/private database policies and rollback | 11 | 1080 / 28 |

The overlapping verification-test changes merged cleanly. One combined test initially failed because the observation task exercised a locator write that the database-sharing task intentionally denies. The integration test now explicitly verifies the locator write is rejected and tests observation creation through the existing **test-only** system fixture. It does not grant new production privileges or route a locator request through an elevated connection.

## Validation

- Frozen-lockfile dependency installation in an isolated environment.
- TypeScript passed; 202 Vitest tests in 19 files and one enrichment test passed, including the two-user RLS and rollback checks.
- Production build passed using an isolated in-memory database and synthetic signing configuration, with existing `jose` Edge Runtime warnings. No production services or real data were used.

## Rights and sharing conflict: resolved in this review branch

The first integration exposed a conflict: the source-rights task denied unlicensed/expired data while the sharing task granted direct authenticated reads of raw intake records. The unpublished migrations have been reconciled so the raw intake grant never exists in the migration sequence. The full raw observation, unit, provider, provider-identity and leasing-authorization tables remain system-only; verified shared reference and owner-private records preserve their separate access policies.

The locator/renter/AI fact projections require explicit current per-use field rights, active upstream provider permission, and linked evidence from the same property. The AI projection is server-only and excludes internal locator fields; renter access also excludes those fields. Confirmed aliases have a filtered locator projection; raw aliases, proposals and immutable observation history are system-only. The address-matching proposal function now requires both the existing provider-level matching grant and current identity AI-use permission, even for a trusted caller. No locator is elevated to system role by an app route.

Reconciliation was tested against independent disposable PostgreSQL instances, including a simulated Supabase service role with broad default grants. Direct raw reads/writes fail for both anonymous and logged-in users (including reviewer membership); permitted, linked facts remain readable in their intended projections, held and mismatched records remain private, rights withdrawal removes visibility, and system-only append/review operations remain functional. The combined suite passes 208 Vitest tests and one enrichment check, and TypeScript passes. RLS rollback and reapplication of the original policy migration still pass the exact catalog comparison.

## Before production

The original source-rights implementation is additive: existing published catalog and inventory consumers still use their existing independent publication/authorization paths, not these new field-level views. Before any new provider-data import or launch relying on field-level permissions, connect those consumers and promotion jobs to the new explicit rights gates, resolve retention rights for actual providers, and provide a controlled system verification/reviewer workflow. Verify the effective privileges in an isolated hosted Supabase environment, deployment configuration, and real browser renter/locator flows. Do not apply migrations or merge merely because local tests pass. No source rights are inferred or production data modified here.


## Follow-up: provider import/promotion and isolated preview

- The new `20261228020000_provider_publication_rights.sql` migration connects the generic provider intake path to current storage permissions for raw payloads (`raw_record`) and mapped field groups. Rows without storage permission are rejected before observation insertion. Shared-table publication additionally requires explicit permanent permissions for all relevant shared uses; storage-only records stay held. No grants are seeded. The independent official-directory release and first-party leasing-office verification flows retain their separate explicit authorization requirements.
- Because the older shared tables denormalize provider facts, restrictive read policies now hide whole rows if any associated relevant provider permission becomes invalid (including historical materialized changes). Locator-only fields have their own check and cannot make renter or AI access permissible. The checked-plan eligibility view additionally tests both renter and AI permissions before matching or tour shortlist eligibility. The regression fixture verifies a valid checked plan becomes ineligible on withdrawal of either use. No real property import or live migration occurred.
- This is one conservative migration slice, not a complete retention/purge job: historical persisted tenant snapshots, specialized provider acquisition paths (including existing RentCast probes), independently authorized directory publication, per-field redaction, and operational reviewer workflows still need separate review before importing actual provider data. Coarse row hiding is intentional until precise field projections replace the older tables.
- Vercel preview builds failed at startup because the new required local signing secret was absent. The integration branch is configured with a separate sensitive signing key, empty branch-specific overrides for the inherited production Supabase URL/key and paid OpenAI key, and disposable in-memory local storage. Startup rejects any accidentally inherited live backend or paid-service credentials in this mode. The preview carries a fictional-data warning and noindex metadata; it is not a persistent hosted database or a production deployment. The lockfile and package allowlist are no longer excluded from Vercel builds; repository deployment configuration explicitly installs the frozen pnpm lockfile. This overrides the old npm install command that still appeared in preview build logs.
- Production settings, main, and the live database remain unchanged. A real hosted staging environment with separate Supabase credentials is still required for end-to-end authentication, role/grant, and workflow verification. Never put real renter data into the disposable preview.
