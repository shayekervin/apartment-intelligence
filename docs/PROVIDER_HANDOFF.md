# Apartment Intelligence · DFW data handoff

## Operating status

The existing catalog is canonical. The intake module adds a private source history, provider controls, duplicate review, unit observations and a dashboard at [/dashboard/coverage](https://apartment-intelligence.vercel.app/dashboard/coverage). Sign in with an approved administrator account. Use **Properties** for individual manual entries, leasing calls, verification and corrections.

Only **Leasing office** accepts first-party files initially. The operator must have permission to retain and share the facts. Never upload a third-party export through this option. No vendor account, data entitlement, API budget or right to reuse a trial is implied by a provider entry. Do not upload renter information, credentials or test fixtures.

## What Dot should deliver for each source

- [ ] Provider, contract owner, contact, account type, written eligibility, DFW markets and covered property types.
- [ ] Documentation and version, authentication method, production and sandbox endpoints or secure file delivery instructions. Supply a secret manager reference. Keep actual keys out of chat, email, tickets, the repository, URLs and browser variables.
- [ ] A shareable redacted example plus dictionary with stable community, building, layout and unit identifiers. Include nulls, a price change, a withdrawal, source timestamps, timezone, pagination and update/deletion rules.
- [ ] Separate evidence for automated access, processing, raw storage, derivatives, matching, third-party AI processing, locator use, public display, redistribution, attribution and link requirements. List allowed fields by audience. Include expiration, retention after termination, takedown deadlines and prohibited uses.
- [ ] No-charge allowance, usage already consumed across **all** clients, costs per endpoint/page, rate window, reset instant and timezone, expiration, overage behavior and confirmation of no payment, auto-renewal or billable overage authorization.
- [ ] Explain whether rents are asking, effective or estimated, concessions and eligibility, lease terms, mandatory fees, availability dates and whether data is verified by leasing.

| Provider code | Additional activation evidence and sample |
|---|---|
| rentcast | Developer entitlement, exact billing window and remaining calls, exclusive key usage, permitted listing fields, third-party exceptions and removal procedure. Cap at 50 attempts or the lower remaining allowance. Keep estimates separate. |
| housingfeed | Confirm Dallas versus wider DFW coverage. Supply the applicable feed agreement, canonical listing links, attribution, photo exclusions, expiration and deletion rules. Evaluation or preview access alone stays off. |
| hellodata | Written approval for this real estate software business, sandbox and production permissions, property search and details schemas, unit IDs, fee and concession semantics. |
| rentometer | Confirm actual API trial credits, permitted benchmarks, aggregation and attribution. Treat as market context only. |
| smart | DFW sample feed, API or file delivery, community IDs, construction versus open status, management fields and redistribution scope. |
| aln | Authorized commercial feed entitlement, schema, update and withdrawal deltas, submarket definitions and locator-only field rights. |
| mri | ApartmentData feed authorization, export or API specification, DFW inventory granularity, refresh cadence and permissible outputs. Market reports alone remain context. |
| dallas | Dataset URL and version, permitted reuse, registration key, address and name semantics, active/inactive field, publication date and coverage boundaries. |
| hud | Exact dataset, federal property key, program and geographic scope, vintage, attribution and field limitations. Do not treat assisted units as vacancies. |
| census | Survey, vintage, geography IDs, variables, margins of error, allowed use and release date. Context only. Never use demographic fields for scoring. |

## First-party file contract

Use UTF-8 CSV with one header row or a JSON array of objects. Maximum **250 rows and 1,000,000 bytes** per import. Split larger exports upstream. Use the bundled [header template](direct-import.csv). Keep optional fields blank when unknown. A blank never clears an existing fact.

| Fields | Meaning |
|---|---|
| external_id, observed_at | Stable community ID within the source, repeated for each layout or unit. Use the original observation time in ISO 8601 with offset, such as 2026-12-01T10:00:00-06:00. |
| property_name, address, city, state, postal_code | Required identity. Use street address only, TX and five-digit ZIP or ZIP+4. Review market coverage before loading. |
| neighborhood, latitude, longitude, website_url, phone, description, pet_policy, parking_information, amenities | Coordinates travel together. Use public HTTPS links. Amenities are an array or pipe-delimited text. |
| minimum_price, maximum_price, special_offer, fee_notes | Community asking rent in whole dollars. Never put locator terms or private conditions here. |
| floor_plan_name, bedrooms, bathrooms, square_feet, pricing_min, pricing_max, availability_status | One layout per row. Name, beds and baths travel together. Status is AVAILABLE, LIMITED, WAITLIST or UNKNOWN. Normalize plan codes across providers first. |
| building, unit_number, unit_rent, unit_status, available_on | Preserve leading zeros and use a stable building label across sources. Status is AVAILABLE, LEASED, WAITLIST or UNKNOWN. Dates are YYYY-MM-DD. Unit evidence stays in the admin history. |
| management_company, send_commission_pct, escort_commission_pct, flat_bonus_amount, min_lease_months, income_requirement_multiplier, guest_card_rules, min_credit_score | Locator-only terms. The validator also accepts existing screening policy fields such as accepts_co_signers and restricted_dog_breeds. Use true or false for booleans. |

Do not infer a vacancy from the existence of a unit. Send explicit changes. Omitting a unit never removes it. An imported unit is not a verified quote and does not write to unit_quotes. A feed observation cannot self-assert VERIFIED. Verify through the existing property page.

## Integration procedure

1. Review the evidence. Keep unsupported licenses disabled. Temporary retention, required attribution not shown by the app, dynamic takedowns and mandatory deletion require additional implementation before activation. The permanent catalog cannot be made private by disabling future imports.
2. Test a synthetic sample locally with pnpm test. Use tests/feed.test.ts for provider mappings and tests/intake.test.ts for actual PostgreSQL merge behavior. Never test paid endpoints. Check CSV, JSON, missing keys, repeated deliveries, conflicting IDs, stale events, lower priorities, private fields and withdrawals.
3. A database operator edits the single row in intake.providers. No client has write access to these controls. Use mapping as a JSON object of canonical field to source path, such as {"external_id":"property.id","city":"location.city"}. When nonempty, include every desired field, even exact matches. Empty mapping expects canonical headers. Normalize complex arrays, credentials, PII and excluded fields upstream. The **entire original row** must be approved for permanent storage. Keep credentials out of mapping and evidence.
4. Set evidence to a nonsecret decision reference. Set process_ok, store_ok, permanent_ok and enabled only with proof. Otherwise the import is denied. A context feed requires external_id and observed_at, plus the approved context attributes. Private staging stores originals and mapped rows in intake.observations without catalog writes. To publish, require kind community, display_ok, match_ok, no expiry and an explicit approved_fields array including all identity fields. Approve the downstream uses of each field before publishing. Reimport authorized rows after expanding rights. No automatic promotion of held rows.
5. Set priority and confidence from 0 to 100 and optional field_priority overrides by canonical field. Default provider values are 30 and 50. Direct imports use 90 and 85. A higher rank wins only for observations at least as recent. At equal rank, confidence cannot fall. Manual values, verification and conflicting lower-ranked data are protected. Repeated imports retain each source observation. Changes append only when values differ. Ambiguous identities require review. Align layout aliases and building codes before release.
6. Start with a small file. Check **Import log** for errors by row, then **Review** to link, separate or reject duplicates. Inspect conflicts, contact leasing, edit or verify in Properties and close the review. Check **Communities → Facts & history** for source IDs, confidence and amounts. Completeness uses ten equally weighted fields. Freshness flags missing or outdated sources, checks older than 30 days and selected volatile feed facts older than seven days. Outreach also covers missing fields and verification older than 14 days.
7. For automated feeds use the server-only Vercel secrets SUPABASE_SERVICE_ROLE_KEY, a random CRON_SECRET of at least 24 characters and FEED_<UPPERCASE_CODE> per provider. Example shape with placeholders only

       {"url":"https://example.invalid/approved-export","header":"X-Api-Key","secret":"REPLACE_IN_SECRET_STORE","format":"json","items":"data.rows"}

   The worker supports a fixed HTTPS GET with an optional Authorization, X-Api-Key or Api-Key header. Use the complete header value. Omit items for a top-level array. CSV is also supported. The worker processes **one bounded response** per scheduled run. Add a tested provider-specific adapter before using OAuth refresh, pagination, joins, bulk feeds, SFTP, deltas or multi-credit endpoints. Never silently truncate a feed.
8. Confirm an exclusive no-charge budget. Set window_start and window_end to the verified UTC billing window, allowance to the free ceiling, already_used to external usage and min_seconds to a conservative spacing. Every attempt reserves quota before fetch, including errors. RentCast also enforces a rolling 31-day ceiling of 50. Never reset a window early. Other clients must stop or reserve their quota independently. Keep scheduled false until configuration and secrets are verified. The daily Vercel trigger is 12:15 UTC. A missing cron secret denies requests. No automatic renewals, retries, redirects or budget resets.
9. Stop a source by setting scheduled and enabled false. Check for in-flight jobs, close the credential at the provider if necessary and review previously published fields. For removal requests trace intake.identities → observations → facts and changes, then review all catalog, history, comparison and downstream copies before deletion. Do not delete a shared community when other sources own facts.

## Security and deployment notes

- Existing Supabase RLS policies, locator storage, TREC components, unit quotes and pilot functions are unchanged. The public RPC is security invoker. Its private dispatcher checks the authenticated UUID against intake.admins. Worker actions are restricted to the service role. Do not grant access from profile names or user-editable metadata.
- All nine intake tables deliberately have RLS and no direct policies. Access goes through the narrow dispatcher. Owners add or remove verified user UUIDs via database administration. Never put user UUIDs in source.
- The private schema keeps source rows and history out of browser queries. Published facts join the existing catalog and may flow to public results and AI explanations. Only authorize fields where this is permitted.
- The existing deterministic matcher retains hard constraints and weights. Stale or low-confidence feed evidence caps the readiness component at one point. Hosted active searches exclude demo seeds. The local acceptance suite continues to use clearly marked fixtures.
- The repository's older numbered migrations and the hosted server's migration history differ. The additive provider_intake migration was applied independently. Do not replay the initial schema, reset the project or overwrite the hosted unit_quotes and pilot migrations.

## RentCast bulk listings

Open [Data coverage → RentCast](https://apartment-intelligence.vercel.app/dashboard/coverage?view=rentcast) as an administrator. The initial scope is active Apartment listings in named Texas cities. Listings do not cover every apartment community, and a recent asking rent is not a quote.

- The bulk collector uses the existing server-only FEED_RENTCAST credential with a fixed HTTPS origin and path. It requests 500 rows, reads X-Total-Count on page one and increments offset by 500 with the same filters. Stop on a short page, the first page's total, a provider failure, an unresolved run or the budget limit. Results can move during pagination. Never infer a lease or withdrawal from omission.
- The batch is operator-authorized and manual. No cron job runs this workflow. Keep scheduled, match_ok and display_ok false. Do not import these listings through the general file loader or the direct leasing option. Verify the billing dates, remaining plan usage across all clients, permission to retain data, takedowns and third-party conditions before authorizing another batch.
- After verification a database operator supplies a fresh 256-bit random ticket over a private channel. Only its SHA-256 digest is stored in intake.rc_batch. Set starts and ends equal to the verified provider window, a short expires timestamp, the approved cities and a budget within the remaining allowance. Never store the ticket in project files, request URLs or logs. The Vercel POST route /api/intake/rentcast-bulk accepts the bearer ticket, x-city and numeric x-offset headers. The Edge Function authenticates through the private SQL function with the same digest and expiration. Service credentials stay in Supabase.
- Process pages sequentially and wait at least the configured spacing. Reservations commit before the external fetch and count against both the batch and shared 45-attempt ceiling, including failures and the previous probe. For a missing response, inspect intake.rc_page and intake.runs before taking action. No automatic retry. Close the batch, retire the token and check the ledger before reporting. Quotas never renew automatically.
- Each snapshot retains the provider record in restricted intake.observations. The private latest view deduplicates by external listing ID, using lastSeenDate and reception time. The dashboard groups by normalized street and ZIP for research. Address groups can combine multiple buildings or split a campus. A unit label from an address is only a hint. Prices and unit details are never copied into public property, quote or floor plan records by the bulk job.
- Verify an address and community name independently. Add it under Properties if necessary. Only confirm a link when all pending listings at that street and ZIP correspond to the same community. This associates the source records without overwriting verified fields. Leave ambiguous sites pending. Record verified facts separately with the existing manual tools.
- For takedowns, identify all snapshots by provider and external ID, including older runs. Check linked property IDs and independent verification before removing affected data. The review view reads directly from retained observations.

### Community evidence, 13 December 2026

The private RentCast review groups by normalized street and ZIP. For this snapshot we required a matching city too, excluded rows without a ZIP and kept only reference IDs and possible names. Differences in names after punctuation and case normalization require review. A single candidate can also be outdated. Confirm with leasing before using the existing link action. One address may have several buildings or marketing names.

The source codes in intake.community_evidence identify these snapshots. Keep input files and site keys outside Git.

- portfolio uses property_id from the [HUD active portfolio](https://www.hud.gov/hud-partners/multifamily-preservation) dated December 1, 2026.
- lihtc uses hud_id from [HUD LIHTC](https://www.huduser.gov/portal/datasets/lihtc/property.html) through 2024. Verify any current program restrictions independently.
- permit uses permit_number from [Dallas building permits](https://www.dallasopendata.com/Services/Building-Permits/e7gq-4sah) limited to multifamily and mixed-income multifamily. These are historical use indicators only.
- city uses OBJECTID from the [Dallas GIS apartment layer](https://www.arcgis.com/home/item.html?id=c58a5af1817b49d491c60ad6b6d1a9a7). Only address and name were used for identification. No neighborhood risk or classification data enters recommendations.
- outreach uses the original row number from the December 13 Dallas-Calls.xlsx snapshot. A call list entry does not establish verification.

All references are for administrator discovery only. No catalog inserts, listing edits, public display or changes to renter matching. HousingFeed trial data must stay out of this permanent table. The processing permission for temporary evaluation is separate from the import switch, which requires permanent rights.
