# AI Workflows & Grounding Architecture

**Module:** `src/lib/services/ai-locator.ts` & `src/lib/services/matching.ts`

---

## 1. Core Principles

1. **Database Grounding Only:** The LLM never generates apartment names, addresses, prices, specials, fees, or unit availability from parametric memory. It receives only structured JSON representations of actual PostgreSQL property records.
2. **Deterministic First, AI Second:** Property filtering, hard-requirement checks, and heuristic fit scoring are computed deterministically in `matching.ts`. AI is used to parse natural-language renter transcripts into Zod-validated schemas and to synthesize clear, human-friendly explanations of why a property fits or misses specific criteria.
3. **Strict Schema Validation:** Every AI function validates outputs against a Zod schema before returning data to the application.
4. **Honest Fallback Mode:** When `OPENAI_API_KEY` is not set in `.env.local`, the service never fakes a remote LLM response. It runs a deterministic NLP extraction & template explanation engine and tags metadata with `provider: "deterministic-fallback"` so agents and developers always know whether live OpenAI inference is active.
5. **Fair Housing Guardrails:** Neither prompts nor deterministic rules accept, extract, score, or rank based on protected classes (race, color, religion, national origin, sex, familial status, disability, or proxies such as "safe/good demographics").

## 2. The Eight Required Server-Side AI Functions

1. **`extractRenterPreferences(conversationText)`**
   - Parses conversational renter text into validated `ExtractedPreferences` (cities, DFW neighborhoods, commute destination, max commute minutes, min/max budget, bedrooms, bathrooms, amenities, parking, pets, move-in date, lifestyle notes).
2. **`generateFollowUpQuestions(preferences, conversationHistory)`**
   - Identifies at most 2-3 high-impact missing fields (e.g., max budget, bedroom count, move-in timeframe, pet details) so the renter is never overwhelmed by a long questionnaire.
3. **`searchProperties(criteria, dbContext)`**
   - Queries active shared PostgreSQL `properties` + `floor_plans` + `property_pricing` + `property_sources`, computing live verification status (`VERIFIED`, `NEEDS_CONFIRMATION`, `OUTDATED`).
4. **`matchApartments(criteria, candidateProperties)`**
   - Evaluates deterministic fit across 8 dimensions (weights unchanged): Budget fit (0..25), Geographic/commute fit (0..20), Bedroom requirements (0..20), Bathroom requirements (0..10), Amenity fit (0..10), Parking fit (0..5), Pet requirements (0..5), and Move-in/availability compatibility (0..5). Flags any hard-requirement violation explicitly in `mismatch_reasons` so AI can never silently override a hard constraint.
   - Filters out hard-failed matches (`hard_requirement_passed === false`) **before** taking the top-8 results.
   - Ranks passing matches (in-budget before stretch, then `match_score` desc) using the documented tie-break chain:
     1. **Price ascending** (lowest matching floor plan `pricing_min`, falling back to `property.min_rent`; nulls last).
     2. **Latest `VERIFIED` source's `last_checked_at` descending** (via `getAuthoritativeVerificationDate`; never reads `properties.last_verified_at`; nulls last).
     3. **Distance ascending** (Haversine miles to the resolved DFW hub; nulls last).
     4. Final deterministic stability tie-breaker: `property_id` ascending.
   - Assigns ordinal `rank` (`1..N`) and up to 3 grounded `reason_chips` derived deterministically from set-level deltas, passing criterion results, and recorded property fields (with adjacent-item collision breaking so consecutive cards do not share all reason chips).
   - **UI score retirement:** Both the renter concierge UI and the default locator desk render ordinal rank and reason chips only — no numeric score. `match_score` and `score_breakdown` remain in authenticated locator API responses and persistence only; passing `?debug=score` on owning-locator dashboard routes (`/dashboard/search`, `/dashboard/clients/[id]`, and the dashboard assistant) reveals the component breakdown strictly to the owning locator. Public renter projections never include `match_score` or `score_breakdown`.
5. **`explainPropertyMatch(criteria, scoredMatch)`**
   - Produces grounded natural-language trade-off explanations referencing only the property's verified database fields and explicitly calling out any `mismatch_reasons` or `NEEDS_CONFIRMATION` / `OUTDATED` pricing caveats.
6. **`generateComparisonReport(clientCriteria, propertiesWithMatches)`**
   - Synthesizes concise property-by-property pros, cons, and verification reminders for an agent's shareable comparison report without inventing fees.
