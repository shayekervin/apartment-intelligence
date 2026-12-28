# AI Hardening Plan
Sequenced implementation plan for the Apartment Intell
## Ground rules for every task
- One branch, one task, no drive-by refactors.
- Run the existing test suite before pushing; report
- No new dependencies without stating why in the PR bo
- Deterministic fallback mode must keep working ident.
- Don't invent property data; use the three seeded fi‹
- Don't touch RLS, auth, or the verification-status er
- If a task needs a product decision, stop and ask rai
- No auto-send anywhere; drafts stay editable.
## Sequencing
Tø → T1 → T2 serially. T3 and T4 independent, parallel
## Open decisions
- budget_soft' (T1): when a renter says "around $1,5€
- Score retirement from renter UI (T6): recommendatior
## TO - Orientation, no code changes
