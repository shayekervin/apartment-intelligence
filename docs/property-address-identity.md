# Property address identity and human review

This additive layer identifies properties by address, never by their names. It does
not replace the existing intake pipeline or change its publication behavior.

## Applying the additions

The normal migration runner applies these migrations in order:

- `20261227000100_property_address_identity.sql`
- `20261227000200_property_match_proposals.sql`

For the embedded local database, run `pnpm db:migrate` (application bootstrap also
applies pending migrations). Apply the same SQL through the established Supabase
migration process for a hosted database. The migrations are tested against real,
isolated PGlite databases, including an upgrade with existing properties.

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

An authenticated intake administrator can insert an alias and later update its
`confirmed` flag. Use a useful source reference, such as a provider plus record ID
or leasing-office URL and observation date. Alias text and provenance cannot be
rewritten or deleted through the authenticated role. No alias operation changes
`properties.property_name`. The matcher does not add or confirm aliases.

## Generate and review suggestions

`merge_proposal.source_record` references the existing `intake.observations.id`,
not an external provider ID. This preserves an unambiguous link to the source
record and its provenance. `candidate_community_id` references `properties.id`.

Use an authenticated account already registered in `intake.admins`:

```ts
const { data: proposals, error } = await supabase.rpc("propose_property_matches", {
  p_source_record: sourceObservationId,
});
```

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
  permanent storage and matching permission are eligible.

The function only inserts pending proposals. It never updates properties,
observations, aliases or identity links. A composite primary key on
`(source_record, candidate_community_id)` and `ON CONFLICT DO NOTHING` prevent
repeat inserts, including competing calls. Reruns retain prior scores and human
review decisions, then return proposals sorted by score and candidate ID.

An intake administrator can review source evidence and mark a proposal using the
existing authenticated database client:

```ts
await supabase.from("merge_proposal")
  .update({ status: "approved" }) // or "rejected"
  .eq("source_record", sourceObservationId)
  .eq("candidate_community_id", candidatePropertyId);
```

Approval records a human decision only. There is no merge trigger, automatic
publication, property mutation, or new review UI. Both tables enforce RLS; public
users and ordinary locator accounts cannot read or review the suggestions or
aliases. Administrators cannot insert arbitrary scores through direct table
writes; proposal creation goes through the checked function.

Scores are evidence at proposal creation time, not calibrated probabilities.
Stored proposals are not refreshed or removed on later address changes. Review
current source and candidate addresses before approving, especially old proposals.
Existing legacy import/link functions remain unchanged and are separate from this
suggestion-only function.

## Verification

`pnpm test` includes 32 supported cleaner addresses, 24 rejected inputs, upgrade
and trigger checks, name collisions across ZIPs, exact-before-fuzzy ranking,
idempotent calls, preserved decisions, unchanged property/source data, alias
provenance and authorization checks. All fixture addresses are synthetic.
Run `pnpm lint && pnpm test && pnpm build` before saving further changes.
