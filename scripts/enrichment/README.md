# Official-site enrichment (review-only pilot)

Use independently discovered operator websites, never restricted provider records as the discovery seed. Obtain and document permission for automated access before adding a live collector. For now, use local, approved sitemap and HTML snapshots; this module makes **no network requests**, writes no database records, and does not publish, match, or schedule anything.

1. Collect official operator sitemap XML and individual community HTML snapshots through an authorized method. Do not circumvent access controls or terms. Verify that the page is first-party.
2. Create a local manifest (example below). Rules are exact host and path prefix allowlists. Set the actual snapshot date and set approved only for independently confirmed first-party pages.
3. Run `node scripts/enrichment/run.mjs /path/to/manifest.json > /private/review.json`.
4. Review discovered URLs and obtain approved HTML snapshots for the next batch. Manually verify city/metro, street, name, operator and leasing phone. ZIP validation is only a coarse regional check, not geographic verification. The parser extracts only explicit ApartmentComplex JSON-LD; missing fields, unit-like addresses, conflicting candidates and possible duplicate sites remain unapproved. Operator is null unless independently confirmed. No automatic publication or provider linking.
5. Run regression tests: `node --test scripts/enrichment/official-web.test.mjs`.

Example manifest (synthetic):

```json
{
  "checked_on": "2026-12-13",
  "rules": [{"host":"example.com","prefix":"/communities/"}],
  "sitemaps": ["sitemap.xml"],
  "pages": [{"url":"https://example.com/communities/test","file":"test.html","approved":true}]
}
```

Batch maximum: 100 pages, 10 sitemap snapshots, 2 MB per snapshot. Output stays local and is intended for admin review. No credentials required. Use the existing intake review process for a subsequent authorized import; do not insert into the canonical catalog directly.

## Live collection

The owner confirmed automated collection for this pilot. Confirm site-specific access restrictions at each run; do not bypass challenges, denied robots paths, quotas or redirects. The collector uses an identified agent, applicable robots groups, a minimum three-second interval within a host, and no retries after a host stops. The 10-URL cap applies to detail work; RPM's official directory is one request containing multiple public property cards. Prefer current official regional directory URLs for discovery; do not use paid/restricted provider data as seeds. The residency footprint is an explicit DFW city allowlist, not a proof of inventory or a comprehensive metro boundary.

```sh
pnpm test
pnpm lint
node scripts/enrichment/live.mjs --confirmed-permission https://rpmliving.com/cities/dallas-texas/ > /private/official-review.json
```

For each result, verify that the first-party record identifies a physical DFW community with a published leasing line, website and current operator before saving. The operator's listing can verify the website link without requesting the destination. A listed phone is not phone-confirmed. Current Willow Bridge listings are attributed to Willow Bridge, not Lincoln's remaining corporate entities. MAA results whose advertised leasing address is suite-level stay out of staging. Missing, conflicting, challenged, non-DFW and incomplete records remain held outside the write batch. The source date records website verification, not listing availability.

The dedicated destination in the existing Supabase `intake` schema is `intake.official_community_staging` (see `private-staging.sql`). It is protected by RLS and revoked from browser roles. It is intentionally separate from existing provider evidence, identities, observations and the public property catalog. The collector does not write directly. A privileged operator should reject ambiguous within-batch sites then insert by `postal_code || ':' || intake.street(address)` with `ON CONFLICT DO NOTHING`, read back the count and audit duplicates without overwriting prior evidence. No provider joining, scheduling, public API exposure or auto-publishing.

For a reviewed batch of at most 200 collector records, generate an insert-only statement with `node scripts/enrichment/staging-sql.mjs first.json second.json`; review the input scope and execute it only against the private project. Exact repeated observations collapse. Conflicting rows for a site or a name/city stay out; existing staging rows are never overwritten. A public operator property page is the official website when an operator's separate destination is absent, ambiguous or not HTTPS. No third-party property links are fetched. MAA detail documents have a 4 MB per-response cap for their rendered contact markup; every other HTML page stays at 2 MB. This does not relax any site access restriction.

Additional DFW discovery sources are tracked in the manifest (Gables, BH, Bell and ZRS). The ZRS regional directory confirms management and street address but does not publish a leasing line on its cards. Stage a ZRS row only after cross-checking the exact community against its linked property's official contact page; retain that URL as the property website and the ZRS directory as management evidence. This is a reviewed input, not an automated inference.

Knightvest details are individually reviewed before running the insert-only
staging generator. The named Knightvest detail page must provide the community
identity, street, city, leasing telephone and linked official website. If the
detail omits ZIP, corroborate the exact street number, street, city and state
against the U.S. Census geocoder's Public Address Ranges benchmark; use its ZIP
only for a unique exact equivalent match. The geocoder is not evidence of
management, phone, unit availability or a rooftop coordinate. Hold missing,
conflicting, or non-exact records and retain the validation outcome privately.
