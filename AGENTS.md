# Agent ground rules

- One branch, one task, no drive-by refactors.
- Run the existing test suite before pushing. Report failures; never paper over them.
- No new dependencies without stating why in the PR body.
- Deterministic fallback mode must keep working identically for everything except the surface the task names.
- Use the three seeded fictional communities. Never invent property data.
- Don't touch RLS, auth, or the verification-status enum.
- If a task needs a product decision, stop and ask in the PR body rather than choosing.
- Never auto-send renter-facing messages; drafts stay editable.
- Every generated number in prose must trace to a record field and carry recorded/estimated plus date.
- Every PR body must list what you changed, what you tested, and anything a human must verify in the preview.
