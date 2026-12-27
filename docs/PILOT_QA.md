# DFW locator pilot QA · 27 December 2026

**Ready for a private, fictional exercise on one computer. Blocked for a live renter pilot.** Start with the [20-minute walkthrough](PILOT_WALKTHROUGH.md). Run only the isolated pilot launcher from the [setup instructions](../README.md).

## What ran

| Checkpoint | Evidence |
| --- | --- |
| Main reviewed | `bda166a5c8e8b7e587a36d31b075d3cfeeeb1e03`, merge of PR #4. Baseline 40 Vitest tests in 13 files and one Node test passed. |
| Tested application | `eba86169cfd63044d36a9d395ac16dfe46350ed4` on `pilot/locator-readiness`. TypeScript, 53 Vitest tests across 15 files, one Node test and optimized Next.js build passed. Production Chromium journey passed. |
| Expanded browser checks | `bda216553efa49b608ed6f641a7bbdbdf657fd53` adds browser assertions and screenshots only. Repeated the journey against the same application. Clipboard, comparison reaction persistence, second account, canceled filter and private evidence passed. |
| Runtime | Node 24.22.3, pnpm 11.25.0, Next.js 15.5.29, Chromium 156.0.8078.79, America/Chicago. Desktop 1440 × 1000 and phone viewport 390 × 844. Headless Chromium exercised real pages and same-origin API routes. |
| Database | PGlite using repository migrations. Fictional Alex and Blair in separate browser contexts, Casey and Devin in separate renter contexts, plus reviewer and anonymous roles in SQL tests. No hosted reads or writes were used for verification. |

The handoff archive includes the final documentation-inclusive Git revision in `commit.txt`, the commands’ output in `gate.log` and `browser.log`, the invoice PDF and the screenshot set. Evidence lives outside the repository. Reproduce it from a clean checkout with the following commands. Use a new output directory per run to avoid mixing old images with new results.

```sh
pnpm install --frozen-lockfile
pnpm lint && pnpm test && pnpm build
PILOT_EVIDENCE=.data/evidence-$(git rev-parse --short HEAD) pnpm pilot:browser
```

## Observed outcomes

| Workflow | Outcome and evidence filenames |
| --- | --- |
| Chat, grounding and consent | Dallas, one bed, one bath, move-in date, gym and covered parking persisted across budget changes. $1,700 returned three eligible plans, $1,500 returned only Blue Heron. Unchecked consent, submitted request, no email sent. `00-budget-change`, `01-phone-search`, `02-request-received` |
| Lead to comparison | Both inquiries visible to Alex. Casey’s three picks carried into the builder. A renter reaction was visible to Alex and absent from Blair’s reports. `03-inbound-leads`, `04-comparison` |
| Blue Heron Test Flats | Requested first. Private card evidence and phone confirmation recorded before a send referral. Confirmed passport omitted both. Only a completed visit accepted feedback. `05-pending`, `05-private-evidence`, `06-passport`, `08-feedback` |
| Copper Finch Test Lofts | Escort confirmation recorded. Changing the date removed the confirmed time. Cancellation remained visible both in the ordinary lead list and the dedicated filter. `06-rescheduled`, `06-canceled`, `07-canceled-lead`, `07-canceled-filter` |
| Juniper Kite Test Court | No referral method or eligible linked commission. Tested mobile visit and completion, plus direct SQL denial of an ineligible commission. `08-mobile-tours`, `08-no-credit` |
| Lease to payout | Unit 203, $1,450 monthly, 75% plus $100, 80% split. Whole-dollar gross $1,188 and net $950. Client marked leased with matching date. Print and copy excluded agent net, private notes and card evidence. Opened draft, recorded invoice, manually simulated overdue and paid, verified dashboard net. `09-deal`, `10-invoice`, `invoice.pdf`, `11-invoice_sent`, `11-overdue`, `11-paid` |
| Access, disclosures and UI | Logged-out requests denied, invite-only signup denied, Blair’s foreign reads and writes denied, old session rejected after logout, invalid inquiries throttled. Checked public HTML and successful document, fetch and XHR responses for private markers. Checked TREC, IABS, Equal Housing Opportunity, price caveats, modal focus, Escape and page width. |

The invoice check exposed a navigation race that could print the ledger. The fixed flow waits for the newly saved deal and prints only the draft. A renter response scan also found a prefetched guide that advised every renter to complete guest-card paperwork. The guide now asks renters to verify the forms needed for their visit.

## Enforcement and regressions

- `tests/pilot-integrity.test.ts` checks forced RLS, administrative writes, independent notes and rates, foreign client references, consent copy and editing, guest-card and time requirements, private evidence after rescheduling, canceled history, commission attribution and lease input.
- `tests/security-medium-fixes.test.ts` rechecks the merged changes, session revocation and expiry, cookie flags, unsafe URL handling, report bounds, public body limits, throttling and identifiers.
- `tests/offer-fit.test.ts` and `tests/verified-inventory.test.ts` cover same-plan constraints, controlled fixtures, stale and withdrawn evidence, repricing, disclosure of private source notes and closed feedback on withdrawn comparisons.
- `tests/tour-time.test.ts` checks Central time transitions and automatic overdue calculation. The browser changed the status manually without waiting 45 days. The MVP suite also covers lease-renewal tasks and persistence. See the [final security review](../REVIEW.md).

## Source and release boundary

The original `work` checkout at `aa2823a` was left untouched. The design and post-inquiry branches were already integrated into main. The reviewed offer-search branch at `0e595b8` was two commits ahead and five behind. The directory-review branch at `f75c35e` was 17 ahead and 12 behind. Reused the offer branch’s current-check approach without merging either branch or adding market data.

The Vercel status on the reviewed main commit reported success. This does not identify the code serving a particular domain or prove that a database migration ran. The historical five-migration record and [provider handoff](PROVIDER_HANDOFF.md) cannot establish hosted parity with these 20 files. The directory policy and historical research remain references. This work stayed local with no merge, push, deployment, external contact or paid integration.

## Limits before live use

1. Reconcile hosted history on an approved isolated copy. Verify hosted Auth, invitation restrictions, effective grants, RPC protections, foreign writes, legacy data and hosted partial-write recovery there.
2. Supply genuine approved inventory, time-limited plan evidence and verified referral rules. The launcher assigns rules only to test checks. The ordinary reviewer interface does not assign referral policies. Unknown rules earn no linked commission.
3. Validate actual broker, license, disclosure links, consent handling and retention obligations. The fictional footer uses the IABS request fallback. No legal opinion is implied.
4. A person has yet to complete the timed exercise independently. Testing covered Chromium viewports, not physical phones, screen readers, Safari or live AI. No actual leasing office, mail delivery, invoice dispatch, visitor attendance, collection or payment processor was involved.
