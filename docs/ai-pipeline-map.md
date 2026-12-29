# AI pipeline map (T0)

Orientation snapshot of `main` at `c5143b1a0feaef82dd3beef3807c1080f9f781fc`. All `path:line` references below refer to that commit, not to proposed T1–T10 implementations. This document changes no application behavior, schema, dependencies, or data.

Read before editing: `AGENTS.md:1`, and every entry under its Required Reading section (`AGENTS.md:23`): `docs/ARCHITECTURE.md:1`, `docs/DATABASE_SCHEMA.md:1`, `docs/UI_UX_DESIGN_STANDARD.md:1`, `docs/SECURITY.md:1`, and `docs/AI_WORKFLOWS.md:1`. Also read the task and subsequent plan in `docs/ai-hardening-plan.md:22`. Source code and ordered SQL migrations below describe current behavior when those documents disagree.

## 1. Renter intake → extraction → criteria → matching → rationale → report/draft rendering

### Public renter path

| Step / boundary | Files and exact entry points | Current behavior |
| --- | --- | --- |
| Server page → client experience | `src/app/search/[agentSlug]/page.tsx:8`; `src/lib/auth/service.ts:494`; `src/components/concierge/renter-concierge-experience.tsx:305` | Resolve public agent by slug, then mount the renter experience. |
| Browser criteria, chat, and guided form | `src/components/concierge/renter-concierge-experience.tsx:43`, `src/components/concierge/renter-concierge-experience.tsx:60`, `src/components/concierge/renter-concierge-experience.tsx:67`, `src/components/concierge/renter-concierge-experience.tsx:352`, `src/components/concierge/renter-concierge-experience.tsx:382` | Empty criteria, browser state and form inputs live in the browser. Guided submission sends criteria; chat sends message, history and current criteria to `/api/concierge/{slug}/chat`. These are two intake paths, not two AI engines. |
| Public route → validation / orchestration | `src/app/api/concierge/[agentSlug]/chat/route.ts:11`, `src/app/api/concierge/[agentSlug]/chat/route.ts:30`, `src/app/api/concierge/[agentSlug]/chat/route.ts:55`, `src/app/api/concierge/[agentSlug]/chat/route.ts:63`; `src/lib/validations/schemas.ts:116`, `src/lib/validations/schemas.ts:342` | Rate-limit and validate. Guided mode parses criteria directly and requires a budget or city; it bypasses text extraction. Chat mode calls `runPublicConciergeTurn`. |
| Server extraction → merged criteria | `src/lib/services/concierge.ts:20`, `src/lib/services/concierge.ts:37`, `src/lib/services/concierge.ts:45`; `src/lib/services/ai-locator.ts:118`, `src/lib/services/ai-locator.ts:266`, `src/lib/services/ai-locator.ts:461` | Deduplicate the latest history message, extract with existing criteria/history, normalize, merge and validate. Arrays are unioned; null/empty model values generally retain existing scalar values. |
| Questions and candidates | `src/lib/services/concierge.ts:51`; `src/lib/services/ai-locator.ts:529`, `src/lib/services/ai-locator.ts:642`; `src/lib/services/renter-choices.ts:9` | Generate follow-up questions and search even with incomplete criteria. There is no T3 required-field gate here. SQL inventory eligibility precedes the shared deterministic scorer. |
| Ranking and public projection | `src/lib/services/matching.ts:66`, `src/lib/services/matching.ts:419`; `src/lib/services/renter-choices.ts:16`, `src/lib/services/renter-choices.ts:23`; `src/app/api/concierge/[agentSlug]/chat/route.ts:52`, `src/app/api/concierge/[agentSlug]/chat/route.ts:71` | Renter wrapper adds exact city filtering, retains only hard-passing matches with plans, takes five, and projects public choices. The browser receives no match score, explanation, source records or locator notes in this choice object. |
| Prose and results return | `src/lib/services/concierge.ts:54`; `src/lib/services/ai-locator.ts:1048`, `src/lib/services/ai-locator.ts:1214`; `src/components/concierge/renter-concierge-experience.tsx:398`, `src/components/concierge/renter-concierge-experience.tsx:547`, `src/components/concierge/renter-concierge-experience.tsx:646` | Server generates a conversational reply separately from choice data. Browser renders reply, result cards and local comparison. Renter matching does not call the locator's model explanation enrichment. |
| Contact / consent / shortlist submission | `src/components/concierge/renter-concierge-experience.tsx:410`; `src/app/api/concierge/[agentSlug]/lead/route.ts:8`; `src/lib/validations/schemas.ts:356`; `src/lib/services/concierge.ts:82`, `src/lib/services/concierge.ts:134`, `src/lib/services/concierge.ts:145` | Validate consent and contact, rematch before accepting shortlist/tour selection, then build a lead summary. This is a second inventory check at submission time. |
| Persistence in either database mode | `src/lib/services/concierge.ts:154`, `src/lib/services/concierge.ts:190`; `supabase/migrations/20261214053340_renter_shortlist.sql:7` | Call `capture_public_concierge_lead` through Supabase RPC or local SQL. RPC owns the multi-record capture; it is not an in-browser write. |
| Optional confirmation email | `src/app/api/concierge/[agentSlug]/lead/route.ts:50`; `src/lib/services/email.ts:31`, `src/lib/services/email.ts:67`, `src/lib/services/email.ts:259`, `src/lib/services/email.ts:283` | After persistence, the route can automatically send a templated email through Resend if configured. It is separate from editable locator follow-up drafts. |

AMBIGUOUS: `AGENTS.md:67` says never auto-send renter-facing messages, but the existing lead route calls the email sender without a draft approval step (`src/app/api/concierge/[agentSlug]/lead/route.ts:50`). Whether that confirmation email is intended as an exception needs a product decision; T0 does not change it.

### Locator search, saved criteria, leads, drafts, and comparison paths

