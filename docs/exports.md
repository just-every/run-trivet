# Export formats

Use UTF-8, comma separators and double quotes around fields containing commas or line breaks. For one month, each source may contain up to 1,000,000 characters, and the saved comparison up to 1,800,000 bytes. To send many months at once, see [Move in](move-in.md#bring-the-history-in). Honour the company's retention and access rules. Source records stay with the private comparison. Never place a real export in Git.

## Google Ads

Use one campaign per row for the selected month. Keep customer IDs numeric. Use decimal currency units in Cost. The account spend control must come independently from the same account, period and filters.

```csv
Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions
```

A table downloaded from Google Ads as .csv can stay as it is. Its title lines are skipped, `Impr.` is read as Impressions, other columns are ignored and a total row is never added to spend. A file with a Month or Day column can hold many months: see [Move in from another tool](move-in.md).

## Sales and payments

Map the company's CRM associations and billing export to these columns. Supply the interaction cohort through the as-of date, including late payments. Dates use YYYY-MM-DD in the declared time zone. The qualification date must show when the versioned rule was met. Never substitute a current stage for a missing historical date.

```csv
Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
```

Repeat a receipt ID across associated contacts. Give a refund its own receipt ID and a negative amount. Booked is deal value. Amount is the payment or refund in native currency units. Use a documented link from the original click to the account and campaign. A matching campaign label alone cannot support a sale. Do not fill missing IDs from labels.


Use the standard dashed Google account ID or its numeric form consistently. Include all known associations for the outcomes you are comparing, even when an outcome references clicks in two months. Trivet withholds amounts with competing cohorts, missing IDs or conflicting payment evidence and shows their source rows and candidate native amounts. Withheld amounts are separate from cash totals and must not be summed across months. Unrelated columns and their contents are omitted from the comparison CSV. Raw uploads stay in the private installation.
