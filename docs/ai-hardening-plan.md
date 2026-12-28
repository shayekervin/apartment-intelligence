# AI Hardening Plan

Sequenced implementation plan for the Apartment Intell

## Ground rules for every task
Mirrors AGENTS.md, which wins on any conflict.

- One branch, one task, no drive-by refactors.
- Run the existing test suite before pushing; report
- No new dependencies without stating why in the PR bo
- Deterministic fallback mode must keep working ident.
- Don't invent property data; use the three seeded fi‹
- Don't touch RLS, auth, or the verification-status er
- If a task needs a product decision, stop and ask rai
- No auto-send anywhere; drafts stay editable.
## Sequencing
T0 → T1 → T2 serially. T3 and T4 independent, parallel

## Decisions (resolved)
- RESOLVED (T1): soft budget expands the cap by 10%, rounded up to the nearest $25, absolute ceiling +$200. Firm language never expands. Constant names `SOFT_BUDGET_PCT`, `SOFT_BUDGET_CAP`. Locator override unchanged.
- RESOLVED (T6): no numeric score on any renter-facing surface. `fit_index` stays in the API response only. `?debug=score` renders the component breakdown, visible to the owning locator only. Weights unchanged.
## T0 — Orientation, no code changes

Run alone, before any other task. One new file, no code changes, no dependencies.

    Read the repo. Do not modify anything yet. Produce docs/ai-pipeline-map.md containing:
    1. Every file in the path from renter intake → extraction → criteria → matching → rationale/explanation generation → report/draft rendering.
    2. Where the engine-mode switch lives and how deterministic fallback is selected.
    3. Every component that renders a price, a fee, a verification badge, or a score.
    4. The criteria and property schemas, field by field, with types and nullability.
    5. Which fields are hard filters vs. scoring inputs vs. display only.
    6. Where generated prose is produced and whether it passes through any validation.
    7. Existing test setup: runner, commands, coverage, and any fixtures.

    Cite file paths and line numbers. Flag anything ambiguous with an explicit "AMBIGUOUS:" line rather than guessing. A wrong guess here is worse than a gap.

Read the resulting map before proceeding.

## T1 — Schema: represent what the AI can actually infer

Depends on T0. Blocks all other tasks.

- Add to criteria: `budget_soft` (numeric, nullable), `move_in_month` (int 1-12), `move_in_year` (int), `move_in_flexible` (bool), `pets_required` (enum: none, dog, cat, other, unknown), `parking_required` (bool, nullable).
- `budget_max` stays the hard cap. Migration backfills `move_in_year` from `move_in` free text where parseable; sets `pets_required = unknown` on existing rows.
- Add per extracted field: `source_span` (text), `confidence` (0-1), `method` (literal | inferred | default).
- Add to property records: `verification_source` (enum: leasing_office, mls, website, manual), `verified_at` (timestamptz), nullable `fee_schedule` jsonb.
- Keep the existing verification status enum; don't rename it.

Accept: migrations run clean on a seeded DB; `move_in` free text still parses; no row loses data; a payload with all new fields validates through the schema layer.

Don't: change RLS, change scoring weights, remove the free-text `move_in` column.

### Soft budget rules

Soft budget rules, in the order they apply:

1. Firm language ("max", "under", "up to", "can't go over", "ceiling", or a bare number with no hedge) sets budget_max only. budget_soft stays null.
2. Soft language ("around", "about", "roughly", "ideally", "budget is", "somewhere near") sets budget_max to the stated figure and budget_soft to min(round_up_25(budget_max * 1.10), budget_max + 200). Extract with method: inferred, confidence: 0.6.
3. Matching filters on budget_soft when non-null, else budget_max.
4. Units priced above budget_max but at or below budget_soft render a chip "stretch, +$N over" and sort after all in-budget units.
5. Renter UI gets a "show stretch" toggle: default on when budget_soft is non-null, off otherwise.
6. Constants live in config as SOFT_BUDGET_PCT and SOFT_BUDGET_CAP. No literals in call sites.

Tests: soft phrase expands to exactly the computed cap; firm phrase does not expand; cap holds at both $900 and $3,000; stretch chip renders with correct delta; stretch sorts below in-budget; toggle default flips with budget_soft nullability.

## T2 — Eval harness with messy-input fixtures

Depends on T1. Parallel-safe.

- Add `fixtures/intake/` with 40 JSON cases: `{id, utterance, expected, notes}`. Include typos, currency words ("15 hundo", "1.5k"), ranges, contradictions, mid-thread budget changes, missing fields, non-English fragments.
- Add `npm run eval:intake` (or repo equivalent): runs each case through the live extractor, diffs against expected per field, prints a per-field pass table plus overall.
- Non-zero exit under a configurable threshold. Default 0.9 on hard fields (budget, beds, move window, pets).
- Write output to `eval-results/` with a timestamp; gitignore results.

Accept: harness runs in CI; a deliberately broken extractor drops the score; results readable per field.