| Step / boundary | Files and exact entry points | Current behavior |
| --- | --- | --- |
| Search page → search client | `src/app/dashboard/search/page.tsx:7`, `src/app/dashboard/search/page.tsx:22`; `src/components/dashboard/ai-search-workspace.tsx:46`, `src/components/dashboard/ai-search-workspace.tsx:162`, `src/components/dashboard/ai-search-workspace.tsx:188` | Server loads saved clients/searches; browser supports extract-only and execute-search requests. |
| Persistent dashboard assistant | `src/app/dashboard/layout.tsx:10`; `src/components/dashboard/sidebar-nav.tsx:375`; `src/components/dashboard/locator-ai-assistant.tsx:38`, `src/components/dashboard/locator-ai-assistant.tsx:106` | A separate client component calls the same AI search API. It is not the renter concierge component. |
| Authenticated AI search route | `src/app/api/ai/search/route.ts:12`, `src/app/api/ai/search/route.ts:22`, `src/app/api/ai/search/route.ts:37`, `src/app/api/ai/search/route.ts:50`, `src/app/api/ai/search/route.ts:61` | Validate request and session; extract-only calls extractor/questions; execute calls search orchestration and can synchronize renter preferences. |
| Execution and persistence | `src/lib/services/ai-locator.ts:1300`, `src/lib/services/ai-locator.ts:1316`, `src/lib/services/ai-locator.ts:1328`, `src/lib/services/ai-locator.ts:1337`, `src/lib/services/ai-locator.ts:1380`, `src/lib/services/ai-locator.ts:1399`, `src/lib/services/ai-locator.ts:1432` | Extract raw text or parse overrides, merge overrides, generate questions, fetch inventory, rank/enrich, create search and match rows. Supabase and local SQL writes are separate branches. |
| Shared criteria read/write | `src/lib/services/crm.ts:279`, `src/lib/services/crm.ts:781`; `src/app/api/clients/[id]/preferences/route.ts:6`, `src/app/api/clients/[id]/preferences/route.ts:18`, `src/app/api/clients/[id]/preferences/route.ts:29` | Saved preference rows and search JSON are distinct stores. The preferences route validates the same criteria schema before upsert. |
| Client detail and saved results | `src/app/dashboard/clients/[id]/page.tsx:8`, `src/app/dashboard/clients/[id]/page.tsx:23`; `src/components/dashboard/client-detail-view.tsx:80`, `src/components/dashboard/client-detail-view.tsx:218`, `src/components/dashboard/client-detail-view.tsx:758`; `src/lib/services/crm.ts:279` | Client page hydrates saved CRM/search data. Editing preferences does not itself regenerate all saved match prose. |
| Lead inbox summary | `src/app/dashboard/leads/page.tsx:6`; `src/app/api/leads/route.ts:11`; `src/lib/services/crm.ts:1015`, `src/lib/services/crm.ts:1024`; `src/lib/services/lead-intake.ts:38`; `src/components/dashboard/leads-manager.tsx:114`, `src/components/dashboard/leads-manager.tsx:214`; `src/components/concierge/renter-concierge-experience.tsx:336` | Structured summary helper is shared by lead cards and renter criteria review. It differs from the conversation-summary function in `ai-locator.ts`. |
| Follow-up request → server draft | `src/components/dashboard/locator-ai-assistant.tsx:141`; `src/components/dashboard/client-detail-view.tsx:294`; `src/app/api/ai/follow-up/route.ts:7`, `src/app/api/ai/follow-up/route.ts:13`, `src/app/api/ai/follow-up/route.ts:28`, `src/app/api/ai/follow-up/route.ts:36`, `src/app/api/ai/follow-up/route.ts:43`; `src/lib/services/ai-locator.ts:985` | Resolve client bundle and latest match names/cities/statuses, then draft for the requested channel. This input does not include full property price/fee records. |
| Editable draft rendering / storage | `src/components/dashboard/locator-ai-assistant.tsx:150`, `src/components/dashboard/locator-ai-assistant.tsx:166`, `src/components/dashboard/locator-ai-assistant.tsx:589`, `src/components/dashboard/locator-ai-assistant.tsx:604`; `src/components/dashboard/client-detail-view.tsx:265`, `src/components/dashboard/client-detail-view.tsx:304`, `src/components/dashboard/client-detail-view.tsx:888`; `src/app/api/interactions/route.ts:6`, `src/app/api/interactions/route.ts:14`, `src/app/api/interactions/route.ts:22`; `src/lib/services/crm.ts:956` | Draft appears in editable text controls; assistant supports copy and storing a NOTE interaction. This draft path does not send an email. |
| Comparison selection → creation | `src/app/dashboard/comparisons/page.tsx:8`, `src/app/dashboard/comparisons/page.tsx:16`, `src/app/dashboard/comparisons/page.tsx:27`; `src/components/dashboard/comparisons-builder.tsx:42`, `src/components/dashboard/comparisons-builder.tsx:65`, `src/components/dashboard/comparisons-builder.tsx:66`, `src/components/dashboard/comparisons-builder.tsx:91`; `src/app/api/comparisons/route.ts:18`, `src/app/api/comparisons/route.ts:25`, `src/app/api/comparisons/route.ts:37` | Locator selects catalog property IDs and optional editable summary/notes. Comparison request uses its own schema. |
| Comparison hydration → prose → saved report | `src/lib/validations/schemas.ts:326`; `src/lib/services/comparisons.ts:25`, `src/lib/services/comparisons.ts:47`, `src/lib/services/comparisons.ts:66`, `src/lib/services/comparisons.ts:77`, `src/lib/services/comparisons.ts:94`, `src/lib/services/comparisons.ts:135`; `src/lib/services/ai-locator.ts:809` | Hydrate selected property IDs directly, synthesize comparison, save summary/items and interaction. This path does not go through `searchProperties` or rerun the renter match gate. |
| Shared report → server renderer | `src/lib/services/comparisons.ts:348`, `src/lib/services/comparisons.ts:359`, `src/lib/services/comparisons.ts:391`, `src/lib/services/comparisons.ts:421`; `supabase/migrations/20261226223000_security_medium_fixes.sql:28`; `src/app/comparisons/[shareToken]/page.tsx:29`, `src/app/comparisons/[shareToken]/page.tsx:93`, `src/app/comparisons/[shareToken]/page.tsx:234`, `src/app/comparisons/[shareToken]/page.tsx:269` | Public RPC resolves saved report; service rehydrates current properties, while saved summary/pros/cons/monthly/fee prose remains persisted. Page renders both. |

Shared support is also split across files: `src/lib/auth/service.ts:329` (locator session) / `src/lib/auth/service.ts:494` (public agent); `src/lib/supabase/server.ts:5`, `src/lib/supabase/server.ts:19` (cloud-mode choice and request client); `src/lib/db/index.ts:29`, `src/lib/db/index.ts:67`, `src/lib/db/index.ts:104`, `src/lib/db/index.ts:127`, `src/lib/db/index.ts:145` (ordered migrations, PGlite, tenant/anonymous/system execution); `src/lib/services/properties.ts:41`, `src/lib/services/properties.ts:89`, `src/lib/services/properties.ts:189`, `src/lib/services/properties.ts:249` (verification, aggregates, cloud/local hydration); `src/lib/validations/schemas.ts:116` (runtime contracts); `src/types/domain.ts:181`, `src/types/domain.ts:241`, `src/types/domain.ts:286` (TypeScript contracts); and `src/lib/utils.ts:17` (currency rendering). The public chat route also uses `src/lib/security/rate-limit.ts:1` via its imports at `src/app/api/concierge/[agentSlug]/chat/route.ts:2`.

Inventory is a distinct database boundary, not an AI response: `supabase/migrations/20261214050759_matching_inventory.sql:2` defines checks, and `supabase/migrations/20261214050759_matching_inventory.sql:29` defines `matchable_plans`; the later `supabase/migrations/20261228020000_provider_publication_rights.sql:317` replaces `current_checks` with same-plan/current-snapshot, authorization, freshness, and renter-display/AI-use permission conditions. `searchProperties` consumes those IDs (`src/lib/services/ai-locator.ts:651`, `src/lib/services/ai-locator.ts:659`), then hydrates and filters. Provider collection/review is upstream of this renter-intake map; the runtime gate, rather than a provider's raw response, controls matching eligibility.

AMBIGUOUS: A shared comparison combines saved generated text with freshly hydrated property values (`src/lib/services/comparisons.ts:391`; `src/app/comparisons/[shareToken]/page.tsx:234`). No regeneration or cross-version consistency check is present in that read path. The intended policy when records change after sharing is not specified here.

## 2. Engine-mode switch and deterministic fallback

The switch is server-side `getOpenAiClient` at `src/lib/services/ai-locator.ts:226`: trim `OPENAI_API_KEY`, return null if absent, otherwise create the client. Model selection is `OPENAI_MODEL || "gpt-4o-mini"` at `src/lib/services/ai-locator.ts:232`. There is no request-level deterministic/live-model toggle in the search request schema (`src/app/api/ai/search/route.ts:12`). Guided/chat is an intake choice, and cloud/PGlite is a separate persistence choice (`src/lib/supabase/server.ts:5`).

