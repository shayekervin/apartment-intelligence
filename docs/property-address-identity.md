# Property address identity and human review

This additive layer identifies properties by address, never by their names. It does
not replace the existing intake pipeline or change its publication behavior.

## Applying the additions

The normal migration runner applies these migrations in order:

- `20261227000100_property_address_identity.sql`
- `20261227000200_property_match_proposals.sql`
- `20270106000000_address_normalization_alignment.sql`

For the embedded local database, run `pnpm db:migrate` (application bootstrap also
applies pending migrations). Apply the same SQL through the established Supabase
migration process for a hosted database. The migrations are tested against real,
isolated PGlite databases, including an upgrade with existing properties.

Migration `20270106000000_address_normalization_alignment.sql` aligns
`public.clean_property_address()` and `intake.street()` so common Dallas road
suffixes (`fwy`/`freeway`/`frwy`, `ext`/`extension`, `way`, `tpke`/`turnpike`/`trnpk`,
`expwy`/`expressway`/`expy`, `tlwy`/`tollway`, `loop`, `plz`/`plaza`, `sq`/`square`,
`xing`/`crossing`, `row`, `cutoff`) normalize consistently across both functions.
Suffix-only abbreviations are anchored to the end of the street (before any optional
post-direction) so names such as `100 Plaza Dr` and `100 Crossing Blvd` keep their
original tokens. Existing `intake.official_community_staging.site_key` values remain
accepted via `intake.street_legacy()`.

The first migration backfills only the new `house_number`, `street_norm` and
`zip5` columns. It preserves every original column, including `updated_at`.
`address_key` is a stored generated column in the format
`house_number|street_norm|zip5`. The index is deliberately nonunique: potential
duplicates remain separate records for a human to assess. A trigger keeps the new
fields current when a property is inserted or its address/postal code changes.

## Cleaner

```sql
select public.clean_property_address(
  '100 North Main Street Suite 20, Dallas, TX 75201-1234'
);
-- {"house_number":"100", "street_norm":"n main st", "zip5":"75201"}
```

The same database function powers backfill, future property writes and matching.
It accepts a street line with a separate postal code, a street line ending in a
ZIP, or a comma-separated full US address. It removes labeled apartment/suite/unit
suffixes, normalizes case, whitespace, street suffixes and compass directions,
removes numeric ordinal suffixes, and preserves leading ZIP zeros. A supplied ZIP
that contradicts an embedded ZIP makes the entire result null.

Unsupported or ambiguous input returns SQL NULL, leaving all identity fields
blank. Examples include missing ZIPs, PO boxes, intersections, house-number ranges
or fractions, unfamiliar street suffixes, and full addresses without a comma
between street and city. This is conservative syntax normalization, not postal
validation or geocoding; a syntactically valid ZIP is not proof of deliverability.

## Alternative names

`public.name_alias(community_id, alias, source, confirmed)` retains separate names
and their provenance. `community_id` references `properties.id`; `confirmed`
defaults to false. The same alias may have multiple sources. Its composite primary
key prevents repeating the same property/name/source tuple.

Only a trusted system connection can insert an alias and update its confirmed flag.
The separate `aliases_for_locator` projection returns the community ID and alias
only for confirmed rows with explicit, current locator-view identity permission
for the exact source string; provenance remains system-only. A source string
may be a provider code or another exact rights key with supporting evidence.
No alias operation changes the property name.

## Generate and review suggestions

`merge_proposal.source_record` references the existing `intake.observations.id`,
not an external provider ID. This preserves an unambiguous link to the source
record and its provenance. `candidate_community_id` references `properties.id`.

Use a trusted server-side connection with the authenticated reviewer's verified
JWT subject from `intake.admins`. Ordinary authenticated SQL/RPC callers, including
intake admins, cannot run this mutation directly. No app route exposes the trusted
connection; do not put server credentials in a browser or trust a client-supplied actor.

The SQL equivalent is `public.propose_property_matches(uuid)`. It processes one
observation per call, so callers can run it for each source observation in a batch.
It accepts the existing `address`/`postal_code` fields and the RentCast
`street`/`zip` fields. It ignores names and any supplied identity code.

- Exact identity keys score **1.0000** and rank first.
- Fuzzy candidates must have the **same ZIP and house number**. Distinct padded
  street trigrams must have Dice similarity of at least **0.65**. Their score is
  `0.5 + 0.49 * similarity`, rounded to four places, always below an exact match.
- Different ZIPs and different known house numbers are excluded, even for
  identical names. Demo properties and properties without complete identities
  are excluded.
- Only unlinked, held observations from providers with current processing,
  permanent storage, matching permission and an explicit current identity AI-match right are eligible.

The function only inserts pending proposals. It never updates properties,
observations, aliases or identity links. A composite primary key on
`(source_record, candidate_community_id)` and `ON CONFLICT DO NOTHING` prevent
repeat inserts, including competing calls. Reruns retain prior scores and human
review decisions, then return proposals sorted by score and candidate ID.

A human reviewer records approval or rejection through the trusted system only.
Raw suggestions are never exposed directly to authenticated clients. A status
change still records a decision without automatically merging a property.

## Verification

`pnpm test` includes 32 supported cleaner addresses, 24 rejected inputs, upgrade
and trigger checks, name collisions across ZIPs, exact-before-fuzzy ranking,
idempotent calls, preserved decisions, unchanged property/source data, alias
provenance and authorization checks. All fixture addresses are synthetic.
Run `pnpm lint && pnpm test && pnpm build` before saving further changes.
