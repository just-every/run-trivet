# Changes

## 0.1.52 · 2026-12-30

**See which money only follows a buyer's first order.** A later payment without a label joins the line of its first order. `trivet.results.read` now says how much of a line that is: `inheritedPayments` counts those payments, and `keptInherited` in each `money` row is their part of `kept`. Take it off `kept` before you call a campaign the winner. An example with invented orders: campaign A brought $25 in January and B brought $80. A buyer whose December order came from A bought again for $100 after a refund, without a label. A showed $125 against $80. Now A also shows that $100 of it is inherited.

Up to 0.1.51 that money looked like money the campaign's own label had brought in, so an old campaign could lead on a repeat purchase. Totals, buyers and cost per buyer were right and stay the same.

**Read the same days again if you compared campaigns on these lines.** Advice already given on them is not repaired, and saved comparisons keep their own files. If a buyer came back on another label, [send that payment again with it](docs/results.md#get-the-label-onto-the-order). The money then moves to that line. A payment that came with a wrong label still cannot be given another one. Lines are still listed by number of paid orders, inherited ones included, so the first line is not the winner.

**Connect Claude Code without the key in the command.** The block on `/agents/keys` now asks for the key at a hidden prompt. Run the whole block in interactive Bash or zsh, wait for **Paste key (hidden)**, then copy **Key** and paste it there. [Each key gets its own connection name](docs/connect-agent.md#make-a-key-for-your-own-agent). Keys and connections you already have go on working. Right after you make a key, the list below it still shows the old state until you choose **I have saved it**.

No migration, new permission or reimport from 0.1.51. [Update and return](OPERATIONS.md#trivet-0152) keep all work on the same store. On signed 0.1.51 the two new figures disappear and the command holds the key again.

## 0.1.51 · 2026-12-29

**Count the orders beyond the first 200 labels.** In `trivet.results.read`, add `omittedOrders.money` to the displayed lines once per currency. With $2,000 visible, a $10 order on label 201 brings the labelled total to $2,010. A full refund takes it to $2,000. Correcting that refund to $4 leaves $2,006. A separate $7.25 without a label stays in `unknownSource`. Its examples already count in that subtotal. Check `gaps` before comparing totals. Missing evidence stays unknown.

**Check a repeated refund in Match sales evidence.** A copy that matches a counted receipt and has no other finding points to the row that counted it. The copy leaves the open list. Three $99 payments less $99 and $19 still leave $179 when the $19 row repeats. A separate $23 refund with its own ID leaves $156. Conflicting payment dates or amounts still need review.

Check the original files against billing. Missing contact or deal details can leave a repeat open. A changed inquiry day in the same month can still look like a copy. Never replay a payment or refund to correct a report.

No migration, new permission or reimport from 0.1.50. [Update and return](OPERATIONS.md#trivet-0151) keep later work on the same store. Signed 0.1.50 omits the extra subtotal and can warn about an already counted row again.

## 0.1.50 · 2026-12-28

An ad with an incomplete receipt can now be distinguished from one with a measured zero. On $100 of spend, an undated $120 receipt used to show $0 received. The monthly comparison also hid the return of a second ad with complete receipts.

**Wait to choose between the ads.** If the second ad returned 1.10×, either ad could lead. The first now shows a dash for net and **All months by ad** shows 0.00× to 1.20×. Confirm the $120 payment within the cutoff and the first ad leads on matched return, 1.20× to 1.10×. A correction to an unknown amount establishes no gain. These figures do not measure profit or how many sales an ad caused.

- An undated $120 refund on the same spend gives a range of −1.20× to 0.00×. A missing amount or currency leaves both limits unknown. Counted money stays visible, including a dated zero and a payment offset by a refund.
- A confirmed campaign keeps the uncertainty with that ad. If the inquiry came after the sale, its ad cannot explain the order. The limits include the possible payment for every eligible ad. A known referral affects none.
- Existing comparisons use their own saved files. IDs, source files and recorded choices stay in place. Reopen them and export fresh CSVs. Columns keep their positions. The affected campaign’s net is blank when no cash was measured. A withheld amount is a possibility only.

Checked locally with fictional files, including an upgrade from 0.1.49, a return and a second upgrade on the same store. No new migration, setting or permission. [Update and undo](OPERATIONS.md#trivet-0150) explain how to go back to signed 0.1.49 while keeping migration 0038. The earlier reader can show false zeros again.

## 0.1.49 · 2026-12-28

A receipt that nobody finished no longer looks like an ad that earned nothing. If a sales file gave a receipt an ID but neither a payment date nor an amount, 0.1.48 showed that ad with $0.00 received and a return of 0.00×, and **All months by ad** said that nothing more could come. Now the return is unknown until billing supplies the figure, which could be a payment or a refund.

- **Unknown on every surface.** The page shows —, the comparison CSV leaves the return empty and an agent gets `null` for the return and both of its limits. `pendingReceipts: true` marks the month. The page names the row to check.
- **Counted money stays.** A separate $25 payment still shows as $25.00 counted so far. So does a dated $0 or a refund. Only the return is open.
- **Only the ad it belongs to.** The other ads keep their returns. If nobody knows the ad, every ad it could belong to is open. A customer who came without an ad (`none`) leaves all ads alone.
- **A real zero stays zero.** A dated receipt of $0 is still a measured zero, and an order without a receipt ID is still unpaid, with its balance under what is owed.
- **A zero beside another currency.** If an ad has a counted $0 and its customers also paid in another currency, the $0 is now shown. The return stays unknown, as before.

Saved comparisons are read again with this rule and are not rewritten. IDs, files and recorded choices stay as they are. The advice on a comparison that nobody decided on can change to checking the missing receipt. When the same receipt later gets its date and amount, that is no gain, because the amount before was unknown.

Limits: a receipt with a date but no amount, or an amount but no date, reads as in 0.1.48. Its net can show $0.00 while the return is withheld, so check **Withheld amounts**. Nothing here ranks ads or shows that an ad caused a sale.

No new migration, setting or scope. Checked with invented records on local databases that went from 0.1.40 and 0.1.48 to this version, back to 0.1.48 and forward again, never with a real ad account or payment provider. [Updating from 0.1.48 and going back](OPERATIONS.md#trivet-0149) has the steps.

## 0.1.48 · 2026-12-27

Money that nobody measured no longer looks like a gain. A sales file without payment columns, saved with 0.1.40, could read as $0 received in 0.1.47. When a later file brought a $120 payment, the comparison of the two said +$120. Now the start is unknown and there is no change to report. The $120 still counts as received.

- **Unknown start, no change.** This also holds for a receipt that has an ID but neither a date nor an amount. Only the campaign it belongs to loses its change. If nobody knows the campaign, no campaign of that month shows a change in cash. A recorded $0 and every measured payment still give one.
- **A missing column is not a zero.** If a sales file has no column for qualified dates, won dates or booked value, the page shows —, the CSV leaves the cell empty and an agent gets `null`. Before, all three said 0. A 0 now means that the file has the column and nobody reached that stage.
- **Past months from another tool.** `trivet.history.preview` now marks a month whose file has no payments with `noPayments`, also in `was`, the figures saved before. The CSV no longer exports a 0 as the received total of such a month.
- **The same files again.** A month that 0.1.40 saved with sales rows but no payments keeps its ID when the unchanged files are sent again. 0.1.47 made a new version of it.

Saved comparisons are not rewritten. They only read differently, so look again at any gain you reported from such a month.

One limit stays. In a single month, a receipt with neither a date nor an amount still counts as nothing received: on the page, in the CSV line of its campaign and in **All months by ad**. Complete it or take it out before you compare ads there. Nothing here ranks ads or shows that an ad caused a sale.

No new migration, setting or scope. Checked with invented records on one local database that went from 0.1.40 through 0.1.47 to this version, back to 0.1.47 and forward again, never with a real ad account or payment provider. [Updating from 0.1.47 and going back](OPERATIONS.md#trivet-0148) has the steps.

## 0.1.47 · 2026-12-27

An editor who comes back to a handover can now see which page note belongs to the first capture and which to a later check. In 0.1.46 the replay showed only the original note, so two later pages with different words printed the same result.

[Hand over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) now shows both, side by side, for every pair:

- **Saved and checked stay apart.** `page` and `note` are the original capture. `checkedPage` and `checkedNote` are the read at the named `checkpoint`. Each page keeps its own requested and resolved address, revision, reference and time, even when the words repeat.
- **Each later visit gets its own file.** `pairs.json` stays as it is. Set `visit` to the new file to read it, or run `unset visit` to replay the original seven rows.
- **Missing evidence stays unknown.** A capture without its words has a null note. A pair with no later capture says `destination_unobserved`. Nothing is filled in from the original or from a neighbouring pair.
- **Conflicts stay open.** Captures with the same time that disagree are still both shown, and a person decides.

An empty list of findings does not mean that the words of the page stayed the same. Compare the two notes yourself.

Only the guide changes. The program is the same as 0.1.46, and there is no new migration, setting or scope. Handovers made with 0.1.45 or 0.1.46 open as they are. The commands were replayed with invented records in Bash and Dash, never with a real ad, page or company. [Updating from 0.1.46 and going back](OPERATIONS.md#trivet-0147) has the steps.

## 0.1.46 · 2026-12-27

The next editor can now open a handover with the path that the guide prints. In 0.1.45 the first command of [Hand over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) printed the path of the file `pairs.json`, while the second command needs the folder it is in. Anyone who used the printed path got `ENOTDIR` and saw none of the notes.

- **The guide prints the folder.** In a fresh shell return to the checkout root and set `desk` to that path in quotes. A path with spaces works too.
- **Getting started** now leads to the exercise. Open `docs/creative.md` in your checkout. The exercise uses invented records.

If you made a file with 0.1.45, keep its folder and the original JSON, and set `desk` to the folder without `/pairs.json`. Nothing has to be written again.

What the handover says is unchanged. It keeps the original notes, both revisions, the exact addresses and the separate times for the ad, the page capture and the filing. Two captures with the same time stay in conflict, and a person decides.

Only the guide changes. The program is the same as 0.1.45, and there is no new migration, setting or scope. The two commands were replayed with invented records in Bash and Dash, also with a space in the path, never with a real ad, page or company. [Updating from 0.1.45 and going back](OPERATIONS.md#trivet-0146) has the steps.

## 0.1.45 · 2026-12-27

Two notes about the same page can disagree. One says "One bookplate inside the cover", the other "Two bookplates on the endpapers", and both were taken at 09:42. The guide for ads that are only text now shows an agent how to hand both to the next person, without choosing one.

[Hand over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) has a new worked example with invented records. For every pair the handover carries the exact address, the revision of the ad and of the page, the original note, and three separate times: when the ad was seen, when the page was captured and when the pair was filed.

- **Two captures with the same time** stay in conflict. The order in which they are listed decides nothing. A later capture has no single predecessor then, so its empty list of changes does not mean that the page stayed the same.
- **A capture filed late** keeps the time at which it was taken.
- **A matching offer label** such as "keep proof" only says that the label was listed. It does not show that the page supports the words of the ad. A person reads the notes and decides. Without a note the claim stays unverified.

Only the guide changes. The program checks and stores the same as 0.1.44, and there is no new migration, setting or scope. Trivet stores neither the evidence file nor the notes, so keep both yourself. The example was replayed with invented records, never with a real ad, page or company. [Updating from 0.1.44 and going back](OPERATIONS.md#trivet-0145) has the steps, also for a file saved with the 0.1.44 example.

## 0.1.44 · 2026-12-27

A decision saved from an old browser tab can no longer undo a newer correction. Before, one person could correct a refund from $20 to $35 while another still had the month open with $50 kept. When the second person saved a decision, the $50 came back without a word, also after both had used the same sales cutoff.

Trivet now checks which version you reviewed at the moment it saves. If somebody saved first, it says **Nothing was saved** and leads to the current comparison. Check the figures there and decide again. An agent that replaces a version which is no longer current gets `revision_conflict`, and nothing changes.

A replaced comparison opens as **Earlier comparison**. You can read, trace and export it. To bring its figures back on purpose, use **Restore this revision**. To undo that, restore the version you just replaced. **Revise sources** now stays with the same account and month. Use **New comparison** for another one.

For ads that are only text, an agent can now hand over which words went with which page. `destination.check` puts dated page captures in the order they were taken, also when one was filed late. A late capture of the old page no longer passes as a check of the current offer. You keep the evidence file, because Trivet does not store it.

This version does not repair a month in which an old tab already put wrong figures back. Compare its versions with the original receipts and restore the right one. No new migration, setting or scope. Checked with invented records on a local database, including a return to 0.1.43, never with a real ad account or payment provider. [Updating from 0.1.43 and going back](OPERATIONS.md#trivet-0144) has the steps.

## 0.1.43 · 2026-12-27

A refund that was reported too high can now be put right. Before, the order feed kept the highest refund total it had ever received. A $50 refund corrected to $20 stayed at $50, and **Results** showed that line $30 too low.

The system that sends your orders can now number its refund totals with `refundRevision`. The highest number stands, also when the new total is lower or zero. The old $50 arriving late no longer brings the mistake back. An older number, a total without a number, or another total under the same number is refused and changes nothing. A feed that sends no numbers works as before.

After the first numbered refund on a payment, number every later change to that payment, real further refunds included. An unnumbered one is refused.

A saved comparison keeps the figures it was saved with. After a correction, save a new one from the corrected receipts in its place. Trivet does not correct commission, so check that separately where you record it. Do not rank ads against each other while a refund that could change their order is still uncertain.

There is one migration, `0038_refund_revision.sql`, and no new setting or scope. It keeps a corrected total safe from old messages also after a return to 0.1.42. Checked with invented orders on a local database, through the update, the way back and the update again, never with a real payment provider or a real deployment. [Updating from 0.1.42 and going back](OPERATIONS.md#trivet-0143) has the steps.

## 0.1.42 · 2026-12-27

A returning customer can ask about a different job before paying for the first. Trivet now checks the receipt, deal and original inquiry before giving an ad credit. The first job keeps its late payment or refund. An earlier qualification stays with the inquiry that earned it. When several jobs on the same day all name the same ad, a payment or refund for that customer and day can count for the ad even if it names no job.

**All months by ad** shows what was counted and how far a disputed amount can change it. On $500 of spend, a $900 payment and a refund recorded as both $800 and $900 leave a return between 0.00× and 0.20×. An open refund can also leave the monthly return and coverage unavailable. Check which order was paid before following up on a balance.

**Results** keeps the visits and requests it can read from a partial analytics breakdown. Missing counts stay unknown until the corresponding breakdown is complete.

**Destination checks** hold an ad back when its landing address carries a required tracking label twice, even with the same value both times. A page that expects one value can drop the label, and the inquiry then arrives without its campaign. The finding is `tracking_duplicate` and names the label. Remove the extra copy and check again. Missing and conflicting labels keep their own findings, and other repeated parameters are allowed.

Checked with invented files on a local database, including an update and a return to the previous program, and with simulated analytics replies and landing addresses. No new migration, setting or scope. [Updating from 0.1.41 and going back](OPERATIONS.md#trivet-0142) explains how to compare the same files again without replacing a decision.

## 0.1.41 · 2026-12-25

**All months by ad**, the first link under **Saved comparisons**, adds up what each ad cost and brought over the saved months: spend, qualified inquiries, orders, money received, what customers still owe, and the return with and without it. Beside each ad stands what in its months and the month after names no ad and can be its own, so that an ad is not read as worth nothing. An agent gets the same table from `trivet.decision.list` with `from` and `to`.

The sales file can now say that a customer came without an ad: write `none` as Campaign ID. A blank one still means that nobody knows. An order that comes after its ad has ended counts for that ad. Money in another currency than the ads is shown beside the sum and is in no return.

A customer who asked in two months counts once, in the month of the first inquiry that met the rule. Before, they counted in neither. An ad whose inquiries all came to nothing shows 0 instead of a dash, and a customer who was lost is no longer listed as an open row.

Sending the same files every week is safer. A month whose figures did not change gets no new version. A month gets one when a payment falls due or its time is over. A month that somebody decided on stays as it is, and the agent hears that newer figures exist. Files separated by semicolons are read. Trivet skips the row in which Meta adds up all campaigns, refuses campaign IDs that a spreadsheet has shortened, and names the rows it cannot use.

Deleting a customer now also takes payments that name only their job, receipt or click number, and later files with such a payment are recognised. A short number that is a count or a score no longer deletes a payment of somebody else. The page that asks for a yes shows the days on which the customer first wrote and ordered.

**Budget drafts** shows what is left of the month's limit. `trivet.history.export` hands out the budgets with the months, if the access has `budgets:read`. An imported month says what its files show, with the amount, instead of giving an order. The decision form says what its four choices mean.

Deleting a customer could break what the agent reads. Since 0.1.34, the first version that deletes, Trivet erased the request that had waited for a yes and left its events. After that `trivet.events.list` answered `execution_failed` on every call, so the agent heard of no answer to a request any more. It happened when the stored answer of such a request named the customer: a monthly decision, or an import with the customer in its notes. The figures and the deletion itself were right, and **Agents** went on working. A deletion now takes everything the agent's record holds about such a call together: the stored answer, the request with its yes or no, its entries in the record of work and its events. The update also brings the events back where an earlier version has already deleted somebody, without another deletion.

What is still open: a payment without a name of a customer who was deleted before this version is not recognised. The guide on deleting a customer has the steps if you still have a backup from before that deletion. A budget has no place for a planned change of an ad. A month that somebody decided on is not brought up to date by an import. A month in which no ad ran is not saved, so its orders count for no ad until the campaign report has a row for it. The import now names those rows and their money. All of this was tried with invented companies and files on a local database, never with a real Meta or Google account and never on a real deployment.

There is one migration, `0037_erased_events.sql`, and no new setting and no new scope. It adds two triggers and no table, and changes only events of requests that are already erased. Run twice, it changes nothing more. A backup made before the update can be restored into this version, and its events are repaired too.

From 0.1.40 there is nothing to decide first. Refresh `tools/list`. Answer waiting requests before the update: one to delete a customer, to save a budget that buys nothing new but names money spent elsewhere, or to save months that Trivet now counts differently closes on a later yes, nothing runs, and the agent asks again. The next weekly import with `update` can give a new version once to months that 0.1.40 counted differently, such as those of customers who asked twice. From an older version, read Trivet 0.1.38 in OPERATIONS.md and the ones before it first, and apply every missing migration through 0037 before the new Worker. For undo, deploy signed 0.1.40 with the file of migration 0037 on the same stores and bindings, and never remove the migration: both versions have the same tables, and with it the events stay readable on 0.1.40 as well, also after another deletion. On 0.1.40, leave the Campaign ID blank instead of `none`. Trivet 0.1.41 in OPERATIONS.md has the steps.

## 0.1.40 · 2026-12-23

An owner or an administrator can now stop an ad alone, with one press and without an agent. **Campaigns** shows what each ad says and has **Stop this ad** beside every ad that can still run. The page Trivet opens with says which ads can run and cost money now, and leads there. **Agents** lists them under the pause button, because pausing agents does not stop an ad.

Trivet says "stopped" only when the ad network says so. Until then the page says that the ad may still be running, what it can still cost, how to find it at the ad company and what to tell that company. Trivet sends the stop again every hour, also while agents are paused, and writes to whoever pressed if mail is set up. If the network later takes its answer back, the page says so and Trivet stops the ad again.

An agent cannot undo such a stop. It cannot change or resume the ad, and it cannot buy a copy of it on its own. A copy has the same campaign tag, the same name, or the same words for the same page. Whoever stopped the ad can allow a copy, and so can the owner.

A request to buy or extend an ad whose last day is over now ends by itself, and the owner gets a mail if mail is set up. An agent can take back its own request while it waits. Amounts on Campaigns are rounded to two decimals, and an amount that is not known is still shown as not known.

The stop was tried with a simulated ad network, not yet with a real one. It reaches ads that were bought through Trivet's present network connection. Ads you bought at Google, Meta, Microsoft or another network directly are not listed here, so stop those there. The hourly tries need a running Trivet.

There is no migration, no new setting and no new scope.

From 0.1.39 there is nothing to decide first. Waiting requests stay good, with two exceptions. A request to buy or extend an ad ends once the last day of the ad is over. A request to buy an ad that a person stops while it waits has to be asked again. Refresh `tools/list`, because `trivet.campaign.apply` has the new op `take_back` with the field `request`. Other calls work as before. From an older version, read Trivet 0.1.38 in OPERATIONS.md and the ones before it first, and apply every missing migration through 0036 before the new Worker. For undo, first make sure that every stop is confirmed, then deploy signed 0.1.39 on the same stores and bindings: 0.1.39 does not send an open stop again. Trivet 0.1.40 in OPERATIONS.md has the steps.

## 0.1.39 · 2026-12-23

The tool itself works as it did in 0.1.38. What is new is the public page, the guides and the README, which now promise only what Trivet does.

The page says for Google Ads, Meta Ads, Microsoft Ads and an ad broker what works: spend from a file, fetching the spend, pausing and buying. Buying needs an ad broker that speaks Trivet's interface, and none comes with Trivet. A campaign that no sales record matches shows a dash, as in the tool, and never a zero. The example shows the advice, the choices and the reasons that the tool shows for the same files. The page also says what the page for your yes tells you, what happens to a purchase whose answer was lost, and which steps need an agent of your own. The guide to the two files has a filled-in example now, and says to write a refund on one row only, so that no row stays open for it.

One figure is put right. The notes of 0.1.38 name a sales file with up to 400,000 rows. That holds for rows with next to nothing in them. With the columns filled in, about 40,000 rows go in with one call, because the three files together can hold 4,000,000 characters. The guide on moving in says so now.

There is no migration, no new setting and no new scope. Waiting requests stay good.

From 0.1.38 there is nothing to decide first and nothing to ask again. From an older version, read Trivet 0.1.38 in OPERATIONS.md and the ones before it first, and apply every missing migration through 0036 before the new Worker. The tools are the same, so `tools/list` needs no refresh. For undo, deploy signed 0.1.38 on the same stores and bindings. Both have the same tables, and nothing closes in either direction.

## 0.1.38 · 2026-12-23

The page on which you say yes to an ad now says in plain words what a yes does: whether the ads run, until when, and up to which amount they can spend. A whole amount stands there once, as you would write it, and stays on the page after you decided. The limit for the month is the one recorded in the ad's own currency, for the month in which the ad starts. A higher cap that lets an ended campaign run again counts all it can spend from then on. A yes after the start date says that the ad network may start late or refuse. Once the end date is over, an old yes buys nothing.

The Campaigns page says when a purchase may or may not have been made, and which part of the most your ads can cost belongs to such purchases. A purchase closed as lost counts again as soon as the network names it, also in an answer that Trivet cannot use. Trivet then says that you have to stop it at the network itself. A purchase that the network named once can no longer be closed as lost. A decision on a campaign names the finished days whose cost the network has not reported. Money promised for a coming month can be saved with the day on which you knew it.

A sales file with up to 400,000 rows goes in with one call. Updating an import and deleting a customer work on long histories too. A month that is too large for one comparison is named before anything is saved, with what to do. Very long lists in an answer are cut and say how many rows they leave out. The totals still count all rows. An import that stops halfway counts nowhere.

If Trivet is linked to a Business, you decide on Agents, under Records coming in, whether agents may bring records in. It is on until you turn it off. If Trivet can send you mail, a new key for your own agent needs a sign-in with a mailed link or an Open from the Business in the last 10 minutes. Keys you already made go on working. One agent can leave at most 200 requests waiting for you. An older backup is no longer restored beside a newer one that holds a deletion, a Stop, a refusal or a closed purchase which the older one does not know. Restore the newer one alone.

Before the update, make a backup and answer waiting requests. An ad request, a budget that names money spent elsewhere, an import of past months or its undo, and a monthly decision that wait during the update answer `approval_evidence_changed` afterwards. Nothing runs then, and the agent asks again. The update adds one table with migration 0036 and uses rer 0.2.282. The new setting `RER_IMPORT_DOOR` is optional, and there is no new scope. If you closed a purchase as lost on 0.1.37, look at Campaigns an hour after the update. If the network knows it, its cap counts again and less is left for the month.

Decide first whether agents of a Business may bring records in, and set Records coming in on Agents. Answer or ask again what waits: every `trivet.campaign.apply`, a budget with `outside`, imports of past months, their undo and monthly decisions. Apply `0036_staged_comparisons.sql` before the new Worker, because imports and deletions need it. Refresh tools/list, then read Trivet 0.1.38 in OPERATIONS.md. Different on purpose: `imports_closed` means that the owner turned records off, so do not retry. `too_many_waiting` means that the owner has to answer first. Lists of rows can end with `moreRows` or `moreWithheld`. `commitments` adds `unconfirmedPurchases` and `unconfirmedCapMicros`. Answers with words from outside the company carry `_notice`. For undo, answer what waits on 0.1.38, then deploy signed 0.1.37 with the unchanged migration 0036 added, on the same stores and bindings. There the same kinds of requests close in the same way, Records coming in has no effect, and only smaller sales files go in.

## 0.1.37 · 2026-12-23

An agent asks once and gets one line for each advert or letter: money spent, visits, requests, paid orders, money back and what one buyer cost. Nobody copies an order. Spend comes from the ad network, or from saved months for a campaign bought elsewhere. Visits and requests come from a Plausible or Vane stats address that you connect. Paid orders come from a payment tool that posts them, signed, to Trivet. That is Nectar from v0.1.44, which is not out yet, or any payment tool that posts as docs/results.md says. Without one, the line shows spend, visits and requests, and orders as unknown. Unknown is never shown as zero. Trivet keeps no name, address or raw order number of a buyer. A paid order without a known source is listed with its date, amount and a reference, so that it can be looked up in the payment tool.

You can now let the agent on your own computer in without a Business account and without mail. Sign in as the owner, open `/agents/keys`, choose Look only or Look and work, and copy the line shown into your agent. This also works with a copy of Trivet on your own computer. A new campaign and a higher cap still wait for your yes until you change the policy. Under these first rules an agent can start a paused ad again without your press, inside the cap you approved before. If you do not want that, set Running services to Ask first. Each key can be stopped alone and ends on its day. If Trivet is linked to a Business, opening Trivet from there now shows that it is you, so a yes needs no mail.

An ad order whose answer was lost can now be closed. Trivet looks for it every hour. After a day of lookups that found nothing, you press Close as lost on the Campaigns page, or your agent closes it. Its cap then no longer counts and its cost stays unknown. Trivet goes on looking and never buys it again by itself. If the order turns up, its cap counts again at once and you are told, on the page and by one mail if mail is set up. The page on which you approve a purchase now shows the recorded limit for the month, what is already committed and what a yes would leave, or says not recorded. For a longer run or a higher cap it shows the last read spend with its time.

Before the update, make a backup. It adds three tables with migrations 0033, 0034 and 0035 and uses rer 0.2.281. Waiting requests, people and access from a Business go on as before. If Trivet is linked to a Business, everyone who was signed in before signs in once more before the next yes: the owner by opening Trivet from there, anyone by a link by mail. What one buyer cost shows once orders have arrived for the whole window, so start with a window from the day after you connect them. There is no new scope, and all new settings are optional. No money fault is known from this changelog or the docs.

Refresh tools/list, then read docs/results.md, docs/connect-agent.md and Trivet 0.1.37 in OPERATIONS.md. New tool: `trivet.results.read` (`campaigns:read`). To connect orders, save the payment tool's `whsec_` secret as `TRIVET_ORDERS_KEY` and let it post to `/api/orders`. To connect visits, save `TRIVET_VISITS_URL`, `TRIVET_VISITS_SITE`, `TRIVET_VISITS_KEY` and, for requests, `TRIVET_VISITS_GOAL`. Different on purpose: a report that was held for a yes answers `approval_evidence_changed` if a row was added or is gone when the agent collects it, so ask again without `requestState`. Collect reports approved on 0.1.36 before the update, or ask again. A yes from a session of before the update can answer `person_proof_required` on an installation linked to a Business. The 0.1.36 rule for a later end date, the 0.1.35 rules for updates of past months, the 0.1.34 rules for backups and deletions and the 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. New in `trivet.campaign.apply`: op `close` with `id` for a purchase whose answer was lost, after a day of empty lookups. If `trivet.campaign.read` returns `foundAgain`, tell the owner first of all. For undo, answer ad requests asked on 0.1.37 first, then deploy signed 0.1.36 with the unchanged migrations 0033, 0034 and 0035 added, on the same stores and bindings. There a purchase, a higher cap or a later end date asked on 0.1.37 ends as `approval_evidence_changed`, a closed purchase counts its full cap again, `/api/orders` answers 404 and own keys answer 401. Both work again after the return, and the payment tool then sends again what it gave up on.

## 0.1.36 · 2026-12-23

When an agent asks for a yes, the page now says what the yes does to the records. A monthly decision and an import of past months show the spend in the campaign rows beside the account total, the sales rows behind it, how many were qualified and won, and the money received less refunds in each currency. An update of past months shows every changed month before and after. Taking an import back shows the figures that go and those that count again. An import names the months that stay as they are and adds up only those it saves. A budget revision says which outside money and which limit it replaces or drops, a deletion says which records and typed reasons change, and a campaign decision counts only the inquiries that belong to that campaign and its window. A figure that is not known is called unknown or not counted, never zero.

An ended campaign can start again by a later end date only with the authority that a resume needs, also when only the ad network says that it has ended. The page says that its ads run again. When a broker at your own address answers a purchase with a timeout, the purchase stays unconfirmed and counted until it is read back, and is no longer told as a refusal. One campaign at the network belongs to one campaign here. A campaign whose landing page happens to share an ordinary path with the broker can be read. Names and labels from files and networks are written out in advice so that every character can be seen. A saved comparison opens as text in spreadsheets that split at commas, semicolons or tabs, and an export of past months says how many cells a spreadsheet can take for formulas. An export, an import and a look back over two years need less memory, and what is too large is refused with what to do instead.

Every company should update. Before that, make a backup and answer waiting requests: a monthly decision, a past-month import, update or undo, a deletion, a budget revision, a campaign decision with inquiries from other sources or days, a pause of a Google campaign and a later end date for an ended campaign can answer `approval_evidence_changed` afterwards. Nothing runs then, and the agent asks again. There is no migration, new setting or new scope. No money fault is known from this changelog or the docs.

Refresh tools/list, then read Trivet 0.1.36 in OPERATIONS.md, and Change, pause, resume and stop in docs/campaigns.md. Decide first whether your policy lets an agent start ads alone: hold `live` if a person must say yes to that, because a later end date for an ended campaign is now `live` like `resume`. Different on purpose: such a change answers `campaign_unconfirmed` when the campaign ends, or the network first reports the end, only at that moment, so read the ID and send it again. A broker's note over 4,000 characters is saved as withheld. HTTP 408 from a broker is `unknown` and not `network_refused`. A new purchase stays unconfirmed when the broker names a campaign that is already recorded here. `trivet.history.export` adds `formulaCells`. `trivet.person.delete` can answer `search_too_large` for a deletions list with very many lengths of name: send it in parts. A sales file over 400,000 rows is refused. Exported comparison cells can start with an apostrophe, also in typed reasons that begin with a dash. Unusual spaces and invisible characters in quoted names show as codes. A grant request over 3 MiB answers 413. `scripts/compare-copies.mjs --missing` wants the name of a new file. Keep rer 0.2.278 and migrations through 0032. The 0.1.35 rules for updates of past months, the 0.1.34 rules for backups and deletions and the 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, answer waiting requests, then deploy signed 0.1.35 on the same stores and bindings. There a later end date starts an ended campaign again without `live`, so hold such changes by hand.

## 0.1.35 · 2026-12-23

An agent that has never seen Trivet can now go from the public docs to a finished first campaign. Connect your agent says how an agent gets its own access on an installation of your own, and One small campaign from start to finish takes it from one yes to what the ad cost and brought. An ad that the network rejected can be mended in place: the agent changes its words, the campaign keeps its limit and goes back for review. A day for which the network has sent no figure yet is now named, and on its own it has no cost instead of a cost of 0. Before, a total could look complete when it was not. A campaign whose last day is over says so. The agent is told that a single day can cost more than the daily budget and that only the cap is a hard limit. On the approval page the words of the ad come first. The advert source can be read before the first purchase, so that a page or payment link can carry it, and an order on a payment page counts as a result. With a linked Business, a request that waits for you can appear on your Today there.

A company that runs its own Meta ads can move in too. Files from Meta Ads Manager go in as downloaded. When a payment comes in late, the agent sends the newer files and the months that changed get a new version, while the older figures stay readable. All saved months, sales rows and decisions can be taken out again as files with their dates. Customers who were deleted are left out, and an update that would bring one back saves nothing and names the rows. A campaign that no sales record names is shown as unknown instead of zero. Orders and sign-ups that an ad platform counts for itself are now called what they are, the platform's own credit to its ads and not what the ads caused, wherever you or your agent read them.

Before the update, make a backup and answer waiting requests. A campaign purchase, change or resume, a monthly decision and a past-month import can answer `approval_evidence_changed` afterwards. Nothing runs then, and the agent asks again. The update adds one table, which stays empty. Use rer 0.2.278 and apply migration 0032 before the new Worker serves. No money fault is known from this changelog or the docs.

Refresh tools/list, then read docs/first-campaign.md, docs/move-in.md, and Change, pause, resume and stop and Read back in docs/campaigns.md. New tool: `trivet.history.export` (`decisions:read`). Different on purpose: `change` on a rejected ad runs instead of answering `campaign_unconfirmed`. In a spend read `coverage` adds `not_final` and `not_reported`, `gaps` can hold `spend_days_not_reported`, and a row without any figure and without a final day has `null` where it had 0, and its currency has no total. A campaign adds `ended`, and the campaign list adds `source` when a network is connected. `trivet.history.import` takes `update`, and answers `person_deleted` if the sheet holds somebody deleted earlier. `trivet.decision.list` with `from` and `to` has `null` results for a campaign no sales record names, and adds `uncredited` and `reportedConversionsNote`. `trivet.budget.read` with no arguments lists the latest budgets. A held call that only the owner can answer can carry `business_request`: pass its arguments on unchanged. A standalone deployment can take `RER_AGENT_INSTALLER_KEYS`. The 0.1.34 rules for backups and deletions and the 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, answer waiting requests, take back unwanted month updates and delete who asked for it, then deploy signed 0.1.34 with the unchanged migration 0032 added, on the same stores and bindings. Follow Trivet 0.1.35 in OPERATIONS.md.

## 0.1.34 · 2026-12-23

This release makes Trivet safer on the open internet and its records safer against loss. Every company should update soon. It matters most if agents ask you for a yes, if you load sales files that others prepared, if you use your own ad broker, or if a customer asked you to delete their data. The approval page for a budget, a monthly decision, a past-month import or its undo, and a campaign decision now shows the calls, reasons, notes, months and outside amounts that the agent wrote and a yes saves. Names from your files are shown in quotes in Trivet's advice, so they cannot be read as part of it. Whether spend is complete is decided from the rows, not from words in them. Trivet no longer saves the connection token of an ad broker that repeats it in a note, and no longer passes on the broker's own words when it refuses a spend read. An expired token is now named, with what goes on meanwhile and what to do. Large sales files are compared and imported in about a second where they took many, with the same results. Oversized policy posts are turned away early, the limits on sign-in mail count a whole home or office line on IPv6 as one, and old sign-in counters are deleted every hour.

An agent can now find a customer everywhere Trivet keeps them and delete them from every version of every month, from typed reasons and from stored answers. It returns a list that names nobody. Sent after an older backup is restored, that list deletes the same people again. OPERATIONS.md has numbered steps to back up, prove, restore, update and mend an installation, and a script that finds the records an interrupted update lost and puts them back from a backup. After a restore, Trivet shows the latest decision, budget and pause by date. One figure is corrected: a campaign at your own broker whose name holds a carriage return was left out of the monthly comparison, and is now in it.

Before the update, make a new backup, every company, even if you have one: a saved archive without the settings and the program does not bring Trivet back when the computer is lost. If an earlier update was ever cut off half way, also follow Look for lost records in OPERATIONS.md. Stop Trivet, run `pnpm exec rer export --output exports/NAME.rer`, start it again, copy `.dev.vars` beside it, save the program with `git bundle create exports/NAME.bundle HEAD` and keep all three outside that computer. Hosted companies follow the hosted steps in OPERATIONS.md. Then open **Agents** and answer waiting budget, decision and import requests. Those left may answer `approval_evidence_changed`. Nothing runs then, and the agent must ask again. After the update, replace your ad broker's connection token if **Campaigns** ever showed it in a note. A note that is already saved stays until the broker changes that campaign. If you want a person's yes before ads start, hold `money` or `external` in your policy, not only `live`. After deleting a customer, make a new backup, because an older one still holds them. Saved decisions, budgets and campaigns stay as they are.

Refresh tools/list, then read Trivet 0.1.34 in OPERATIONS.md. New tools: `trivet.person.find` (`decisions:read`) and `trivet.person.delete` (`decisions:write`, destructive class). Different on purpose: approval summaries of `trivet.budget.save`, `trivet.decision.record`, `trivet.history.import` and `trivet.campaign.decide` list more, so a request held across the update closes and needs a new `idempotency_key`. Campaign names inside `recommendation` and `reasons` are quoted. A refused spend read says only that the broker refused. HTTP 401 from the ad network answers `network_refused` with `needs` and `next`. A signed policy post over 3 MiB answers 413. The same decision sent again with its key returns its record even if a version words the report differently. No migration, new setting or new scope. Keep rer 0.2.273 and migrations through 0031. The 0.1.33 rules for held calls and the 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, answer the waiting requests of these four kinds, then deploy signed 0.1.33 on the same stores and bindings. Follow Trivet 0.1.34 in OPERATIONS.md.

## 0.1.33 · 2026-12-22

When an agent asks a person for a yes, the person now has 30 days to answer, or as long as the company's own policy says. Before, the request ended with the agent's key, after about five minutes, so in practice nobody could answer in time. A No, Stop, Pause, unpairing and a revoked key, agent or consent still end a request at once. If policy changes while a request waits, it is decided again at the yes: what is now forbidden does not run. A second yes or a late yes still does the act once, and a later key of the same agent collects the one receipt. The agent door accepts Business keys for up to a day and says so. A key of more than 15 minutes ends when a newer policy is adopted. A campaign approved late is sent with the dates that were proposed, so check the start and end dates before saying yes. A held campaign decision whose revisit date has passed is refused at the yes. A waiting call is stored with what it sent, files included, now for up to 30 days.

Requests already waiting at the update keep their short deadline. One that has expired stays expired and the agent asks again. A policy that is already saved keeps the wait written in it, including the one day that the policy page used to write. To change it, open **Agents**, edit the policy document and set `wait` to `P30D`, or change it in Business if the policy is managed there. No money fault is known from this changelog or the docs.

Refresh tools/list, then read Collect an approved result in docs/agents.md. Different on purpose: a yes under a changed policy used to answer `approval_evidence_changed` and is now decided again. A 409 over MCP now carries the refusal's details. No migration, new setting or new scope. Keep rer 0.2.273 and migrations through 0031. The 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, deploy signed 0.1.32 on the same stores and bindings and do not answer requests made on 0.1.33. Follow Trivet 0.1.33 in OPERATIONS.md.

## 0.1.32 · 2026-12-22

An agent can bring in two years of advertising history by day with one call, using the whole files as downloaded. The three files can hold 4,000,000 characters together, about 40 campaigns by day and 6,000 inquiries. Before, that took twelve calls. The agent can also read what is really left of this month's budget. Campaigns that ended in earlier months no longer count, a paused one keeps the money it can still spend, and spend that nobody has reported is unknown, never zero. The same read says how long the money lasts at the recent daily pace, how much the month would end over or under, and which days that rests on. With too few days it says so. For a connected Google Ads account it does this for the whole account in its own time zone. It informs and changes nothing at the ad network. If several budget drafts for one month name money spent elsewhere, the answer says that only the latest counts and lists the others. Sign-in mail now says that it was asked for, so that a mail service can treat it that way.

Refresh tools/list, then read What is left of the month in docs/campaigns.md, and docs/move-in.md. Save the limit for the month in proposal.outside of trivet.budget.save, with 0 where nothing was spent elsewhere. trivet.campaign.read with no arguments then returns outsideTrivet with leftMicros and outlook, and with account and currentMonth it returns monthBudget. Promise new money from leftMicros only. Different on purpose: outsideTrivet.committedHereMicros and leftMicros used to count everything ever committed here, and now they count this UTC month only. They are null when the network cannot be read, except when every campaign began this month, and leftAtLeastMicros then gives the lowest that can be left. commitments still covers the whole life of every campaign. When such a draft exists, the list without arguments now asks the ad network for spend. The Campaigns page still reads saved records only and says so when they cannot tell. A request can hold 8 MiB, an import 4,000,000 characters in its three files, and one CSV of a single month 1,000,000. One saved month still has to fit 1,800,000 bytes, and so does a call that waits for a person's approval. Without that room it is refused as held_call_too_large and nothing runs, so send the months in two parts. No migration or new scope. Use rer 0.2.273 and migrations through 0031. The Worker gains one scheduled job at minute 23 of every hour, which lets go of the stored answers of finished calls. Sign-in and confirmation mail carries the kind auth and an invitation carries none. If the mail module answers unsupported_provider_setting, nothing was sent yet and the mail goes out without the kind. Send yourself one sign-in link after the update if mail goes through your own relay. The 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, reject imports that wait for approval, then deploy signed 0.1.31 with rer 0.2.262 on the same stores and bindings, and remove the hourly trigger. Months imported in one large call stay readable there and can be taken back. Follow Trivet 0.1.32 in OPERATIONS.md.

## 0.1.31 · 2026-12-22

An agent can move a company in from an agency, a spreadsheet or another tool in one step. trivet.history.preview checks up to 24 closed months of Google Ads reports, account totals and sales records, and names every row it could not count. trivet.history.import saves all the new months or none, and can take the import back. Google Ads .csv files are read as downloaded. Imported months keep their source, are marked imported and stay unreviewed until someone decides on them. The agent can look back over up to 24 months, such as the same month last year. A budget draft can hold what was already spent and promised elsewhere this month, and the campaign list and the Campaigns page then show what is left of the limit and through which day that is known. A sale nobody dated counts in no month, and an unknown amount is null, never zero. A refused file or plan now says what is wrong without quoting it.

Refresh tools/list, then read docs/move-in.md, and Bring past months in and look back in docs/agents.md. trivet.history.preview needs decisions:read. trivet.history.import needs decisions:write and an idempotency_key. Compare the preview with the old tool's totals and read withheld and leftOut before importing. Company policy sees a sensitive action on personal records measured as one for each month plus the matched sales rows, so a rule with a max can hold or block it. Undo is a destructive action measured in months. It keeps any month someone has decided on or revised since. Look back with trivet.decision.list and only from and to. Money outside Trivet goes in proposal.outside of trivet.budget.save. leftMicros is only as fresh as through, and nothing here stops spending. Different on purpose: trivet.decision.list used to ignore from and to and name them in _notice, and now they select the months. Reviews can have the status imported, which is not a missing review. A refusal can carry a more exact message, with the same code. Title and total rows in a Google Ads file are read as such and never added to spend. No migration or new scope. Keep rer 0.2.262 and migrations through 0031. The 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, first reject held imports and held budgets with outside money, then deploy signed 0.1.30 on the same stores and bindings. 0.1.30 shows imported months as ordinary comparisons with a missing review, so take back an import before the undo if that would mislead. It keeps budgets with outside money but does not show what is left. The marks and figures are there again when 0.1.31 returns.

## 0.1.30 · 2026-12-22

Any day of the month, an agent can record whether to keep, change, pause or stop a campaign it bought, with its reasons and the figures behind the call. trivet.campaign.decide reads the spend and hard cap from the ad network and sets the company's inquiry results beside them. The owner reads each campaign's cost, results, latest decision and what is still unknown on a new Campaigns page. The campaign list adds the total committed per currency, to compare with the budget before buying more. A job refunded after it was funded can be sent as refunded, so its cost still counts. An unknown cost or refund is null, never zero. A refused call now lists every wrong place at once.

Apply migration 0031_campaign_decisions.sql before the new Worker serves. Campaign reads by id, the campaign list and the Campaigns page need it. Refresh tools/list, then read Decide on a campaign you bought and Keep campaigns inside a budget and report the week in docs/agents.md, and Carry outcomes from a CRM in docs/campaigns.md. trivet.campaign.decide needs campaigns:write and an idempotency_key. Company policy sees a sensitive action on personal records measured as one plus the inquiry rows, so a rule with a max can hold or block it. A decision changes nothing at the ad network. Carry it out with trivet.campaign.apply under current policy and read the campaign back. Only totals by tag are saved, but a decision held for approval keeps the request with its rows. Different on purpose: a new write with a top-level argument its tool does not declare is refused as undeclared_arguments before anything runs, so remove it and send again with the same key. A read with one still answers and names it in _notice. Send refunded for a funded job that was paid back. 0.1.29 refuses that outcome. No new scope. Keep rer 0.2.262 and migrations through 0031. The 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. For undo, keep the migrated store, reject held decisions, and deploy signed 0.1.29 with the unchanged 0031 file added, on the same stores and bindings. Plain 0.1.29 is refused. Follow Trivet 0.1.30 in OPERATIONS.md.

## 0.1.29 · 2026-12-22

Any day of the month, an agent can see what each paid source has cost beside the inquiries, funded jobs and contribution it brought. Add results, one row per inquiry from the company's own records, to a trivet.campaign.read spend read. The answer gains sourceResults, by week and to date, for managed campaigns and Google Ads. Unknown figures are null, currencies stay separate, and inquiries with an unmatched tag or outside the window are listed. A read without results answers as before.

Refresh tools/list, then read Check paid sources before spending more in docs/agents.md. Send every inquiry each time, with opaque IDs and no names, addresses or phone numbers. Check that sourceResults is in the answer, because 0.1.28 ignores results without a refusal. Read gaps and unattributed before the figures. With results, company policy sees a sensitive read of personal records measured as one plus the rows, so a rule with a max can hold or block it. Trivet does not save the rows, but a read held for approval keeps the request and report. A tag does not prove the ad caused the job. Nothing here holds or approves spending. No migration or new scope. Keep rer 0.2.262 and migrations through 0030. The 0.1.28 holds still apply. Reload open editors, hold affected approvals, actions and paid reads, isolate reads and writes externally through Stop, undo and return, and follow docs/policy-limits.md. Keep signed 0.1.28 on the same stores and bindings for undo.

## 0.1.28 · 2026-12-21

Trivet checks the original policy limits on owner saves and signed delivery. The editor preserves the entered JSON. A lossy number or duplicate field leaves the previous policy in force.

Reload open editors. Older clients can lose digits before delivery. Hold affected approvals, actions and paid reads. Isolate reads and writes externally through Stop, undo and return. Reconcile original inputs and units without conversion or reissue. Keep rer 0.2.262 and migrations through 0030. Follow docs/policy-limits.md.

## 0.1.27 · 2026-12-21

Trivet checks that Business settings and policy belong to the same installation. Approved reads require both the original authority and the current caller through the final local check. A matching completed mutation can return its receipt without a second charge or action.

Deliver matching signed settings before policy. Isolate reads and drain calls before switching. Keep affected traffic private even under Stop and during undo. Retain migrations through 0030 and rer 0.2.262. Follow docs/read-authority.md.

## 0.1.26 · 2026-12-21

Use eligible Google Ads Cloud projects for monthly reports, separate campaign inspection and an authorised pause without a developer token. Existing private legacy settings remain compatible.

No migration or new grant. Review existing access and pending approvals before switching. Retain 0030, rer 0.2.262, private configuration and audit. Refresh discovery and follow docs/google-connection.md.

## 0.1.25 · 2026-12-21

Find Google Ads campaigns by client and completed local dates with a separate read grant. Compare dated delivery and exact costs, then verify a specific campaign under independent inspection authority.

No migration. Refresh discovery and keep inventory access off until explicitly delegated. Drain calls and retain the same stores and private settings for reversal. Follow docs/google-inventory.md.

## 0.1.24 · 2026-12-21

Inspect and pause one enabled Google Ads campaign directly with separate access. Verify the status independently and track unresolved pauses without resending.

Apply 0030 once. Leave direct access off until separately authorised. Refresh discovery. Reconcile effects before reversal and retain stores, audit and pending requests. Follow docs/google-pause.md.

## 0.1.23 · 2026-12-21

Delegated agents can recover the original approved receipt on a permitted retry. Pending and refused replies withhold report values and receipts. Approval events expose class names without amounts or counts.

Isolate agent access outside the Worker, drain calls and reconcile outstanding effects. Apply 0028 then 0029 once before switching all writers. Keep closed holds closed. For a retained return to 0.1.22 keep the old door isolated even under Stop. Never replay or rewind the schema. Follow OPERATIONS.md and correct forward if incompatible.

## 0.1.22 · 2026-12-20

Google Ads reports can renew access under the operator’s existing offline consent. Use trivet.campaign.read for closed or current months without replacing an hourly bearer. Current access-token installations keep their existing mode.

No migration or new agent grant is needed. Configure one OAuth mode as described in docs/google-reporting.md. Before reversal reconcile pending effects, verify delivery, drain calls and pause agents. Restore the v0.1.21 Worker and assets together on unchanged stores. Keep refresh-only reporting suspended on that version. Preserve private settings, withdrawals and Stop. Never replay campaign writes.

## 0.1.21 · 2026-12-20

Find pending campaign operations without a purchase key. Page through retained evidence with trivet.campaign.read and cursor "pending", then read each local ID separately to reconcile with the broker.

No migration or new grant is needed. Preserve the full commitment and never repeat a purchase to recover a reply. Before returning to v0.1.20, reconcile outstanding effects, verify paused or stopped delivery, drain calls and pause agents. Restore Worker and assets together on unchanged stores and bindings. The older Worker refuses pending cursors. Follow docs/campaigns.md for return checks.

## 0.1.20 · 2026-12-20

Campaign approvals and reviews show the USD policy amount alongside the rounded summary and exact cap. Recent activity distinguishes repeated requests from tool results. If a purchase reply is missing, check the original key and read the campaign twice before drawing conclusions.

No migration or new grant is needed. Keep the original identity, terms, key and receipt. Never repeat a purchase or raise a limit to recover a reply. Before returning to v0.1.19, suspend scheduling, verify paused or stopped delivery, reconcile at the broker, drain calls and pause agents. Restore Worker and assets together on unchanged stores and bindings. Keep spending suspended and follow docs/campaigns.md for return checks.

## 0.1.19 · 2026-12-20

Read a managed campaign by ID to compare the broker’s current ad copy, image and tagged destination, targeting, dates and budgets with the saved proposal. Check the broker version, observation time and changed fields before acting. Configuration alone cannot establish delivery or spend.

No migration or new grant is needed. Investigate differences and reconcile pending writes by original key and ID. Before returning to v0.1.18, suspend scheduling, verify paused or stopped delivery at the broker, drain calls and pause agents. Restore Worker and assets together on unchanged stores and bindings. Keep spending suspended and follow docs/campaigns.md for return checks.

## 0.1.18 · 2026-12-20

Review the full ad before a campaign purchase, change or resume. Check the body, image URL, tagged destination, targeting, dates, delivery and exact budgets. Changes show current and proposed values. Reconcile an in-flight change before proposing another.

No migration or new grant is needed. Decline incomplete older requests and verify the original key and broker state before proposing fresh work. To return to v0.1.17, suspend scheduling, verify paused delivery at the broker, reconcile all writes, drain work and pause agents. Restore Worker and assets together on unchanged stores and bindings. Keep spending suspended and leave approvals untouched. Follow docs/campaigns.md for return checks.

## 0.1.17 · 2026-12-20

Use trivet.decision.list with cursor reviews and asOf to find due, upcoming and missing reviews. Read a decisionId to see saved calls and evidence changes by campaign ID. Only an explicit review.supersedes link on a new reviewed record replaces a decision. Independent records remain visible. No ads or budgets change.

No migration or new grant is needed. Before returning to v0.1.16, stop scheduling, verify paused delivery at the broker, reconcile by original key and ID, drain work and pause agents. Restore Worker and assets together on unchanged stores and bindings. Keep spending suspended. Keep the reviews cursor. Older Workers refuse it and can ignore unguarded filters. Recheck discovery and follow docs/agents.md for recovery.

## 0.1.16 · 2026-12-20

Follow Older approvals and Older reviews independently on the Agents page. Follow the next Link on each API even after an empty page. MCP tool lists and list changes reflect the current sponsor role and effective scopes. Refresh stale lists on reconnect. Calls and approvals still check authority. Includes Vite 8.2.6 and scoped Babel semver 6.3.2 updates.

No migration or new grant is needed. To return to v0.1.15, stop scheduling, pause delivery under current policy and verify it at the broker. Reconcile by original key and ID, drain active work and pause agents. Restore the previous Worker and assets with all stores and bindings intact. Keep spending suspended. Older clients can miss queued work or show unavailable tools. See docs/agents.md for recovery.

## 0.1.15 · 2026-12-20

Read a managed campaign by ID to check corrected lifetime spend and the lower of the broker and local caps. A newer broker version can confirm a lost reduction even when spend falls. Use headroomMicros only after confirmation with matching caps. Follow nextCursor for campaigns, UTC spend and decisions. Restart changing traversals and check independent totals. Campaign writes recheck authority before dispatch.

To return to v0.1.14, stop scheduling, pause affected campaigns under current authority and verify paused or stopped delivery at the broker. Reconcile every pending request by original identity, key and ID. Drain in-flight work and pause agents before restoring the previous Worker and assets on unchanged stores and bindings. Keep all records. The old build can show stale spend after corrections. Keep spending paused until independently reconciled. See docs/campaigns.md.

## 0.1.14 · 2026-12-20

Call trivet.campaign.read with account and currentMonth=true to follow Google Ads spend through yesterday in the account time zone. Check exact micros, daily control differences and missing dates. Compare spendRevision on repeat reads. The first local day has no completed dates. These figures are provisional. For a decision, read the closed month again with month after local month end.

No migration or grant change is required. To return to v0.1.13, stop new queries and writes, let active calls finish and reconcile pending changes with the HTTP broker. Pause agents and restore the previous Worker and assets. Keep stores, private bindings, grants, histories, decisions, retirements and migration records. Verify saved decisions, campaign caps, spend and Stop before resuming.

## 0.1.13 · 2026-12-20

Pass daily=true with account and a closed month to trivet.campaign.read for Google Ads. Check observed dates in the account time zone against daily controls and each campaign against its monthly totals. Offsetting differences block comparison. Missing days stay missing. Pass the reconciled comparison to trivet.decision.compare with sales evidence. Record a new decision after a refund to preserve both snapshots.

No migration or new grant is required. Omit daily for the monthly read. To return to v0.1.12, reconcile pending broker writes and restore the previous Worker and assets. Keep private bindings, stores, saved decisions, grants, retirements and the migration ledger. Verify caps, spend and Stop. The older view omits the observed day details.

## 0.1.12 · 2026-12-20

Managers can combine a reconciled Google Ads month from trivet.campaign.read with sales evidence, record a decision and revisit it after a refund. Check unavailable fields and comparisonReasons before using the comparison. A control difference or unsafe total blocks the handoff. The campaign CSV path remains available. Direct Google reporting remains read-only with private Worker bindings and existing scopes.

No migration is required. Reconcile pending broker writes before switching networks or returning to v0.1.11. Retain private bindings, stores, decisions, grants, retirement records and the migration ledger. Verify campaign caps, spend and Stop status. Use a campaign CSV and independent control for new comparisons on the previous Worker.

## 0.1.11 · 2026-12-20

A delayed campaign change can no longer replace a newer confirmed cap, spend reading or Stop. Agents can use trivet.campaign.read with account and month to reconcile a closed Google Ads month against the account total in exact micros. Direct Google reporting is read-only and needs private Worker bindings. Campaign management still uses the HTTP broker.

No migration is required. Reconcile pending writes with the broker before switching networks or returning to v0.1.10. Restore the prior network bindings and verify campaign status, caps and spend. Keep campaign history, grants, retirements, stores and the migration ledger.

## 0.1.10 · 2026-12-20

Agents can read the unspent amount under a confirmed campaign cap. After a lost change acknowledgement, Trivet waits for a new network version that matches the requested fields. A delayed pause reply keeps the confirmed cap and headroom intact. Each increase still needs its own authorization.

No new migration is required. Reconcile outstanding changes against network records before returning to v0.1.9. Keep campaign history, grants and spend records. The older release cannot reconcile pending cap changes. Keep the same stores, migrations and migration ledger.

## 0.1.9 · 2026-12-20

When a pause, resume or stop loses its acknowledgement, Trivet keeps the original network version across stale reads and restarts. A matching status at a changed version advances the campaign revision once. Reading the campaign does not repeat the write.

No new migration is required. Reconcile pending campaign changes against network records before returning to v0.1.8. Keep the same campaign history, grants and migration 0027. Earlier overwritten versions cannot be recovered.

## 0.1.8 · 2026-12-20

Agents can pass a complete month of campaign spend from the network CSV into a saved comparison without losing fractions of a cent.

## 0.1.7 · 2026-12-20

An agent can buy ads through /mcp: trivet.campaign.apply creates, changes, pauses, resumes or stops a campaign with a hard lifetime cap, and new money waits for the owner under policy; trivet.campaign.read gives spend, clicks and conversions by UTM source and campaign over a UTC window, joinable to visit-to-paid rows. Google, Meta and Microsoft are stubs that list what the owner must supply; the owner picks the network with the TRIVET_AD_NETWORK secrets.

## 0.1.6 · 2026-12-19

An agent can now record its own call for each campaign, with reasons and a revisit date, and hand over agency CSV reports; a refused call says which field to correct.

## 0.1.5 · 2026-12-15

Trace monthly ad spend to leads and net receipts, investigate unmatched sales and save campaign decisions with reasons and a revisit date. Reopen earlier revisions and export your comparison. The new Trivet guides cover local setup, source files and first budgets. Recording a decision changes no ads.

## 0.1.4 · 2026-12-14

The campaign comparison now tells you how far imported spend is above or below the account total. Saved comparisons show the same clarification. CSV exports still report the account total minus imported spend.

## 0.1.3 · 2026-12-14

Choose a saved comparison by its exact save time and short ID, even when two reports have the same totals. The open comparison appears in bold. Match the ID to the start of the decision ID in your CSV or report link.

The public homepage shows how reported conversions compare with matched qualified leads and wins. A separate private budget example shows why a recommendation of no new spend can coexist with unknown actual spend and results. Use **Run Trivet** at the top or end of the page to open the existing run choices.

## 0.1.2 · 2026-12-14

Copy a private budget request from the workspace, then open **Budget drafts** to see what your agent saved. Compare each proposal with its earlier revisions and collapse long histories to reach another month. Saving a proposal spends no money.

Follow a campaign total to the rows behind it. The comparison separates historical spend from unresolved receipts and shows where daily evidence is missing. If a source entry is rejected, return to the affected field with your other entries intact.

Back restores focus and expanded sections when the browser retains the page. If it rebuilds the page, sections close, focus resets and the report may reopen higher up.

No new migrations or permission changes.

## 0.1.1

Save a private monthly budget proposal, including no new spend, before connecting an account. Reopen each revision by ID from an agent or **Budget drafts** in the signed-in workspace. An empty budget no longer reports a measured zero or a zero forecast.

**Agent compatibility change.** Request `planning:read` for preparation. Transfer import and restore now use `trivet.transfer.ingest` with `transfer:import`. The old combined `operations:read` grant cannot serve either tool. Historical comparison ingestion still uses `decisions:write`. Apply migration 0026 and follow [Operations](OPERATIONS.md) for recovery.

## 0.1.0

Reconcile Google Ads campaign spend to qualified leads and net receipts. Trace unmatched cash and unexplained spend. Save the evidence and revisit a recommendation without changing ad delivery.

This first installation creates the database tables listed in RELEASE.json. Keep the configuration and database together. Follow OPERATIONS.md to restore a private copy and check the same comparison before resuming use.