| Operation | Fallback selection and source |
| --- | --- |
| Extraction | Compute regex/history baseline first (`src/lib/services/ai-locator.ts:266`, `src/lib/services/ai-locator.ts:469`); no client at `src/lib/services/ai-locator.ts:476`, empty/invalid JSON or normalization failure at `src/lib/services/ai-locator.ts:512`, and exceptions at `src/lib/services/ai-locator.ts:521` return baseline. |
| Follow-up questions | Build schema-checked questions from missing fields and previously asked topics (`src/lib/services/ai-locator.ts:529`, `src/lib/services/ai-locator.ts:575`, `src/lib/services/ai-locator.ts:587`); skip model with no key or no remaining questions (`src/lib/services/ai-locator.ts:593`); invalid response/error falls back (`src/lib/services/ai-locator.ts:622`, `src/lib/services/ai-locator.ts:634`). |
| Match scores and explanations | Scores/order always come from `src/lib/services/matching.ts:66`. Locator `matchApartments` returns deterministic results without a client (`src/lib/services/ai-locator.ts:780`); with one, only the first four explanations can be enriched (`src/lib/services/ai-locator.ts:784`). Explanation validation/failure falls back to original text (`src/lib/services/ai-locator.ts:745`, `src/lib/services/ai-locator.ts:757`). Renter `renterMatches` never calls this enrichment (`src/lib/services/renter-choices.ts:16`). |
| Comparison | Build and parse deterministic synthesis first (`src/lib/services/ai-locator.ts:823`, `src/lib/services/ai-locator.ts:878`); no key at `src/lib/services/ai-locator.ts:884`, invalid/empty JSON or exception at `src/lib/services/ai-locator.ts:905`, `src/lib/services/ai-locator.ts:910`, `src/lib/services/ai-locator.ts:918` returns it. |
| Follow-up draft | Template at `src/lib/services/ai-locator.ts:1006`; no client at `src/lib/services/ai-locator.ts:1011`, empty text at `src/lib/services/ai-locator.ts:1036`, or exception at `src/lib/services/ai-locator.ts:1044` returns template. |
| Concierge reply | No matches always returns a fixed fallback before checking the key (`src/lib/services/ai-locator.ts:1223`). Otherwise template at `src/lib/services/ai-locator.ts:1048`, no key at `src/lib/services/ai-locator.ts:1233`, empty text/error at `src/lib/services/ai-locator.ts:1285`, `src/lib/services/ai-locator.ts:1291` selects fallback. |
| Lead summaries | Structured `summarizeLeadIntake` has no model call (`src/lib/services/lead-intake.ts:38`). `summarizeClientConversation` templates known criteria or invokes extraction if absent (`src/lib/services/ai-locator.ts:926`, `src/lib/services/ai-locator.ts:939`); it does not ask a model to write a summary. |

Provider reporting is coarse: concierge returns `openai` if extraction, reply **or questions** used it (`src/lib/services/concierge.ts:68`); executed locator search combines extraction and match providers (`src/lib/services/ai-locator.ts:1425`, `src/lib/services/ai-locator.ts:1485`), without the question provider. Extract-only returns the extraction provider (`src/app/api/ai/search/route.ts:46`). Match enrichment itself aggregates per-match providers (`src/lib/services/ai-locator.ts:798`). A single badge does not prove every stage used the same engine. Locator search and assistant badges are rendered at `src/components/dashboard/ai-search-workspace.tsx:243` and `src/components/dashboard/locator-ai-assistant.tsx:372`, with a separate draft badge at `src/components/dashboard/locator-ai-assistant.tsx:580`.

AMBIGUOUS: Which engine runs on a deployed preview depends on its credentials and model access. Source inspection and local tests do not establish deployment configuration or live-model accuracy; no live model evaluation was performed for T0.

## 3. Components rendering a price, fee, verification badge, or score

This inventory includes result prose containers, editable amounts, and auxiliary money surfaces so later changes do not assume all price rendering uses `formatCurrency`. Currency formatting itself has no recorded/estimated/date contract (`src/lib/utils.ts:17`).

| Component / page | Render sites and content |
| --- | --- |
| `RenterConciergeExperience`, nested `Preferences` and `Compare` | `src/components/concierge/renter-concierge-experience.tsx:107` budget input; `src/components/concierge/renter-concierge-experience.tsx:263` comparison base rent; `src/components/concierge/renter-concierge-experience.tsx:336` structured criteria summary; `src/components/concierge/renter-concierge-experience.tsx:547` assistant prose; `src/components/concierge/renter-concierge-experience.tsx:647` result rent. Choices omit numeric score (`src/lib/services/renter-choices.ts:23`). |
| `AiSearchWorkspace` | `src/components/dashboard/ai-search-workspace.tsx:546` verification badge; `src/components/dashboard/ai-search-workspace.tsx:588` score `/100`; `src/components/dashboard/ai-search-workspace.tsx:605` explanation; `src/components/dashboard/ai-search-workspace.tsx:622` floor-plan rent/range. |
| `LocatorAiAssistant` | `src/components/dashboard/locator-ai-assistant.tsx:394` budget; `src/components/dashboard/locator-ai-assistant.tsx:483` starting rent; `src/components/dashboard/locator-ai-assistant.tsx:489` fit `/100`; `src/components/dashboard/locator-ai-assistant.tsx:494` badge; `src/components/dashboard/locator-ai-assistant.tsx:502` explanation; `src/components/dashboard/locator-ai-assistant.tsx:589` editable generated draft. |
| `ClientDetailView` | `src/components/dashboard/client-detail-view.tsx:534`, `src/components/dashboard/client-detail-view.tsx:620` budget inputs; `src/components/dashboard/client-detail-view.tsx:758` badge; `src/components/dashboard/client-detail-view.tsx:765` explanation; `src/components/dashboard/client-detail-view.tsx:777` Fit Index `/100`; `src/components/dashboard/client-detail-view.tsx:888` editable interaction/draft. |
| `ComparisonsBuilder` | `src/components/dashboard/comparisons-builder.tsx:176` editable summary; `src/components/dashboard/comparisons-builder.tsx:219` rent; `src/components/dashboard/comparisons-builder.tsx:223` badge. |
| Public comparison page | `src/app/comparisons/[shareToken]/page.tsx:93` saved summary; `src/app/comparisons/[shareToken]/page.tsx:127` badge; `src/app/comparisons/[shareToken]/page.tsx:165` aggregate rent range; `src/app/comparisons/[shareToken]/page.tsx:211` plan rent; `src/app/comparisons/[shareToken]/page.tsx:234` estimated monthly note; `src/app/comparisons/[shareToken]/page.tsx:237` fee note; `src/app/comparisons/[shareToken]/page.tsx:256` pet-policy/fee text; `src/app/comparisons/[shareToken]/page.tsx:269`, `src/app/comparisons/[shareToken]/page.tsx:281` pros/cons. |
| `PropertiesCatalog` | `src/components/dashboard/properties-catalog.tsx:446` badge; `src/components/dashboard/properties-catalog.tsx:458` rent range; property forms may also contain fee-bearing policy text. |
| `PropertyDetailStudio` | `src/components/dashboard/property-detail-studio.tsx:302`, `src/components/dashboard/property-detail-studio.tsx:1003` property/source badges; `src/components/dashboard/property-detail-studio.tsx:405`, `src/components/dashboard/property-detail-studio.tsx:445` plan rents; `src/components/dashboard/property-detail-studio.tsx:725` fee notes input. This private editor also exposes locator-only commercial terms. |
| `VerificationBadge` | `src/components/ui/primitives.tsx:121` shared status renderer; `src/components/ui/primitives.tsx:140`, `src/components/ui/primitives.tsx:143` VERIFIED plus optional relative age. It does not require an absolute verification date. |
| `LeadCard` inside `LeadsManager` | `src/components/dashboard/leads-manager.tsx:114`, `src/components/dashboard/leads-manager.tsx:214` renders summary values including budgets from `src/lib/services/lead-intake.ts:40`. |
| `ClientsManager` | `src/components/dashboard/clients-manager.tsx:353`, `src/components/dashboard/clients-manager.tsx:445` client budget summaries. |
| Dashboard page / its stat cards | `src/app/dashboard/page.tsx:276` client budget; `src/app/dashboard/page.tsx:304` pending/invoiced/paid money. |
| `CommissionsManager` | `src/components/dashboard/commissions-manager.tsx:278` invoice text; `src/components/dashboard/commissions-manager.tsx:320`, `src/components/dashboard/commissions-manager.tsx:325`, `src/components/dashboard/commissions-manager.tsx:331` totals; `src/components/dashboard/commissions-manager.tsx:564` calculated gross/net; `src/components/dashboard/commissions-manager.tsx:706`, `src/components/dashboard/commissions-manager.tsx:712`, `src/components/dashboard/commissions-manager.tsx:716` rent and commission rows. Private workflow, not renter match scoring. |
| Coverage `Inventory` | `src/app/dashboard/coverage/inventory.tsx:30`, `src/app/dashboard/coverage/inventory.tsx:242` confirmed monthly base-rent input. |
| Coverage `RentCastReview` | `src/app/dashboard/coverage/rentcast-review.tsx:46` money formatter; `src/app/dashboard/coverage/rentcast-review.tsx:61` component; `src/app/dashboard/coverage/rentcast-review.tsx:305` unit price. Review evidence is distinct from renter-visible approved inventory. |
| Coverage workspace | `src/app/dashboard/coverage/workspace.tsx:419` verification date text for evidence. |
| Communities page | `src/app/communities/page.tsx:17`, `src/app/communities/page.tsx:74` renders Directory Listed / Verified Leasing Partner classification, not the property `VerificationStatus` badge. |
| `NetEffectiveRentCalculator` | `src/components/public/net-effective-rent-calculator.tsx:15`, `src/components/public/net-effective-rent-calculator.tsx:119`, `src/components/public/net-effective-rent-calculator.tsx:128`, `src/components/public/net-effective-rent-calculator.tsx:136`, `src/components/public/net-effective-rent-calculator.tsx:143` user-input-derived effective rent, concession, savings and base rent. These are calculator estimates, not matched record values. |
| Static marketing / guides | `src/app/page.tsx:132`, `src/app/page.tsx:141` sample renter budgets; `src/app/guides/total-rent-budget/page.tsx:15`, `src/app/guides/total-rent-budget/page.tsx:61` fee categories and example costs; `src/app/guides/leasing-specials/page.tsx:26` example concession; `src/app/guides/move-in-checklist/page.tsx:37` example insurance amount. These are static examples, not generated match claims. |
| Confirmation email builder (non-React output) | `src/lib/services/email.ts:49`, `src/lib/services/email.ts:67`, `src/lib/services/email.ts:91`, `src/lib/services/email.ts:135` text/HTML criteria including max budget. |

