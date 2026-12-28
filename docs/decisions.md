# Record a decision

Open **Record decision** to compare spend, reported conversions, qualified leads, wins and net receipts. A recommendation can be to add no spend while the sales window is still open.

## Check the evidence

Read **Why this decision** and **Attribution and limits**. If a row is open, follow its link to **Match sales evidence**. A $100 receipt and a $20 refund contribute $80 net. Matched return measures observed receipts against campaign cost, so an order paid in parts counts only with what was paid. **Still owed** beside it is what is booked and not paid yet. An order that was refunded is left out of it. Margin and incremental lift are separate questions. Reported conversions are [what the ad platform credits to its ads](close.md#what-the-ad-platform-counts-for-itself), not what the ads caused.

Choose **All months by ad** under **Saved comparisons** for the newest 24 months. For older ones set **From** and **To** and choose **Show these months**. Each ad shows how much unassigned money could belong to it. You can [mark a known referral](exports.md#sales-and-payments) so that no ad claims it.

**An incomplete receipt stays out of net.** Trivet checks all rows of that ID for a payment date, signed amount and currency. The campaign shows a dash for net if it has no other counted cash in the spend currency. A dated $0 or a payment offset by a refund still shows $0 counted so far. An order without a receipt ID or payment details stays unpaid.

On $100 of spend, a receipt ID alone or just a payment date leaves both return limits unknown. With $120 and no date, **All months by ad** shows 0.00× to 1.20×. A second ad at 1.10× falls inside that range, so either ad could lead. Once the $120 is confirmed within the cutoff, the first ad shows 1.20×. The earlier comparison cannot establish a $120 gain.

Check **Match sales evidence → Withheld amounts** for the source rows. A receipt with a confirmed campaign leaves the other ads’ returns alone. If its ad is unknown, check the limits for every ad it could belong to. Keep the receipt ID and [revise the sources](revisions.md#revise-sources) when billing confirms the date, signed amount and currency.

A disputed receipt stays out of the counted total. For example, after a $900 payment on $500 of spend, two rows for the same refund say $800 and $900. **Counted so far** shows $900. The customer paid between $0 and $100 after the refund, so the ad returned between 0.00× and 0.20×. An unreadable amount can leave either end unknown. One ad paid back more only if its lowest possible return is above the other’s highest.

Before acting on the comparison, match open refunds to their orders. An unrelated payment can hide a refund in the unresolved total. If a payment could settle more than one order, Trivet leaves the affected balances out of **Still owed**. Check the receipt before following up with the customer.

## Save a recommendation

Choose **Edit decision**. Select **Retain**, **Pause**, **Bounded experiment** or **Collect better data** for each campaign. **Retain** means it goes on as it is, **Pause** that it should stop, **Bounded experiment** that you change it for a while with a limit on the money and an end date, and **Collect better data** that you decide later because too much is unknown. Explain your choices under **Reasons**. For an experiment give its limits and the condition for stopping. Set **Revisit** and select **Save decision**.

The new revision records who made the call. Recording it changes no ads and grants no spending authority. A recommendation to pause a campaign is separate from **Pause agents**.

An agent that records the first decision on an imported month names the imported version in `review.supersedes`. Otherwise both count as current. A later import leaves an imported month alone once somebody has decided on it. If its sales are not finished, decide when they are, or bring the month up to date as [move-in.md](move-in.md) describes.

## Revisit

On the review date, reopen the saved comparison. Check late qualifications, receipts and refunds. [Revise the sources](revisions.md) when new evidence arrives.

Ask your paired manager which calls are due through a specific date, which comparisons lack a review and what changed between two saved IDs. Keep the IDs when revising sources. What a person saves in the browser from a saved comparison replaces the version that counted before it. That one can still be opened. A saved Pause choice does not pause broker delivery.
