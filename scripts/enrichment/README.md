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
