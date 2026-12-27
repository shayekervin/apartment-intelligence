# Run a DFW apartment search in 20 minutes

Use this exercise with fictional information only. You play the renter in a private browser window and Alex, the locator, in a regular Chrome window. Keep both on the same computer. All times are Dallas time. Skip calls, texts, emails and external links. Every office conversation and payment below is simulated.

## Minutes 0–2 · Sign in

From the [prepared checkout](../README.md), run `pnpm pilot` once. Leave the terminal open. Open [Locator sign-in](http://localhost:3100/login) and use `alex@example.invalid` with the one-run password shown in that terminal. Open [Alex’s renter search](http://localhost:3100/search/alex) in a private window. If a different port appears in the terminal, use the printed links. Starting the command again creates a fresh exercise.

| Community | Monthly base rent | Your private instructions |
| --- | ---: | --- |
| Blue Heron Test Flats | $1,450 | Phone booking and a guest card. Send referral pays 75% plus $100. |
| Copper Finch Test Lofts | $1,550 | You must accompany the renter to earn credit. |
| Juniper Kite Test Court | $1,650 | Independent visit only. No locator credit. |

## Minutes 2–6 · Create two renter requests

1. In **AI chat**, replace the date below with a date next month in YYYY-MM-DD format. Choose **Send and see results**.

   > I want a one-bedroom, 1 bath in Dallas under $1,700. I need a gym and covered parking. Move in YYYY-MM-DD.

2. Expect three homes. Choose **Continue chat**, type **Change my budget to $1,500.** and send. Only Blue Heron should remain. Change the budget back to $1,700 the same way. Check that Dallas, one bedroom and your other requirements are still there.
3. Choose **Pick home** on all three, then **Request tour** on Blue Heron. Choose **Review request**, select tomorrow and enter Casey Branch, `casey@example.invalid`. Read and check the consent box, then **Send request**. This saves an inquiry. The preferred date has no confirmed time.
4. Reload the [renter search](http://localhost:3100/search/alex). Repeat the original $1,700 search as Devin River, `devin@example.invalid`. Pick the homes and request Copper Finch for tomorrow. Submit with consent.

## Minutes 6–9 · Build Casey’s shortlist

1. Open [Leads](http://localhost:3100/dashboard/leads) in Alex’s window. Check the budget, move-in date, consent and preferred homes for both renters. **View transcript** opens the conversation.
2. Choose Casey’s **Client profile** and **Build Comparison Report**. Check the three selections. Anything you type in the introduction or a community note is visible to the renter. Keep office evidence in the tour controls.
3. Choose **Generate Shareable Report**. Copy the link from **Open Public Report** into the private window. Select **Love** on Blue Heron. Check the three rents and the pricing and TREC disclosures. Refresh the locator’s [comparisons](http://localhost:3100/dashboard/comparisons) to see the response.

## Minutes 9–14 · Work the three booking rules

Open [Tours](http://localhost:3100/dashboard/tours). Begin with two requests. Treat every **Enter confirmation** below as recording a fictional answer from the office. The app never books an appointment with a community.

1. **Blue Heron** — Choose **Log guest card**, enter `Card-777 · office acknowledged` and save. Choose **Enter confirmation**. For this exercise the office offered a visit earlier today. Choose today and a Central time a few minutes ago. Enter `CALL-42 · confirmed by phone` and **Confirm tour**. Use **Preview Passport** to check the confirmed time. The private evidence should be absent.
2. **Copper Finch** — Confirm a different time with `Office approved an escorted visit`. Choose **Reschedule**, pick the day after tomorrow and **Save new request**. The passport now says **Time pending**. Choose **Cancel tour** and **Confirm cancellation**. Reload the passport, then go to Leads and filter by **Canceled tours**. Devin’s canceled visit should remain visible.
3. **Juniper Kite** — Return to Tours, choose Casey and Juniper Kite, select today and **Save tour request**. Record a separate simulated time with `Independent visit acknowledged`. Check the no-referrals instruction. A completed independent visit has no commission action.

## Minutes 14–18 · Record the lease

1. On Blue Heron choose **Mark completed** and **Confirm visit**. If the time has yet to arrive, wait until it starts. In the private window reload Casey’s passport, choose five stars, enter a comment and **Save Post-Tour Feedback**.
2. On the completed Blue Heron visit choose **Record signed lease**. Use unit 203, $1,450 rent, 12 months, today for move-in and the same date next year for lease end. Keep the 75% send rate, $100 bonus, 80% agent split and 45-day payout window.
3. Verify **$1,188 gross** and **$950 agent net**. The ledger rounds the gross to whole dollars first, then rounds the agent share. Choose **Save Deal & Generate Invoice**. Casey should now be marked **Leased** in Clients.

## Minutes 18–20 · Follow up and finish

Open **Invoice** in [Commissions](http://localhost:3100/dashboard/commissions). Check the unit, move-in date, gross and expected payment date. The draft omits the private split and internal notes. Close it without sending. For practice only, advance the status through **Invoice Sent**, **Overdue** and **Paid**, as if 45 days had passed and you collected payment. Check for $950 in paid net on the dashboard. The lead stage can be marked **Converted** separately.

Sign out and close the private window. Stop the server with Ctrl+C. If anything differed, record the step, expected result and actual result. Keep passwords and private links out of screenshots. The 20 minutes are a suggested pace, not a measured usability result.