The current numeric match field is `match_score`, even where the label reads “Fit Index” (`src/types/domain.ts:292`; `src/components/dashboard/client-detail-view.tsx:777`). The future `fit_index` / debug-only score rule in `docs/ai-hardening-plan.md:21` is not the current type or rendering contract.

## 4. Criteria and property schemas, field by field

### Criteria runtime contract

`ExtractedSearchCriteria` is declared at `src/types/domain.ts:181`; its runtime parser is `src/lib/validations/schemas.ts:116`. All fields exist after parsing: omitted arrays default to `[]`, omitted scalars to `null`. Array fields cannot be null. Bounds below are Zod constraints, not claims that SQL has the same upper bounds.

| Field | Type / nullable | Runtime bounds | Source |
| --- | --- | --- | --- |
| `preferred_cities` | `string[]`, non-null | ≤20 strings, each ≤80 characters | `src/lib/validations/schemas.ts:117` |
| `preferred_neighborhoods` | `string[]`, non-null | ≤20 strings, each ≤80 characters | `src/lib/validations/schemas.ts:118` |
| `commute_destination` | `string`, nullable | ≤200 characters | `src/lib/validations/schemas.ts:119` |
| `maximum_commute_minutes` | integer, nullable | >0, ≤180 | `src/lib/validations/schemas.ts:120` |
| `budget_min` | integer, nullable | 0–50,000 | `src/lib/validations/schemas.ts:121` |
| `budget_max` | integer, nullable | 0–50,000 | `src/lib/validations/schemas.ts:122` |
| `bedroom_count` | number, nullable | 0–10, not constrained to integer | `src/lib/validations/schemas.ts:123` |
| `bathroom_count` | number, nullable | 0–10 | `src/lib/validations/schemas.ts:124` |
| `amenities` | `string[]`, non-null | ≤30 strings, each ≤80 characters | `src/lib/validations/schemas.ts:125` |
| `pet_requirements` | `string`, nullable | ≤500 characters | `src/lib/validations/schemas.ts:126` |
| `parking_requirements` | `string`, nullable | ≤500 characters | `src/lib/validations/schemas.ts:127` |
| `lifestyle_preferences` | `string`, nullable | ≤500 characters | `src/lib/validations/schemas.ts:128` |
| `move_in_date` | `string`, nullable | ≤80 characters; free text, not a date parser | `src/lib/validations/schemas.ts:129` |
| `additional_requirements` | `string`, nullable | ≤1,500 characters | `src/lib/validations/schemas.ts:130` |

Persisted `renter_preferences` has these fields plus required `id`, `client_id`, `agent_id` (UUID/string) and `created_at`, `updated_at` (timestamptz/string): `src/types/domain.ts:159`; `supabase/migrations/0001_initial_schema.sql:138`. SQL arrays are `TEXT[] NOT NULL`, budgets and max commute are nullable `INTEGER`, bedrooms/bathrooms nullable `NUMERIC(3,1)`, other criteria nullable `TEXT` (`supabase/migrations/0001_initial_schema.sql:142`–`supabase/migrations/0001_initial_schema.sql:155`). Search snapshots instead store `search_criteria JSONB NOT NULL` and `follow_up_questions JSONB NOT NULL` (`supabase/migrations/0001_initial_schema.sql:274`, `supabase/migrations/0001_initial_schema.sql:275`; `src/types/domain.ts:308`).

Chat accepts optional partial `currentCriteria` and up to 20 history entries (`src/lib/validations/schemas.ts:342`). Locator search accepts partial criteria overrides (`src/app/api/ai/search/route.ts:17`); lead capture requires parsed criteria plus consent (`src/lib/validations/schemas.ts:356`). Normalization/merge lives at `src/lib/services/ai-locator.ts:118`; deterministic extraction parses at `src/lib/services/ai-locator.ts:439`. No per-field `source_span`, `confidence`, or `method` exists in this criteria contract.

AMBIGUOUS: T1 refers to `move_in` and T6 to `fit_index`, but current contracts use `move_in_date` and `match_score` (`src/types/domain.ts:194`, `src/types/domain.ts:292`; `docs/ai-hardening-plan.md:44`, `docs/ai-hardening-plan.md:21`). The exact compatibility/migration mapping needs a decision before implementation, not a silent rename in this map.

### Property object and all nested record fields

Tables below transcribe the actual TypeScript contracts. “Optional” means the key can be absent; “nullable” means an explicit `null` is permitted. Dates, timestamps and UUIDs are represented as strings in these types. These interfaces alone do not validate untrusted data.

Enums: `VerificationStatus = VERIFIED | NEEDS_CONFIRMATION | OUTDATED` (`src/types/domain.ts:24`); `PropertyStatus = ACTIVE | LEASE_UP | INACTIVE` (`src/types/domain.ts:26`); `FloorPlanAvailability = AVAILABLE | LIMITED | WAITLIST | UNKNOWN` (`src/types/domain.ts:28`); `PropertySourceType = PROPERTY_WEBSITE | LEASING_OFFICE | AUTHORIZED_FEED | AGENT_TOUR | MANUAL_ENTRY` (`src/types/domain.ts:30`). Private `PayoutSpeedRating = FAST_UNDER_30D | STANDARD_30_60D | SLOW_60_90D | DIFFICULT` is defined at `src/types/domain.ts:71`.

### `PropertyWithIntelligence`

Declaration: `src/types/domain.ts:241`.

