# Revisions and CSV export

Use **Saved comparisons** to reopen a dated record. The revision switcher marks **Current** for the newest comparison still in use for that account and interaction month. Two saves can have the same sales cutoff. Check the ID, who saved it and the source rows.

## Return after a correction

An **Earlier comparison** keeps the figures and decision from that save. You can trace and export them. Choose **Open current comparison** before editing. If someone saves first while your form is open, Trivet responds **Nothing was saved** (HTTP 409). Follow the same link, check the figures and make your changes again. Trivet does not carry a choice or a row number from the old form into the new comparison.

Suppose Willow and Linden each cost $20. You open **Edit decision** with Willow ahead at $50 (2.50×) after a $70 payment and a $20 refund. A second reviewer uses **Revise sources** to correct refund R1 to $35 and saves with the same sales cutoff.

When Trivet says **Nothing was saved**, choose **Open current comparison**. In **Compare campaigns**, check the refund row. Willow’s net has fallen to $35 (1.75×), below Linden’s $40 (2.00×). Choose **Edit decision** to record a fresh choice. Recording it changes no ads.

## Revise sources

Choose **Revise sources** and update the affected rows and cutoff as needed. Keep the same account and interaction month. Use **Reconcile and save** to create another snapshot. For a late refund, compare the receipt trace and the change in net receipts with the original. If the original file had no payment columns, there is no change to compare: the money is now on record, and what had come in before is unknown. Use **New comparison** for another account or month. It creates an independent record, even if you enter the same month again.

**More** includes **View source exports** and **Change attribution window**. **Remove evidence from a new revision only** removes a source row from the next version. Earlier snapshots retain the evidence. To delete a customer everywhere, follow [See or delete a customer's data](delete-a-person.md).

## Restore a revision

To bring back earlier figures on purpose, open that version and choose **More → Restore a revision → Restore this revision**. Its evidence and decision become current under a new ID. To reverse this, restore the version you just replaced. Check **All months by ad** after either change.

No migration is needed. If an old save already put the wrong figures back, check the original receipt and restore the corrected comparison, then review the decision again. An older Worker such as v0.1.43 can read the same records but still accepts stale edits. If rolling back, drain writes, keep the same store and use it only for reading comparisons. After returning to the updated Worker, reopen the current ID and check the refund before resuming edits.

For an incomplete receipt, reopen the original ID and any correction on the same store. No migration or reimport is needed. On 0.1.49 an earlier receipt with only a date or only an amount can show a false zero and hide another campaign’s return. On 0.1.48 even the limits for a receipt ID alone can be wrong. Avoid using those returns for decisions. Once back on the corrected reader, reopen both IDs and export fresh copies. Check the saved choices and reasons. Report the amount now on record. The earlier incomplete receipt cannot establish a gain.

## Export comparison

Select **Export comparison** on the revision you want. The CSV includes its ID, source dates, cohort status, campaign values, coverage and unresolved amounts. Monetary columns ending in `_micros` use millionths of the currency. The signed difference is account total minus imported spend. A positive value means imported spend is below the total.

See [the comparison CSV](exports.md#the-comparison-csv) for how to read incomplete receipts. The export includes your campaign choices and the reasons you enter. Treat it as private. The original uploads remain in the installation.
