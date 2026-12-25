# Revisions and CSV export

Use **Saved comparisons** to reopen a dated record. The revision switcher groups saves by account and interaction month. Check the sales cutoff, actor and ID before editing.

## Revise sources

Choose **Revise sources** and update the cutoff and affected rows. Use **Reconcile and save** to create another snapshot. Compare the new version with the original. For a late refund, check both the receipt trace and the change in net receipts.

**More** includes **View source exports** and **Change attribution window**. **Restore a revision** saves another copy of the selected snapshot. **Remove evidence from a new revision only** removes a source row from a new revision only. Earlier snapshots retain the evidence. Whatever you save here counts from then on in place of the version before it, so a month never counts twice. To delete a customer everywhere, follow [See or delete a customer's data](delete-a-person.md).

## Export comparison

Select **Export comparison** on the revision you want. The CSV includes its ID, source dates, cohort status, campaign values, coverage and unresolved amounts. Monetary columns ending in `_micros` use millionths of the currency. The signed difference is account total minus imported spend. A positive value means imported spend is below the total.

The export includes your campaign choices and the reasons you enter. Treat it as private. The original uploads remain in the installation.