| Field | Type (excluding null) | Nullable | Optional key | Source |
| --- | --- | --- | --- | --- |
| `id` | `string` | No | No | `src/types/domain.ts:242` |
| `property_name` | `string` | No | No | `src/types/domain.ts:243` |
| `slug` | `string` | No | No | `src/types/domain.ts:244` |
| `address` | `string` | No | No | `src/types/domain.ts:245` |
| `city` | `string` | No | No | `src/types/domain.ts:246` |
| `state` | `string` | No | No | `src/types/domain.ts:247` |
| `postal_code` | `string` | No | No | `src/types/domain.ts:248` |
| `neighborhood` | `string` | Yes | No | `src/types/domain.ts:249` |
| `latitude` | `number` | Yes | No | `src/types/domain.ts:250` |
| `longitude` | `number` | Yes | No | `src/types/domain.ts:251` |
| `website_url` | `string` | Yes | No | `src/types/domain.ts:252` |
| `phone` | `string` | Yes | No | `src/types/domain.ts:253` |
| `description` | `string` | Yes | No | `src/types/domain.ts:254` |
| `pet_policy` | `string` | Yes | No | `src/types/domain.ts:255` |
| `parking_information` | `string` | Yes | No | `src/types/domain.ts:256` |
| `amenities` | `string[]` | No | No | `src/types/domain.ts:257` |
| `property_status` | `PropertyStatus` | No | No | `src/types/domain.ts:258` |
| `is_demo_seed` | `boolean` | No | No | `src/types/domain.ts:259` |
| `created_at` | `string` | No | No | `src/types/domain.ts:260` |
| `updated_at` | `string` | No | No | `src/types/domain.ts:261` |
| `floor_plans` | `FloorPlanRecord[]` | No | No | `src/types/domain.ts:262` |
| `sources` | `PropertySourceRecord[]` | No | No | `src/types/domain.ts:263` |
| `pricing_records` | `PropertyPricingRecord[]` | No | No | `src/types/domain.ts:264` |
| `effective_verification_status` | `VerificationStatus` | No | No | `src/types/domain.ts:265` |
| `last_verified_at` | `string` | Yes | No | `src/types/domain.ts:266` |
| `days_since_verified` | `number` | Yes | No | `src/types/domain.ts:267` |
| `min_rent` | `number` | Yes | No | `src/types/domain.ts:268` |
| `max_rent` | `number` | Yes | No | `src/types/domain.ts:269` |
| `active_special` | `string` | Yes | No | `src/types/domain.ts:270` |
| `verified_fee_notes` | `string` | Yes | No | `src/types/domain.ts:271` |
| `locator_notes` | `PropertyLocatorNotesRecord` | Yes | Yes | `src/types/domain.ts:272` |

### `FloorPlanRecord`

Declaration: `src/types/domain.ts:198`.

| Field | Type (excluding null) | Nullable | Optional key | Source |
| --- | --- | --- | --- | --- |
| `feed_observed_at` | `string` | Yes | Yes | `src/types/domain.ts:199` |
| `feed_confidence` | `number` | Yes | Yes | `src/types/domain.ts:200` |
| `id` | `string` | No | No | `src/types/domain.ts:201` |
| `property_id` | `string` | No | No | `src/types/domain.ts:202` |
| `floor_plan_name` | `string` | No | No | `src/types/domain.ts:203` |
| `bedrooms` | `number` | No | No | `src/types/domain.ts:204` |
| `bathrooms` | `number` | No | No | `src/types/domain.ts:205` |
| `square_feet` | `number` | Yes | No | `src/types/domain.ts:206` |
| `pricing_min` | `number` | Yes | No | `src/types/domain.ts:207` |
| `pricing_max` | `number` | Yes | No | `src/types/domain.ts:208` |
| `availability_status` | `FloorPlanAvailability` | No | No | `src/types/domain.ts:209` |
| `created_at` | `string` | No | No | `src/types/domain.ts:210` |
| `updated_at` | `string` | No | No | `src/types/domain.ts:211` |

### `PropertySourceRecord`

Declaration: `src/types/domain.ts:214`.

| Field | Type (excluding null) | Nullable | Optional key | Source |
| --- | --- | --- | --- | --- |
| `feed_confidence` | `number` | Yes | Yes | `src/types/domain.ts:215` |
| `id` | `string` | No | No | `src/types/domain.ts:216` |
| `property_id` | `string` | No | No | `src/types/domain.ts:217` |
| `source_name` | `string` | No | No | `src/types/domain.ts:218` |
| `source_url` | `string` | Yes | No | `src/types/domain.ts:219` |
| `source_type` | `PropertySourceType` | No | No | `src/types/domain.ts:220` |
| `verification_notes` | `string` | Yes | No | `src/types/domain.ts:221` |
| `last_checked_at` | `string` | No | No | `src/types/domain.ts:222` |
| `verification_status` | `VerificationStatus` | No | No | `src/types/domain.ts:223` |

### `PropertyPricingRecord`

Declaration: `src/types/domain.ts:226`.

| Field | Type (excluding null) | Nullable | Optional key | Source |
| --- | --- | --- | --- | --- |
| `id` | `string` | No | No | `src/types/domain.ts:227` |
| `property_id` | `string` | No | No | `src/types/domain.ts:228` |
| `floor_plan_id` | `string` | Yes | No | `src/types/domain.ts:229` |
| `minimum_price` | `number` | Yes | No | `src/types/domain.ts:230` |
| `maximum_price` | `number` | Yes | No | `src/types/domain.ts:231` |
| `special_offer` | `string` | Yes | No | `src/types/domain.ts:232` |
| `fee_notes` | `string` | Yes | No | `src/types/domain.ts:233` |
| `effective_date` | `string` | Yes | No | `src/types/domain.ts:234` |
| `expiration_date` | `string` | Yes | No | `src/types/domain.ts:235` |
| `source_id` | `string` | Yes | No | `src/types/domain.ts:236` |
| `verification_status` | `VerificationStatus` | No | No | `src/types/domain.ts:237` |
| `created_at` | `string` | No | No | `src/types/domain.ts:238` |

### `PropertyLocatorNotesRecord`

Declaration: `src/types/domain.ts:112`.

| Field | Type (excluding null) | Nullable | Optional key | Source |
| --- | --- | --- | --- | --- |
| `id` | `string` | No | No | `src/types/domain.ts:113` |
| `property_id` | `string` | No | No | `src/types/domain.ts:114` |
| `management_company` | `string` | Yes | No | `src/types/domain.ts:115` |
| `send_commission_pct` | `number` | Yes | No | `src/types/domain.ts:116` |
| `escort_commission_pct` | `number` | Yes | No | `src/types/domain.ts:117` |
| `flat_bonus_amount` | `number` | Yes | No | `src/types/domain.ts:118` |
| `min_lease_months` | `number` | Yes | No | `src/types/domain.ts:119` |
| `income_requirement_multiplier` | `number` | Yes | No | `src/types/domain.ts:120` |
| `guest_card_rules` | `string` | Yes | No | `src/types/domain.ts:121` |
| `payout_speed_rating` | `PayoutSpeedRating` | Yes | Yes | `src/types/domain.ts:122` |
| `min_credit_score` | `number` | Yes | Yes | `src/types/domain.ts:123` |
| `accepts_broken_leases` | `boolean` | No | Yes | `src/types/domain.ts:124` |
| `broken_lease_conditions` | `string` | Yes | Yes | `src/types/domain.ts:125` |
| `accepts_evictions` | `boolean` | No | Yes | `src/types/domain.ts:126` |
| `eviction_conditions` | `string` | Yes | Yes | `src/types/domain.ts:127` |
| `accepts_criminal_background` | `boolean` | No | Yes | `src/types/domain.ts:128` |
| `background_conditions` | `string` | Yes | Yes | `src/types/domain.ts:129` |
| `accepts_co_signers` | `boolean` | No | Yes | `src/types/domain.ts:130` |
| `restricted_dog_breeds` | `string` | Yes | Yes | `src/types/domain.ts:131` |
| `updated_at` | `string` | No | No | `src/types/domain.ts:132` |

`PropertyWithIntelligence` is assembled from property, plan, source, pricing and optionally private locator-note records (`src/lib/services/properties.ts:89`). Min/max rents prefer floor-plan values, then latest pricing (`src/lib/services/properties.ts:152`); verification/age derives from source checks (`src/lib/services/properties.ts:150`, `src/lib/services/properties.ts:175`); special/fee text comes from the latest pricing record (`src/lib/services/properties.ts:180`). `searchProperties` further replaces rent aggregates with eligible-plan amounts and clears pricing records, specials and fee notes for non-demo matches (`src/lib/services/ai-locator.ts:673`). Public renter choices deliberately project fewer fields (`src/lib/services/renter-choices.ts:23`); locator notes are not renter fields.

### Persisted property fields and API write contracts

