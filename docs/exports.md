# Export formats

Use UTF-8, comma separators and double quotes around fields containing commas or line breaks. A file with semicolons between the cells, as a spreadsheet makes it in countries that write 1.234,56, is read too and kept with commas. It is refused if nothing in it shows whether 1,234 is a thousand. For one month, each source may contain up to 1,000,000 characters, and the saved comparison up to 1,800,000 bytes. To send many months at once, see [Move in](move-in.md#bring-the-history-in). Honour the company's retention and access rules. Source records stay with the private comparison. Never place a real export in Git.

## Google Ads

Use one campaign per row for the selected month. Keep customer IDs numeric. Use decimal currency units in Cost. The account spend control must come independently from the same account, period and filters.

```csv
Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions
```

A table downloaded from Google Ads as .csv can stay as it is. Its title lines are skipped, `Impr.` is read as Impressions, other columns are ignored and a total row is never added to spend. A file with a Month or Day column can hold many months: see [Move in from another tool](move-in.md).

## Meta Ads Manager

A campaign table exported as .csv can stay as it is, by month or by day. It needs these columns. Others are ignored.

| Meta's column | Read as |
| --- | --- |
| Campaign name, Campaign ID | Campaign, Campaign ID |
| Amount spent (USD) | Cost, in the currency named in the heading |
| Link clicks, Impressions | Clicks, Impressions |
| Results | Conversions. Meta counts a different thing for each kind of campaign, so they are kept per campaign and never added up. They are [what Meta credits to its ads](close.md#what-the-ad-platform-counts-for-itself), not what the ads caused. |
| Reporting starts, Reporting ends | One day, or one whole calendar month. Rows for two weeks or part of a closed month are refused, because they cannot be put in a month safely. |

The account ID can be given with or without `act_`. Meta's help pages name these figures and the time breakdown but publish no sample file or column order, so compare the headings of your own export first.

Use no other breakdown than time. With age, device, placement, ad set or ad, Meta writes several rows for one campaign and month. Trivet does not guess whether they add up, leaves the spend of that campaign out and says so.

A campaign ID has up to 18 digits. A spreadsheet that opens the file as numbers keeps 15 and fills up with zeros, and the last digits are then lost. Take IDs from the file that Meta made, never from one that was opened and saved. An import refuses a campaign report in which one number of that kind stands for two names in a month, or twice for the same days. Two campaigns with the same name cannot be told apart that way.

## Sales and payments

Put your leads, deals and payments under these columns. Include everyone who first came in during the month, with their payments and refunds up to the day you took the list, late ones too. Dates use YYYY-MM-DD in the declared time zone. The qualification date must show when the versioned rule was met. Never substitute a current stage for a missing historical date.

```csv
Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
```

Filled in, with invented records:

```csv
Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
A1,D1,P1,G1,321,7123456789,2026-11-03,2026-11-19,2026-11-30,2026-12-01,100,100,USD
A2,D1,P1,G2,321,7123456789,2026-11-03,2026-11-19,2026-11-30,2026-12-01,100,100,USD
A1,D1,R1,G1,321,7123456789,2026-11-03,2026-11-19,2026-11-30,2026-12-02,100,-20,USD
A6,D5,P3,G6,,7123456789,2026-11-24,2026-11-25,2026-11-28,2026-12-02,180,180,USD
```

A1 and A2 share the deal D1 and the payment P1. It counts once, and the refund R1 leaves $80. Nobody knows the campaign of A6, so the $180 stays unresolved.

Repeat a receipt ID across associated contacts. Give a refund its own receipt ID and a negative amount, on one row for one of the contacts. Repeated for a second contact it still counts once, but that row stays listed as open. A cancelled order still counts as won, and its refund takes the money back out. Say so when you report orders. Booked is deal value. Amount is the payment or refund in native currency units. Put your own Account ID on every row of your own sales, also when nobody knows which ad brought them. Money on a row without one is withheld from every total. With the account and no campaign link, a dated payment can still count as received. Its ad stays unknown. Leave Campaign ID blank when nobody knows the ad, and write `none` when the customer is known to have come without one, such as on a recommendation. A blank keeps the question open for every ad of that month, and `none` closes it. Use a documented link from the original click to the account and campaign. A matching campaign label alone cannot support a sale. Do not fill missing IDs from labels.

A receipt’s Payment date and Amount can be on different rows with the same Receipt ID. If a date, amount or currency is missing or unreadable, check the billing record. Keep the ID when you fill in the date and signed amount. Never use Booked or a guessed zero to fill the gap.

**When a customer comes back**, use a different Deal ID for each job. Use the same Deal ID on the deposit, late balance and refund, with a separate Receipt ID for each movement. If the receipt and its deal are on different rows, repeat the Receipt ID on the row linking them. A contact on a payment can supply the link to the deal. Use the original Interaction date even if payment arrived months later. An inquiry after the sale cannot explain it or earn an earlier qualification.

When a payment names only a customer and inquiry day, Trivet can credit the ad if every job that day names the same one. If they disagree or one has no source, add the actual Deal ID from billing. Until then, a refund may leave the monthly return and net coverage blank. A payment can be credited to the right ad even while the particular balance it settled is unknown.

Use the standard dashed Google account ID or its numeric form consistently. Include all known associations for the outcomes you are comparing, even when an outcome references clicks in two months. A customer who wrote in two months is one qualified lead, in the month of the first inquiry that met the rule in time. An order or payment belongs to the inquiry whose date stands on its row, so give each order and payment row the Interaction date of the inquiry that led to it. Trivet withholds amounts with competing cohorts, missing IDs or conflicting payment evidence and shows their source rows and candidate native amounts. Withheld amounts are separate from cash totals and must not be summed across months. Unrelated columns and their contents are omitted from the comparison CSV. Raw uploads stay in the private installation.

## The comparison CSV

**Export comparison** saves the month, the decision and the open amounts as one file. Columns that end in `_micros` count millionths of the currency: 725000000 is $725.00. `google_conversions` holds the conversions the ad platform reported, also for a Meta month. An empty figure is unknown, for example because the sales file has no column for it. A 0 was counted. Never fill in an empty cell with 0.

A receipt missing a valid payment date or a usable amount in its native currency appears as a `withheld_value` with its source rows and `campaign_id` when known. An undated amount in that row’s `unresolved_net_micros` is a possibility. Never add it to cash. The affected campaign’s `matched_return_on_spend` and the month’s `net_coverage` are blank. Read `matched_net_micros` as counted so far. A blank means unknown and a zero can be a dated zero or a payment offset by a refund.