7. **`summarizeClientConversation(transcriptOrInteractions)`**
   - Condenses multi-turn renter concierge messages or CRM interaction logs into an actionable locator brief without free model generation.
   - **Lead Summary & Next Action (`src/lib/services/lead-summary.ts`):** Builds inbound lead summaries strictly from structured fields — criteria (`clients` + `renter_preferences`, including T1 fields), consent state (`leads.consent_status`), renter picks (`leads.shortlist_names`) and reactions (`comparison_properties.renter_reaction`), last activity (`interactions.interaction_date`, `renter_reacted_at`, `tours.created_at`, or `leads.created_at`), and open verification gaps (`matches.verification_status`, latest `VERIFIED` source's `property_sources.last_checked_at`, and `properties.fee_schedule`). Zero model calls are used.
   - **Fixed Next-Action Rule Table** (evaluated in priority order, each creating a task on one click in `/dashboard/leads`):
     1. `unverified_rate` → `"confirm rate"` (unverified or stale >14d latest `VERIFIED` source check)
     2. `renter_picked` → `"book tour"` (shortlist pick, `LOVE`/`LIKE` reaction, or `REQUESTED` tour without a `CONFIRMED` tour)
     3. `no_response_48h` → `"follow up"` (open lead with >= 48h since last activity)
     4. `initial_follow_up` → `"follow up"` (`NEW` lead with no higher-priority trigger)
   - **Automatic task on new leads:** `createClientRecord` and `capture_public_concierge_lead` automatically create a rule-table task when a lead is created. `listLeads` is read-only and never creates tasks.
8. **`draftClientFollowUp(clientProfile, topMatches, channel)`**
   - Receives the widened follow-up input from `POST /api/ai/follow-up`: client budget/move-in context (`FollowUpClientContext`) plus hydrated matched property records (`FollowUpMatchRecord[]`) carrying floor-plan/pricing records, structured `fee_schedule` entries (or recorded fee notes when `fee_schedule` is null), and the latest `VERIFIED` source's `last_checked_at` (never `properties.last_verified_at` and never private `locator_notes`).
   - Drafts channel-specific, field-cited outreach with `recorded [date]` or `estimated` markers:
     - **Email:** 3 distinct sections (greeting, body with cited prices/fees and confirmation caveat, signoff).
     - **SMS:** Single compact GSM-7 paragraph strictly under 320 characters (`FOLLOW_UP_DRAFT_MAX_LENGTH.sms = 319`).
   - **SMS segment counting:** Telecom-accurate GSM 03.38 (GSM-7 basic = 1 septet, extended `^{}\[~]|€\f` = 2 septets; 160 single / 153 multipart) vs. UCS-2 / UTF-16 (70 single / 67 multipart), warning above 2 segments.
   - **Pre-render number lint:** Flags any currency or numeric token not backed by a selected client/property record (exempting complete formatted verification dates and metadata field citations only, never day-of-month numbers), highlights flagged numbers in `<mark>`, and offers one-click **Drop number**.
   - **Never auto-sends:** Drafts remain editable and unsent; locators copy or log them manually.

## 3. Fair Housing Prose Lint (Warn-Only)

- **Canonical phrase fixture:** `fixtures/fair-housing-banned.json` defines the 6 contestable phrases: `quiet`, `family-friendly`, `young professionals`, `safe`, `up-and-coming`, and `diverse`, plus fixture sanity cases (`quiet-neighborhood` and `clean-factual-prose`).
- **Linter & attribution (`src/lib/fair-housing-lint.ts`):** Matches phrases case-insensitively with word boundaries (including hyphen/whitespace variants). A match is marked **attributed** (non-warning) only when backed verbatim in matching context by a recorded public property, criteria, or follow-up field (never private `locator_notes`). Unattributed matches trigger warnings and can be rewritten via `rewriteFairHousingProse` without inventing facts.
- **Covered generated prose surfaces (`FAIR_HOUSING_PROSE_SURFACES`):** `follow_up_questions`, `match_rationale`, `match_mismatch_reasons`, `strengths_highlights`, `property_caveats`, `match_explanation`, `reason_chips`, `comparison_report`, `conversation_summary`, `lead_intake_summary`, `follow_up_draft`, `concierge_reply`, and `renter_confirmation_email`.
- **Warn-only in dev and CI:** `warnFairHousingProse` emits structured `console.warn` warnings in dev/test and CI (`NODE_ENV !== "production"` or `CI` set) without throwing, blocking, or mutating outputs. CI executes the audit automatically via `pnpm test` (which runs `tsx scripts/lint-fair-housing.ts` at the end, also runnable standalone via `pnpm lint:fair-housing`), auditing the seeded demo communities across every surface and always exiting `0`.

## 4. Intake Extraction Eval Harness (`pnpm eval:intake`)

- **Fixture suite (`fixtures/intake/`):** 40 JSON test cases (`{id, utterance, expected, notes}`, plus optional `existing_criteria`, `history`, and `reference_date` where multi-turn or relative-date context is needed) covering typos, currency words (including `"15 hundo"` and `"1.5k"`), ranges, contradictions, mid-thread budget changes, missing fields, non-English fragments, firm vs. soft budget language, and pet phrasing (including `"no pets"` and `"allergic to cats"`).
- **Execution (`scripts/eval-intake.ts`, `src/lib/eval/intake-eval.ts`):** Runs every fixture through the live `extractRenterPreferences` extractor, diffs actual vs. expected per field, prints a per-field pass table, hard-field group summary, hard-field score, and overall score, and writes timestamped JSON reports to `eval-results/` (gitignored).
- **Threshold:** Exits non-zero below `0.9` (90%) on hard fields (`budget`: `budget_min`, `budget_max`, `budget_soft`; `beds`: `bedroom_count`; `move_window`: `move_in_month`, `move_in_year`, `move_in_flexible`; `pets`: `pets_required`). Configurable via `--threshold <0..1>` or `EVAL_INTAKE_THRESHOLD`.
- **Live model path only:** Never silently scores `deterministic-fallback` output. When `OPENAI_API_KEY` is unset, the CLI prints a clear skipped message and exits non-zero (`1`) without running the extractor or writing results; if any case falls back during a run (`provider !== "openai"`), all expected fields on that case fail and the run exits non-zero. `pnpm test` does not call `eval:intake` so unit/CI runs stay offline and deterministic.