Base SQL definitions: `properties` at `supabase/migrations/0001_initial_schema.sql:169`; `floor_plans` at `supabase/migrations/0001_initial_schema.sql:203`; `property_sources` at `supabase/migrations/0001_initial_schema.sql:228`; `property_pricing` at `supabase/migrations/0001_initial_schema.sql:246`. UUID IDs/foreign keys are strings in TypeScript, money/square feet are SQL integers, bedrooms/bathrooms are `NUMERIC(3,1)`, coordinates `DOUBLE PRECISION`, policy/description/enum values `TEXT`, amenities `TEXT[]`, dates `DATE`, and timestamps `TIMESTAMPTZ`. Required/null fields of these base tables agree with the corresponding base fields above. `property_status`, `availability_status`, source type and verification status are text constrained by SQL checks, not PostgreSQL enum types (`supabase/migrations/0001_initial_schema.sql:186`, `supabase/migrations/0001_initial_schema.sql:212`, `supabase/migrations/0001_initial_schema.sql:233`, `supabase/migrations/0001_initial_schema.sql:238`, `supabase/migrations/0001_initial_schema.sql:257`).

Later persisted additions must not be lost by treating the older interfaces as the whole database schema:

| Table.field | SQL type / nullable | Source |
| --- | --- | --- |
| `properties.house_number` | `text`, nullable | `supabase/migrations/20261227000100_property_address_identity.sql:72` |
| `properties.street_norm` | `text`, nullable | `supabase/migrations/20261227000100_property_address_identity.sql:73` |
| `properties.zip5` | `text`, nullable | `supabase/migrations/20261227000100_property_address_identity.sql:74` |
| `properties.address_key` | generated stored `text`, nullable | `supabase/migrations/20261227000100_property_address_identity.sql:75` |
| `properties.last_verified_at` | `timestamptz`, nullable | `supabase/migrations/20261228010000_fact_observation_history.sql:7` |
| `floor_plans.feed_observed_at` | `timestamptz`, nullable | `supabase/migrations/20261213180420_provider_intake.sql:104` |
| `floor_plans.feed_confidence` | `smallint`, nullable, 0–100 | `supabase/migrations/20261213180420_provider_intake.sql:104` |
| `property_sources.feed_confidence` | `smallint`, nullable, 0–100 | `supabase/migrations/20261213180420_provider_intake.sql:105` |

Private note storage originates at `supabase/migrations/0006_trec_compliance_and_locator_commissions.sql:18`; screening-related fields are added at `supabase/migrations/0007_locator_advantage_v2.sql:442`. Optional TypeScript booleans in the note table above are SQL `BOOLEAN NOT NULL` defaults (`supabase/migrations/0007_locator_advantage_v2.sql:447`, `supabase/migrations/0007_locator_advantage_v2.sql:449`, `supabase/migrations/0007_locator_advantage_v2.sql:451`, `supabase/migrations/0007_locator_advantage_v2.sql:453`). They are not inputs to the shared matcher (`src/lib/services/matching.ts:66`).

The create/update input schemas are separate from hydrated output records:

| Schema / fields | Types, nullability and constraints | Source |
| --- | --- | --- |
| Property identity | Required trimmed `property_name` string 2–160, `address` 3–200, `city` 2–80, `state` 2–20 (default TX), `postal_code` 3–20 | `src/lib/validations/schemas.ts:155`–`src/lib/validations/schemas.ts:160` |
| Property location | Optional nullable `neighborhood` string ≤100; coerced nullable optional latitude −90..90 and longitude −180..180 | `src/lib/validations/schemas.ts:161`–`src/lib/validations/schemas.ts:163` |
| Property descriptive fields | Optional nullable `website_url` HTTP(S) URL or empty string; `phone` string ≤30; `description` ≤3000; `pet_policy` / `parking_information` ≤1500 | `src/lib/validations/schemas.ts:164`–`src/lib/validations/schemas.ts:168` |
| Amenities/status | `amenities` non-null string array default `[]`; `property_status` default ACTIVE | `src/lib/validations/schemas.ts:169`, `src/lib/validations/schemas.ts:170` |
| Embedded source on creation | `source_name` string 2–160 default Agent Direct Entry; `source_url` optional nullable HTTP(S)/empty; `source_type` five-value enum default MANUAL_ENTRY; `verification_status` default NEEDS_CONFIRMATION; `verification_notes` optional nullable string ≤1000 | `src/lib/validations/schemas.ts:171`–`src/lib/validations/schemas.ts:185` |
| Floor-plan write | Required name string 1–120; coerced beds 0–10 / baths 0.5–10; optional nullable square feet integer 100–20000; optional nullable min/max rent integer 0–50000; availability default AVAILABLE (SQL default UNKNOWN) | `src/lib/validations/schemas.ts:188`–`src/lib/validations/schemas.ts:198`; `supabase/migrations/0001_initial_schema.sql:212` |
| Pricing write | Optional nullable floor-plan UUID/empty; optional nullable integer min/max 0–50000; optional nullable special string ≤500, fee notes ≤1000; verification default VERIFIED; source name default Leasing Office Audit, source type default LEASING_OFFICE; source URL optional nullable HTTP(S)/empty, `verification_notes` optional nullable ≤1000 | `src/lib/validations/schemas.ts:200`–`src/lib/validations/schemas.ts:220` |

AMBIGUOUS: Persisted `properties.last_verified_at` is advanced by observation history (`supabase/migrations/20261228010000_fact_observation_history.sql:79`), but hydration overwrites it with the first VERIFIED source's `last_checked_at` (`src/lib/services/properties.ts:176`). Meanwhile effective status uses the latest source and 14/30-day windows (`src/lib/services/properties.ts:54`, `src/lib/services/properties.ts:66`, `src/lib/services/properties.ts:74`), and eligible inventory has a seven-day check window (`supabase/migrations/20261228020000_provider_publication_rights.sql:328`). The authoritative date for future provenance UI needs clarification; these are distinct existing rules.

AMBIGUOUS: `docs/DATABASE_SCHEMA.md:23`, `docs/DATABASE_SCHEMA.md:27`, `docs/DATABASE_SCHEMA.md:29`, `docs/DATABASE_SCHEMA.md:31` contains names such as `created_by_agent_id`, `verified_by_note`, `estimated_fees_note`, and `raw_intake_text` that do not match the current property/source/pricing/search definitions cited above (current names include `verification_notes`, `fee_notes`, `raw_conversation`, and `follow_up_questions`). This map follows implementation; no reconciliation of the older document is included. Actual deployed migration state was not inspected.

## 5. Hard filters, scoring inputs, and display-only fields

Eligibility runs before scoring. `searchProperties` calls `matchable_plans` and enforces available, authorized, priced, same-plan inventory plus beds/baths/budget and effective VERIFIED status (`src/lib/services/ai-locator.ts:651`, `src/lib/services/ai-locator.ts:667`). The latest SQL view also requires non-demo active/lease-up property, current verified matching snapshot, positive price, seven-day freshness and both renter-display/AI-use rights (`supabase/migrations/20261228020000_provider_publication_rights.sql:317`). The test-only demo branch bypasses the normal per-plan filtering when `PAI_TEST_DB_URI` is set (`src/lib/services/ai-locator.ts:665`); tests using demos do not prove the production eligibility path.