Don't: default the harness to deterministic mode. It must exercise the model path.

## T3 — Completeness gate and question order

Depends on T1.

- Define `REQUIRED_FOR_MATCH = [beds, budget_max, move_in_month, move_in_year, pets_required != unknown]`.
- If any missing, intake asks before matching. Pet question precedes any result list. One question per turn, hard fields before soft.
- If the locator forces a match with gaps, render a visible banner: "Provisional — missing: pets, move-in date" and set `provisional: true` on the result set.
- Move parking out of the collapsed section; it is a hard filter when `parking_required = true`.

Accept: with pets absent, no list renders until answered or forced; forced matches carry the banner; a complete intake asks nothing.

Tests: one per required field, covering block and force paths.

Don't: gate the locator desk when a saved client is already loaded — locators override by default.

## T4 — Provenance convention and number rendering

Depends on T1.

- One shared `<GroundedValue>` component: renders a number with either `recorded [date]` or `estimated`, never both. `RECORDED BASE RENT (EST.)` becomes `Recorded base rent · Dec 28`.
- Collapse equal-bound ranges: `$1,380 – $1,380` renders `$1,380`.
- Every `(VERIFIED)` in generated prose gets its date appended from `verified_at`.
- Add a match denominator: "2 of 14 in your budget" from the actual pre-score count.
- Reconcile copy: right rail reads "Only current records with a verification date appear here."

Accept: grep finds no `(VERIFIED)` without a date, no `X – X` ranges, no bare price in generated prose.

Don't: change how `verified_at` is written; only how it is read.

## T5 — Rationale generator with citations

Depends on T4.

- Replace the single filter-echo sentence with a structured object: `{criterion_results: [{field, required, actual, pass}], differentiators: [], caveats: []}`, each item carrying `source_field`.
- Render: per-criterion pass/fail with actual record value, then 2-3 differentiators, then 1-2 caveats. Caveats come from real gaps (`fee_schedule` null, stale `verified_at`, availability unconfirmed).
- Populate "Strengths & Highlights" from recorded amenities and nearby facts only. If empty, render "No recorded amenities on file" — never an empty section.
- Differentiators must differ across properties in the same set; assert with the three seeded communities.

Accept: no two cards in a set share identical rationale text; empty Strengths renders the fallback string; every generated item has a non-null `source_field`.

Don't: add a model call if deterministic derivation works — template with injected fields is fine.

## T6 — Rank plus reason chips, score retired from UI

Depends on T5.

- Results render ordinal rank plus up to three reason chips from criterion results and record deltas ("lowest rent in your budget", "closest to Downtown", "gym on record").
- Renter UI shows rank and reason chips only; no number. Locator desk hides the score by default too, so the two views agree.
- `fit_index` stays in the API, unused in UI. Add `?debug=score` to show it with component breakdown.
- Tie-break chain, documented: price asc, then `verified_at` desc, then distance asc.
- Add a 200-record fixture and assert no two adjacent items share all reason chips.

Accept: chips stable across re-renders; debug param reveals components; tie-break order asserted.

Don't: change weights in this task.

## T7 — Draft hardening

Depends on T4.

- Include prices with recorded/estimated marker and date in the draft body, cited by field.
- Show character count and SMS segment count for SMS; warn above 2 segments.
- Lint before render: any number not present in a selected record is highlighted, with one-click "drop number."
- Channel-specific formatting: email gets greeting, body, signoff; SMS gets a short variant under 320 characters.

Accept: lint flags an injected fake fee; segment count accurate; email and SMS differ structurally.

Don't: auto-send.

## T8 — Lead summary and next action

Depends on T1.

- Summary built only from structured fields: criteria, consent state, renter reaction/pick, last activity, open verification gaps. No free generation.
- Suggested next action from a fixed rule table (unverified rate → "confirm rate"; renter picked → "book tour"; no response 48h → "follow up"), each creating a task on one click.
- A new lead with no task creates one automatically from the rule table.

Accept: summary contains no sentence absent from structured data; new lead lands with a task; every rule path tested.

Don't: add model-written summaries yet.

## T9 — Fair Housing lint for generated prose

Depends on T5.

- `fixtures/fair-housing-banned.json` with contestable phrases: quiet, family-friendly, young professionals, safe, up-and-coming, diverse.
- Lint runs over every generated prose surface in dev and CI; warns, doesn't block.
- Any banned phrase must be attributable to a record field or rewritten to a factual form.

Accept: fixture containing "quiet neighborhood" triggers a warning; clean prose passes silently.

## T10 — Small fixes bundle

- Placeholder vs. value styling in the neighborhood field: placeholders dashed and italic, values solid.
- Move-in month requires year; default year from date logic.
- Renter session resumable link: token in URL, 7-day expiry, no PII in the token.
- Contact capture required at tour request, optional elsewhere.
- Accessibility: `aria-live` on generated questions, text labels not color-only on status badges.
