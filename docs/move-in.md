# Move in from another tool

Keep the original reporting period, IDs and export dates. If an agency controls a report, ask for that report and the filters used to produce it. Keep the original system available until the figures agree.

## From a spreadsheet or an ad account

1. Choose one closed Google Ads month. Get the account total independently of the campaign rows.
2. Map the column names to the [export formats](exports.md). Preserve paused and removed campaigns, repeated receipt IDs and negative refunds.
3. Open **New comparison**, load both files and [check the tie-out](close.md#tie-to-account-total). Compare wins, matched cash and unresolved amounts with your source records.
4. Use **Export comparison** and keep the saved ID. Repeat for each month.

## Import handover

For campaign inventory, ask your authorised agent to check accounts, assets, rules, dependencies and open work. The agent uses `trivet.transfer.ingest` with `transfer:import` for import or restore. Restore needs an empty destination. The calling integration keeps the returned state. This step neither populates **Saved comparisons** nor activates ads.

For a monthly comparison, use the two CSV files above. Keep secrets and customer details out of handover notes. Verify the totals and missing permissions before retiring the former tool.