| Criteria / record fields | Hard filtering | Scoring / display use and source |
| --- | --- | --- |
| `property_status`, `is_demo_seed`, eligible plan IDs | Active-only hydration; shared scorer skips INACTIVE; production search excludes demos | `src/lib/services/ai-locator.ts:656`, `src/lib/services/ai-locator.ts:665`; `src/lib/services/matching.ts:73` |
| `bedroom_count` → plan `bedrooms` | Exact same-plan filter and shared hard-pass flag | Bedroom points, candidate-plan selection; `src/lib/services/ai-locator.ts:669`; `src/lib/services/matching.ts:93` |
| `bathroom_count` → plan `bathrooms` | Plan must meet minimum; shared mismatch/hard failure if unmet | Bathroom points; `src/lib/services/ai-locator.ts:670`; `src/lib/services/matching.ts:115` |
| `budget_max` → plan `pricing_min` / property `min_rent` | Production plans above cap excluded; shared scorer marks over-budget hard failure | Budget points and mismatch/explanation; `src/lib/services/ai-locator.ts:671`; `src/lib/services/matching.ts:132`, `src/lib/services/matching.ts:157` |
| `budget_min` | Not a lower-price exclusion | Alters within-cap budget score when rent is below 80% of stated minimum; `src/lib/services/matching.ts:148` |
| `preferred_cities` → property `city` | Renter wrapper exact lowercase city inclusion; shared scorer itself only scores partial city matching | Geography points; `src/lib/services/renter-choices.ts:10`; `src/lib/services/matching.ts:175` |
| `preferred_neighborhoods` → property `neighborhood` | No shared hard failure | Geography points, at `src/lib/services/matching.ts:192` |
| `commute_destination`, `maximum_commute_minutes` → coordinates | No shared hard failure | Known DFW hub lookup + haversine/estimated peak commute; uses default 25 minutes if target missing; geography points/warnings, not live travel-time data; `src/lib/services/matching.ts:12`, `src/lib/services/matching.ts:28`, `src/lib/services/matching.ts:45`, `src/lib/services/matching.ts:203`, `src/lib/services/matching.ts:222` |
| Criteria `amenities` → amenities/description/parking text | No hard filter | Text matching, proportional amenity points and warnings; `src/lib/services/matching.ts:239` |
| `parking_requirements` → `parking_information` / amenities | Covered/garage-like demand can hard-fail when covered parking is absent | Parking points and text warning; not a general required-parking boolean; `src/lib/services/matching.ts:274`, `src/lib/services/matching.ts:288` |
| `pet_requirements` → `pet_policy` | With truthy requirement, policy saying “no pets” or parsed weight cap mismatch can hard-fail; empty policy warns | Pet points; string/regex interpretation, not pet enum; `src/lib/services/matching.ts:298`, `src/lib/services/matching.ts:305`, `src/lib/services/matching.ts:311` |
| Plan availability, effective verification, `days_since_verified`, `feed_observed_at`, `feed_confidence` | Production eligibility already filters current available/verified plans | Readiness points named `moveIn`; stale/uncertain feeds cap this component; `src/lib/services/matching.ts:331`, `src/lib/services/matching.ts:353` |
| `move_in_date` | No actual date/window compatibility filter in shared scorer | Intake questions, summary and prose only; `src/lib/services/ai-locator.ts:564`, `src/lib/services/ai-locator.ts:943`; scorer readiness is not requested move-date matching (`src/lib/services/matching.ts:331`) |
| `lifestyle_preferences`, `additional_requirements` | No shared hard filter | Stored criteria; may reach model prompts/summary but do not change numeric scorer; `src/lib/services/ai-locator.ts:715`, `src/lib/services/ai-locator.ts:943`; `src/lib/services/matching.ts:66` |
| Names, address, state/postal, website/phone, plan names/square feet, source attribution, specials, fee notes | No direct shared score term | Display, grounding, verification hydration or input to upstream eligibility. Source verification affects eligibility/readiness; descriptive fields can also supply amenity text. `src/lib/services/properties.ts:89`; `src/lib/services/matching.ts:239`, `src/lib/services/matching.ts:388`; `src/lib/services/ai-locator.ts:715`, `src/lib/services/ai-locator.ts:823` |
| Locator notes / commissions / screening fields | Not inputs to shared scorer | Private editor/display; not in renter choice projection; `src/types/domain.ts:112`; `src/lib/services/renter-choices.ts:23` |

Score components are `budget`, `geography`, `bedrooms`, `bathrooms`, `amenities`, `parking`, `pets`, `moveIn` (`src/types/domain.ts:275`). Sum is clamped to 0–100 (`src/lib/services/matching.ts:372`); ordering is hard-pass first, then score descending (`src/lib/services/matching.ts:419`). There is no explicit price → verification date → distance tie-break chain here. Locator `matchApartments` takes the first eight without removing all hard-failed matches (`src/lib/services/ai-locator.ts:776`); renter wrapper removes those (`src/lib/services/renter-choices.ts:17`).

AMBIGUOUS: Extractor records “No pets” as a nonempty string (`src/lib/services/ai-locator.ts:397`), while the scorer treats any truthy `pet_requirements` as a requirement and checks no-pets policies (`src/lib/services/matching.ts:298`). Desired semantics of that combination should be specified before replacing it with T1's enum.

## 6. Generated prose and its validation

| Producer | Data grounding / output | Validation actually present |
| --- | --- | --- |
| `extractRenterPreferences` (`src/lib/services/ai-locator.ts:461`) | Text/history/existing criteria → structured fields | OpenAI JSON-object mode (`src/lib/services/ai-locator.ts:484`), JSON parse and normalize/merge (`src/lib/services/ai-locator.ts:512`), Zod criteria validation (`src/lib/services/ai-locator.ts:192`); deterministic baseline is also parsed (`src/lib/services/ai-locator.ts:439`). No source-span or per-field inference provenance. |
| `generateFollowUpQuestions` (`src/lib/services/ai-locator.ts:529`) | Missing fields and prior-question context → questions | Schema on fallback and model output (`src/lib/services/ai-locator.ts:587`, `src/lib/services/ai-locator.ts:622`), bounded strings/arrays (`src/lib/validations/schemas.ts:133`), output sliced (`src/lib/services/ai-locator.ts:628`). No factual number/citation lint. |
| Shared deterministic match explanation (`src/lib/services/matching.ts:387`) | Template from selected plan, rent, location, parking and mismatch reasons | String assembly (`src/lib/services/matching.ts:394`–`src/lib/services/matching.ts:410`), no output Zod parse. Verification status is inserted without a date. |
| `explainPropertyMatch` (`src/lib/services/ai-locator.ts:684`) | Prompt includes criteria, selected record fields and mismatch reasons (`src/lib/services/ai-locator.ts:715`) | JSON-object mode; schema checks only an explanation string length 10–1200 (`src/lib/services/ai-locator.ts:745`; `src/lib/validations/schemas.ts:138`). Prompt grounding at `src/lib/services/ai-locator.ts:704` is not a factual validator. |
| `generateComparisonReport` (`src/lib/services/ai-locator.ts:809`) | Deterministic pros from location/amenities/special; caveats from verification/budget; rent and fee templates (`src/lib/services/ai-locator.ts:827`, `src/lib/services/ai-locator.ts:837`, `src/lib/services/ai-locator.ts:859`, `src/lib/services/ai-locator.ts:864`). Model sees criteria and this fallback baseline (`src/lib/services/ai-locator.ts:901`). | Fallback parsed and model safe-parsed (`src/lib/services/ai-locator.ts:878`, `src/lib/services/ai-locator.ts:910`). Schema bounds summary, prose and list lengths (`src/lib/validations/schemas.ts:142`); no field citations or equality check between model IDs and selected IDs. Persistence looks up synth items by selected property ID (`src/lib/services/comparisons.ts:94`). |
| `summarizeClientConversation` (`src/lib/services/ai-locator.ts:926`) | Removes assistant transcript lines; uses known criteria or extraction; template summary | No output schema. If no facts are captured, summary can fall back to a raw-text slice (`src/lib/services/ai-locator.ts:975`). Lead capture passes known criteria (`src/lib/services/concierge.ts:145`). |
| `summarizeLeadIntake` (`src/lib/services/lead-intake.ts:38`) | Structured client/preference fields → short labeled facts | Helpers reject dialogue-shaped strings, truncate, validate nonnegative numeric values and deduplicate lists (`src/lib/services/lead-intake.ts:17`, `src/lib/services/lead-intake.ts:25`, `src/lib/services/lead-intake.ts:30`); no model. Used by lead cards and renter review. |
| `draftClientFollowUp` (`src/lib/services/ai-locator.ts:985`) | Client name, budget/move-in and limited match metadata → channel-specific prompt/template | Free-text model output is only trimmed/nonempty-checked (`src/lib/services/ai-locator.ts:1036`), with fallback on failure. No post-generation numerical grounding, SMS segment validation, source citations or Fair Housing banned-phrase lint in this function. Request itself is Zod-validated (`src/app/api/ai/follow-up/route.ts:7`). |
| `generateConciergeReply` / deterministic builder (`src/lib/services/ai-locator.ts:1048`, `src/lib/services/ai-locator.ts:1214`) | New criteria, questions and compact top-four matches (`src/lib/services/ai-locator.ts:1238`) → reply | Grounding/Fair Housing/under-115-words are prompt instructions (`src/lib/services/ai-locator.ts:1263`); returned free text is only trimmed/nonempty-checked (`src/lib/services/ai-locator.ts:1285`). No schema, enforced word limit, number-to-record comparison or citation validator. |
| Confirmation email (`src/lib/services/email.ts:31`, `src/lib/services/email.ts:67`) | Criteria, agent and optional tour date → text/HTML template | HTML escaping helper (`src/lib/services/email.ts:14`), route input schema (`src/app/api/concierge/[agentSlug]/lead/route.ts:24`); no AI, and no generic numeric provenance lint. |

