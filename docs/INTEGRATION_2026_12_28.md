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

## Release blocker: reconcile rights and shared reads

Do not merge or deploy this branch as-is. The source-rights task denies access when a source/field-group permission is absent or expired; its filtered views deliberately avoid granting access to raw intake tables. The database-sharing task grants authenticated users raw SELECT on `intake.observations` and other intake reference tables, including held records, regardless of these rights. That can bypass the intended source-permission boundary. The original changes are preserved here for review, not asserted to establish a safe live policy.

Recommended resolution: keep raw provider observations/held records internal; expose only authorized source fields and approved reference records to logged-in locators; preserve explicit renter and AI-use gates. Reconcile the newer alias/proposal/observation review permissions with system-only writes, and provide an authorized system verification path rather than re-enabling direct locator writes. Verify effective hosted Supabase privileges and renter/locator flows before promoting the integration. No real-source retention rights are inferred from these code changes.
