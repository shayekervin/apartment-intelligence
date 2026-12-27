# Search and matching

## From conversation to criteria

The concierge supports guided input and chat. `extractRenterPreferences` uses structured extraction or the deterministic parser in `src/lib/services/ai-locator.ts`. `generateFollowUpQuestions` identifies missing details. `generateConciergeReply` receives the conversation, criteria and current choices. The practice server clears the OpenAI key. Chat displays rule-based fallback and the response identifies `deterministic-fallback`.

The fallback handles common DFW cities and neighborhoods, separate commute destinations, rent ranges, beds, baths, dates, amenities, parking and pets. It cannot reliably interpret every phrase. Review extracted values before acting. In the pilot script a renter reduces a $1,700 maximum to $1,500 and raises it again, retaining the other preferences. A date must never become a budget.

## Eligible inventory

1. `searchProperties` starts with `matchable_plans()`. The current check must cover that plan, an authorized site, an unchanged snapshot, available inventory and a positive price checked in the last seven days. An active directory entry or a green property badge alone is insufficient.
2. Apply city and layout constraints. Rent, bedroom count and minimum bathrooms must be compatible on the same eligible plan. Suppress unrelated specials, pricing snapshots and unchecked fees. Demo records are excluded from the pilot. A legacy in-memory test path still supports the original demo fixtures.
3. `evaluateDeterministicMatches` in `matching.ts` scores housing criteria and records trade-offs. The renter path requires a hard pass and matching plans. It returns up to five candidates. `renterChoice` projects renter fields and the renter can select up to three homes. The submission service rechecks the choices before storing the inquiry.
4. Locator search supports explanation and review. `explainPropertyMatch` must distinguish recorded facts from estimates. Do not infer unit availability on a particular move-in day from a base rent or treat commute estimates as live traffic. Unknown fees and availability require confirmation.
5. `generateComparisonReport` prepares the introduction and details. At public read time, current checks govern access. Cost and plan descriptions are regenerated deterministically. Renter-facing introductions and per-property notes remain authored content. Never include private terms there.

## Privacy and review

Matching uses housing needs. Keep protected characteristics and demographic steering out of the criteria and score. Retain the TREC, Equal Housing Opportunity and non-guaranteed pricing disclosures. Free text may contain sensitive information. Ask renters to omit it, and review summaries and any outgoing copy.

`summarizeClientConversation` prepares a private brief. `draftClientFollowUp` produces a draft for review. Neither schedules a visit. Optional remote inference and confirmation email were disabled throughout local QA. Live model output, message delivery and regulatory compliance have not been certified.