Comparison summary/notes can also be locator-authored rather than generated (`src/components/dashboard/comparisons-builder.tsx:65`, `src/components/dashboard/comparisons-builder.tsx:71`; `src/lib/services/comparisons.ts:83`). Editable follow-up drafts can be changed before storing/copying (`src/components/dashboard/locator-ai-assistant.tsx:589`). Generated strings are generally rendered as React text; that is escaping, not factual validation (`src/app/comparisons/[shareToken]/page.tsx:95`, `src/app/comparisons/[shareToken]/page.tsx:234`; `src/components/dashboard/ai-search-workspace.tsx:605`).

The “structured JSON” description in `AGENTS.md:19` should not be read as model-enforced JSON Schema: relevant calls request `response_format: { type: "json_object" }`, then use local Zod (`src/lib/services/ai-locator.ts:484`, `src/lib/services/ai-locator.ts:601`, `src/lib/services/ai-locator.ts:700`, `src/lib/services/ai-locator.ts:892`). Current validators do not enforce every number having recorded/estimated plus date. T4/T5/T7/T9 are planned work, not existing shared render/validation layers (`docs/ai-hardening-plan.md:1`).

## 7. Existing tests, commands, coverage, and fixtures

### Runner and gate

- `package.json:10`: `pnpm lint` runs `tsc --noEmit` (type checking, not a separate ESLint pass).
- `package.json:13`: `pnpm test` runs `vitest run tests && node --test scripts/enrichment/*.test.mjs`. Node tests run only after Vitest succeeds.
- `vitest.config.ts:4`: Node environment, 30-second test/hook timeouts, `@` mapped to `src`. React tests use server/static rendering, not a configured browser runner.
- `AGENTS.md:42`: local Verification Gate is `pnpm lint && pnpm test`; `AGENTS.md:50` assigns `pnpm build` to the Vercel preview because sandbox network restrictions may block build-time resources. `package.json:8` defines `next build`.
- `src/lib/db/index.ts:29`, `src/lib/db/index.ts:83`: tests can reset isolated PGlite and apply sorted migrations; `src/lib/supabase/server.ts:6` selects local mode when `PAI_TEST_DB_URI` is set.

### Coverage by behavior (not a coverage percentage)

| Test source | Existing evidence / limits |
| --- | --- |
| `tests/mvp-acceptance-and-security.test.ts:61`, `tests/mvp-acceptance-and-security.test.ts:70` | In-memory DB; end-to-end service vertical slice including extraction, matching, comparison and draft persistence. It is not browser automation. |
| `tests/mvp-acceptance-and-security.test.ts:292`, `tests/mvp-acceptance-and-security.test.ts:412`, `tests/mvp-acceptance-and-security.test.ts:528`, `tests/mvp-acceptance-and-security.test.ts:613` | Tenant isolation, missing/stale pricing and invalid input, multi-turn short replies/context retention, locator workflows. Demo eligibility view is temporarily replaced at `tests/mvp-acceptance-and-security.test.ts:129`–`tests/mvp-acceptance-and-security.test.ts:151`; this test is not evidence that demo inventory is publicly matchable. |
| `tests/verified-inventory.test.ts:15` | Authorized, current, same-plan inventory, revocation and renter projection; exercises normal inventory constraints separately from demo acceptance setup. |
| `tests/lead-intake-summary.test.ts:4`, `tests/lead-intake-summary.test.ts:18`; `tests/lead-intake-view.test.tsx:9`, `tests/lead-intake-view.test.tsx:27` | Structured summary omission/truncation/dialogue suppression; static render of lead disclosure and inbox scoping. |
| `tests/dashboard-focus.test.tsx:26` | Static dashboard render with mocked dependencies. |
| `tests/feed.test.ts:20`, `tests/feed.test.ts:36`, `tests/feed.test.ts:57`, `tests/feed.test.ts:92` | Feed normalization, invalid data, mocked network response and readiness effects while retaining hard constraints. |
| `tests/security-medium-fixes.test.ts:81`, `tests/security-medium-fixes.test.ts:187`, `tests/security-medium-fixes.test.ts:208` | Public comparison privacy/ownership, criteria size bounds, rate-limit handling. |
| `tests/startup.test.ts:13` | Startup/local/cloud configuration and isolation checks. Does not validate deployed secrets or exercise a live model eval corpus. |
| `tests/intake.test.ts:60`; `tests/source-rights.test.ts:74`; `tests/rights-integration.test.ts:39`; `tests/shared-private-rls.test.ts:204` | Provider intake, rights, scoped views and database privilege/tenant boundaries around inventory. |
| `tests/directory-publication.test.ts:35`; `tests/fact-observation.test.ts:47`; `tests/property-address.test.ts:82`; `tests/property-match-proposals.test.ts:47` | Publication eligibility, immutable observation relationships, address identity and human-review proposals. These are upstream inventory tests, not renter-text extraction evaluations. |
| `tests/rentcast-bulk.test.ts:31`; `tests/rentcast-bulk-route.test.ts`; `tests/rentcast-probe.test.ts`; `tests/tour-time.test.ts:10` | Provider quota/request controls and date handling; relevant surrounding workflow regression coverage. |
| `scripts/enrichment/publication-review.test.mjs:6` | Node test runner exercises publication-review behavior, including strict evidence handling and idempotence. |

### Fixtures and gaps

Demo data is migration-based (`supabase/migrations/0003_seed_demo_dfw_properties.sql:10`), with eight property IDs declared at `supabase/migrations/0003_seed_demo_dfw_properties.sql:12`–`supabase/migrations/0003_seed_demo_dfw_properties.sql:19` and explicit demo attribution at `supabase/migrations/0003_seed_demo_dfw_properties.sql:2`. Test fixture builders live in `tests/helpers/system-fixtures.ts:13`, `tests/helpers/system-fixtures.ts:29`, `tests/helpers/system-fixtures.ts:45`, `tests/helpers/system-fixtures.ts:60`; inline fixtures also exist in `tests/verified-inventory.test.ts:24` and mocked feed responses in `tests/feed.test.ts:57`. No new property facts or fixture values were invented for T0.

AMBIGUOUS: The “three seeded fictional communities” instruction (`AGENTS.md:64`) does not identify a three-record subset of the eight demo properties in the seed migration. A maintainer must identify the intended three before a later task relies on that set.

There is no coverage reporter/threshold configured in `vitest.config.ts:4`, no coverage command or `eval:intake` command in `package.json:6`, and no tracked `.github` workflow at this snapshot. No `fixtures/intake/` 40-case corpus or Fair Housing banned-phrase fixture is part of this baseline; those are future plan tasks, not completed features. The acceptance test setup sets `PAI_TEST_DB_URI` but does not itself force `OPENAI_API_KEY` empty (`tests/mvp-acceptance-and-security.test.ts:61`); passing that suite alone cannot establish model-path recall or guarantee which provider every test used.

AMBIGUOUS: Automated line/branch coverage percentage, live-model extraction quality, hosted CI configuration outside tracked files, and preview build/runtime behavior cannot be determined from the inspected test configuration. T0 does not infer them from passing local tests.

### T0 verification

Local `pnpm lint && pnpm test` passed: TypeScript checking, 20 Vitest files / 210 tests, and 1 Node publication-review test. No application build or live-model evaluation was run; preview build verification remains with Vercel per the repository gate. The test results describe this snapshot, not a measured coverage percentage.

Only `docs/ai-pipeline-map.md` is added. The completed map was read back and its source references checked before committing. No T1–T10 task was implemented.
