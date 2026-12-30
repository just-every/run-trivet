# Operations

Trivet runs one installation per business on a Worker and one D1 database. The database holds everything: budget proposals, campaign reports, source files, the logo, decisions, policy and audit data. Limit access to the authorised company. The comparison requires no ad credentials or provider effects.

This page has the steps for an agent that looks after an installation: [back up](#back-up), [prove the backup](#prove-the-backup), [restore](#restore), [update](#update), [go back](#go-back) and [mend](#it-stopped-working). Follow the numbers in order. Run every command in the Trivet folder. In them, `NAME` is a name you choose, such as `2026-12-23`, and `PORT` is the port in the `AUTH_ORIGIN` line of `.dev.vars`.

Local means Trivet runs on the company's own computer, with its database in `.wrangler/state`. Hosted means it runs on the company's Cloudflare account. The steps are for a local installation unless they say hosted.

Never run `rer reset`, delete `.wrangler` or import over an installation to mend it. The first two delete the company's records.

## Installation

Follow the [local guide](README.md) for a private trial. Run `pnpm exec rer deploy --dry-run` to build and check the local deployment plan without provider credentials. Add `--json` to confirm `providerChecked: false` and `deployed: false`. This leaves hosted readiness unverified.

Use the company's approved hosting path, published setup manifest and [setup guide](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md) for managed installation. Keep configuration and key custody private. Confirm the signed owner claim, health and historical comparison. Use mail-off smoke in an isolated proof.

A local installation runs with `pnpm exec rer preview --detach`. It stops after 12 hours without use and when the computer restarts. The same command starts it again. Add `--idle-timeout 31536000` to keep it running.

## Back up

Do this every week and before every update. Trivet is off for about half a minute.

1. Stop Trivet: `pnpm exec rer preview --stop`, or `pnpm exec rer dev --stop` if it runs with `dev`.
2. Save the records: `pnpm exec rer export --output exports/NAME.rer`.
3. Start Trivet again.
4. Save the settings, which are not in the archive: `cp -p .dev.vars exports/NAME.dev.vars`. If you have an installer key, the file `rer agent-grant key` wrote, copy it to `exports` as well.
5. Save the program with the company's own changes. Commit what `git status --short` lists, then run `git bundle create exports/NAME.bundle HEAD`.
6. Copy these files, and `exports/deletions.json` if there is one, to a place outside this computer. They hold customer data and passwords, and Git ignores the folder. Keep them private.

Tell the owner a backup exists only after [proving it](#prove-the-backup).

Hosted: Cloudflare keeps the records and secrets, and `rer export` cannot reach them.

1. With the Cloudflare credentials that deployed Trivet, run `npx wrangler d1 export DATABASE --remote --output exports/NAME.sql`. `pnpm exec rer deploy --dry-run` prints the name of the database. Trivet answers nothing while the export runs.
2. Save the program as in step 5, and the folder `.rer/deploy`. Cloudflare never shows a secret again. `.rer/deploy/production.secrets.env` holds the ones rer made. Keep the owner's `--env-file` for the others.

## Prove the backup

Restore it beside the real installation and compare every record. The real one can keep running.

1. `git clone ./exports/NAME.bundle ../trivet-copy`, then in `../trivet-copy`: `pnpm install --frozen-lockfile`. Do not start or set it up yet, because an import needs an empty installation. An older backup can be only a `.rer` file. Then clone the installation's folder and use its settings.
2. Copy `exports/NAME.dev.vars` to `../trivet-copy/.dev.vars`. In the copy, change the port in `AUTH_ORIGIN` to a free one, and delete the lines that start with `TRIVET_AD_NETWORK` or `TRIVET_GOOGLE`. Otherwise the copy can buy and stop real ads.
3. In `../trivet-copy`, with full paths: `pnpm exec rer import --input /…/exports/NAME.rer --yes`, then `pnpm exec rer export --output exports/again.rer`.
4. `node scripts/compare-copies.mjs /…/exports/NAME.rer exports/again.rer`. It must say `Every one of … records is in the second file, unchanged, and nothing else is.` It also names the people who need a new invitation after a restore. Versions before this script: take it from the newest release with `git show NEW:scripts/compare-copies.mjs > exports/compare-copies.mjs`.
5. To use the copy, run `pnpm exec rer setup --non-interactive --port COPYPORT` and `pnpm exec rer preview --detach`. The link it prints opens it as the owner. Look at a few comparisons, budgets and campaigns. Stop it afterwards.
6. Delete `../trivet-copy`. It holds the same private data.

Hosted: use a clone without `.dev.vars` and without a database of its own. Run `pnpm exec wrangler d1 execute DB --local --file /…/NAME.sql -y`, then `pnpm exec wrangler d1 export DB --local --output exports/again.sql` and compare the two `.sql` files with the same script. For step 5, `rer setup` makes new local settings.

## Restore

Only when the records are lost or wrong. A fault in the program or a setting needs [mending](#it-stopped-working) instead. Everything written after the backup is missing afterwards, so tell the owner the date of the backup first.

Restore the newest backup that is whole, by itself. It holds every deletion, Stop, limit and role up to its own date. Never restore an older backup together with a newer one, which is what `--journal` of `rer import` does: limits, budgets, roles and undone months would be those of the older one. Use an older backup only when no newer one is whole, by itself as well. Steps 4 to 8 bring back what ended after its date.

1. Stop Trivet and keep the broken installation: rename its folder. Never restore over it.
2. Follow steps 1 and 3 of [the proof](#prove-the-backup) into a new folder in the old place, then run `git remote set-url origin https://github.com/just-every/run-trivet.git` there, so that it can be updated later. Use `NAME.dev.vars` unchanged, or the settings of the broken installation if they are newer. Copy the whole `exports` folder from the old place, because a clone does not hold it. If `git status` says `HEAD detached`, run `git switch -c company`.
3. Run `pnpm exec rer setup --non-interactive --port PORT`. It keeps the owner. Start Trivet and give the owner the link it prints.
4. Connect only yourself until step 8 is done. No agent key is in the archive. Make a new one with `pnpm exec rer agent-grant issue` and the installer key: `--agent-id claude` for the agent that Trivet lists as `installer:claude`. An agent that works through a Run Edit Run Business needs no new key and can act at once, so the owner stops it there first. Under **Agents** the owner revokes again every agent that was revoked after the backup.
5. Delete again everyone who asked for it. First call `trivet.person.delete` with the list in the newest `exports/deletions.json`, then require `found: false` from `trivet.person.find` with `{}`. See [Delete a person](docs/delete-a-person.md#keep-the-deletions-list).
6. Ads go on at the ad network and know nothing of the restore. Read every campaign with `trivet.campaign.read {"id":"…"}`. `status` is what Trivet remembers and `network_state.status` is what is true. A campaign stopped after the backup shows `active` with `stopped`. Leave it stopped. If the owner pressed Stop after the backup and the ad still runs, they press it again, because Trivet no longer knows of it. Trivet cannot list what it did not buy. So ask the owner to look at the network's own page: a campaign bought after the backup is there and not in Trivet. The owner watches or stops it there. Never buy it again.
7. The owner rejects every waiting request under **Agents** that was answered after the backup. It is waiting again, although it was already carried out or refused.
8. The owner invites people again. The comparison in the proof lists them. Note the names, because a backup made before they are back no longer shows them. The count that `rer import` prints also holds people who had no access before. Leave out anyone who was removed after the backup. Then connect the other agents and enter what is missing since the backup.

Hosted: no restore has been tried on a real Cloudflare account. Do not use D1 Time Travel on the live database. It loses later writes and brings back old sign-in links, sessions and agent keys. Put the backup into a **new** database first, prove it there, and keep the old database and routing until the owner has checked it. Deploy with `--rotate-secret SESSION_SECRET`, which ends every old session and link, and revoke the old agent keys under **Agents**. Then do steps 4 to 8.

## Update

An update changes the program and sometimes adds tables. It keeps the records.

1. Find the newest release: `git fetch --tags origin`, then `git tag --sort=-v:refname | head -1`. Call it `NEW`. The version you have is in `package.json`.
2. Read `git show NEW:OPERATIONS.md`, and under [What single releases need](#what-single-releases-need) every release after yours. Go straight to the newest.
3. [Back up](#back-up) and leave Trivet stopped after step 2. Write down `git rev-parse HEAD`. That is `OLD`, the way back.
4. Take the program: `git merge NEW`. If Git says `HEAD detached`, run `git switch -c company` first. A conflict is in something the company changed. Keep both intents, or run `git merge --abort` and start the old version again.
5. `pnpm install --frozen-lockfile`.
6. `pnpm exec rer setup --non-interactive --port PORT`. It builds, adds missing tables and keeps the settings, the owner and every record.
7. `pnpm exec rer preview --detach`.
8. Check. `trivet.workspace.snapshot` counts the same comparisons and budgets, and `trivet.campaign.read {}` lists the same campaigns. Agent keys go on working. Ask the owner to sign in and to look at **Agents**, where the same requests wait. No agent tool lists those.

Work under way stays where it is. Trivet sends nothing during an update, and a campaign goes on at the ad network. A purchase or change shown as `pending` had no answer from the network before the update. Read it by `id`. Never send it again.

Hosted: do steps 1 to 5 with a hosted backup. Then run `pnpm exec rer deploy` with the credentials and environment of the first deployment. It adds missing tables before the new version serves, and Trivet stays on. If it stops, run the same command again from the same commit.

## Go back

Going back changes the program and keeps the records. Do not restore the backup for it, because that loses what was written since the update.

1. Read what the newer release says about undo under [What single releases need](#what-single-releases-need). Do not answer waiting requests on the old version.
2. Stop Trivet and save the records again: `pnpm exec rer export --output exports/NAME-2.rer`.
3. `git switch --detach OLD`, then `pnpm install --frozen-lockfile`.
4. If the newer release added a migration, copy its new files in `migrations/core` unchanged into the old checkout: `git checkout NEW -- migrations/core`. Without them the old version can refuse to start or to save the records.
5. `pnpm exec rer setup --non-interactive --port PORT`, then `pnpm exec rer preview --detach`, then the check in step 8 of [Update](#update).

To take the newer version again: `git switch BRANCH`, the branch you updated (`company` above), and steps 5 to 8 of [Update](#update).

Hosted: `pnpm exec rer deploy --put-back VERSION_ID` serves the version before when both have the same migrations. `rer deploy` prints the ID. Otherwise do steps 3 and 4 and run `pnpm exec rer deploy`.

## It stopped working

First save what is there, even if it is broken. Stop Trivet, then `mkdir -p exports/broken-NAME` and `cp -a .wrangler/state .dev.vars exports/broken-NAME/`. Then start it with `pnpm exec rer preview --detach` and read what it prints. The newest `.rer/local/preview-launch-*.log` has more. `rer doctor` checks the tools and not the database or the settings, so a pass proves nothing here.

| What you see | What to do |
| --- | --- |
| Nothing answers, and Trivet starts without a complaint | It had stopped by itself. See [Installation](#installation). |
| `SESSION_SECRET: found unset`, or another setting is missing | Put the line back into `.dev.vars` from the newest `exports/*.dev.vars`. Without a copy, run `pnpm exec rer setup --non-interactive --port PORT`. It keeps the records, the owner and the other settings, and makes a new secret. Everyone must sign in again and open invitations end. The owner uses the link that `rer preview` prints and sends the others a new invitation. Hosted, put it in a private file: `pnpm exec rer deploy --env-file FILE --set-secret SESSION_SECRET`. |
| `migration …: found unapplied` | An update stopped half way. Run `pnpm exec rer setup --non-interactive --port PORT`. It applies the rest, and says nothing if a table came back empty. So [look for lost records](#look-for-lost-records). Hosted, run the same `pnpm exec rer deploy` again. |
| `local database: found unset`, `d1_migrations: found unset` or `file is not a database` | The database is missing or damaged. Do not run setup as the message says: without a database it makes a new, empty Trivet. [Restore](#restore) the newest backup. |
| Ads answer `network_refused` and `needs` names `TRIVET_AD_NETWORK_TOKEN` | The key expired. [Replace the network token](docs/campaigns.md#replace-the-network-token). Ads keep running meanwhile. |
| The hourly job does not run | No record is lost, but open stops of ads are not sent again. See [The hourly job](#the-hourly-job). |
| A page answers 500 | Read the log. If it began with an update, [go back](#go-back). |

Afterwards check as in step 8 of [Update](#update), and tell the owner what was wrong, what was lost and what still waits for them.

### Look for lost records

1. Stop Trivet, export it, and compare it with the newest backup from before the fault: `node scripts/compare-copies.mjs exports/NAME.rer exports/now.rer --missing exports/missing.sql`.
2. `added` and `changed` are what was written since the backup. Leave them. `MISSING` is lost. `exports/missing.sql` holds the missing records of Trivet's own tables, and nothing else.
3. Put them back while Trivet is stopped: `pnpm exec wrangler d1 execute DB --local --file exports/missing.sql -y`. It adds records and changes none.
4. Export and compare once more. Then send `exports/deletions.json` to `trivet.person.delete` again, because the backup can hold a person who was deleted since. Months the owner removed with an import's undo come back too, so undo that import again.

### The hourly job

Trivet has one job of its own, at minute 23 of every hour. Since 0.1.40 it first sends every [stop that an owner or administrator pressed](docs/stop-an-ad.md) and the ad network has not confirmed, and reads the ad back, up to 20 in each run, also while agents are paused. If mail is set up, it writes once when a stop is still open and once when it is confirmed. Then it ends requests to buy or extend an ad whose last day is over, with one mail for each. It deletes the stored answers of agent calls that are older than 30 days and, since 0.1.34, the sign-in counters whose time is over. Since 0.1.37 it also asks the connected ad network whether it knows a purchase whose answer was lost, up to 20 in each run, also while agents are paused. This is a read. If a purchase that was [closed as lost](docs/campaigns.md#close-a-purchase-that-was-lost) turns up, the owner gets one mail, if mail is set up. Since 0.1.38 it removes what an import or a deletion that stopped halfway had prepared, once that is an hour old, and last it deletes sessions and sign-in links that ended more than 30 days ago. People, open invitations, the owner key and the record of sign-ins stay. Apart from those stops the job sends nothing to the ad network that buys, changes or stops an ad. Every agent call also removes old answers first. The counters wait for the next run. If it has not run for days, nothing is lost, but an ad with an open stop may have gone on running: open **Campaigns**, press **Try again now** on it, or stop it at the network. A local installation runs it only while Trivet is running. The log then has a line `Running the scheduled trigger locally: 23 * * * *` at the start and one with `"event":"scheduled"` for each run. If the first line is missing, `crons` in both `wrangler.jsonc` and `deploy.json` must hold `23 * * * *`. Correct them, then stop and start Trivet, or deploy it again if it is hosted.

## What single releases need

Read the ones after the version you have, up to the one you take. A release that is not listed needs nothing but the steps above.

### Trivet 0.1.52

From 0.1.51 follow [Update](#update) on the same database and bindings. There is no migration, new permission or reimport. For earlier versions also read each entry in between.

1. Repeat the [results read](docs/results.md#read-the-line) for the days on which you compared campaigns. On each line take `keptInherited` off `kept`, per currency. What is left came with the campaign's own label. `keptInherited` is already part of `kept`, so never add it. `omittedOrders` has the same two figures.
2. If that changes which campaign leads, tell the owner. Advice already given and saved comparisons are not changed by the update. Lines are listed by number of paid orders, inherited ones included, so the first line is not the winner.
3. If the payment tool knows the label a buyer came back on, [send that payment again with it](docs/results.md#get-the-label-onto-the-order). Never send it with a guess, because a label cannot be replaced.
4. The Claude Code block on `/agents/keys` no longer holds the key. Keys and connections made before go on working. A new key gets a connection name of its own, so [remove the old connection](docs/connect-agent.md#make-a-key-for-your-own-agent) yourself after you stop its key.

**Undo.** Pause incoming changes, let work finish and back up the latest store. Follow [Go back](#go-back) with signed 0.1.51 on that store. Keep migration 0038 and restore or replay nothing. `inheritedPayments` and `keptInherited` disappear and the other figures stay the same. The older `/agents/keys` puts the key in the Claude Code command again, so make no new connection there. Keys made on 0.1.52 go on working.

### Trivet 0.1.51

From 0.1.50 follow [Update](#update) on the same database and bindings. Keep the files and receipt revisions. There is no migration, new permission or reimport. For earlier versions also read each intervening entry.

1. Repeat the [results read](docs/results.md#read-the-line) for the same company days. For each currency, add the `received`, `refunded` and `kept` amounts in `omittedOrders.money` to the corresponding displayed totals **once**. `moreLines` counts labels. It tells you neither how many orders they had nor which ad to credit. Keep `unknownSource` separate and count its examples only through its subtotal. Check `gaps`. With incomplete coverage, known receipts can be short and `null` means unknown.
2. Reopen saved comparisons by ID. In **Match sales evidence**, follow a repeated row to the row that counted it. Check both against billing by receipt ID, deal, contact, campaign, payment date, signed amount and currency. A different contact can leave a row open. Conflicting payment dates or amounts can withhold the refund. Missing identity or extra sales stages can leave a copy open. A changed inquiry day in the same month or a blank campaign or payment date can pass as a repeat.
3. Compare like periods. Orders use payment days and cumulative refund revisions. A saved comparison uses the interaction month and one negative receipt per actual refund, each with its own ID. If the file was wrong, [revise the sources](docs/revisions.md#revise-sources) and check both saved IDs. Preserve the original decision. Reconcile with billing before acting. Do not replay payments, refunds or imports to recover a missing subtotal or clear a warning.

**Undo.** Pause incoming changes, let work finish and back up the latest store. Follow [Go back](#go-back) with signed 0.1.50 on that store. Keep later decisions, the current order records and migration 0038 with its `refund_revision` column and `trivet_preserve_refund` trigger. The extra subtotal disappears and the repeated row can look unmatched again. Use billing for the full figures. On returning to 0.1.51, reopen the same IDs and check the same days and currencies before resuming.

### Trivet 0.1.50

From 0.1.49 follow [Update](#update) on the same database and bindings. No migration, reimport or new permission is needed. From an earlier version read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

1. Refresh `tools/list`. Reopen the affected IDs and export fresh comparisons. An earlier CSV can show a false $0 and omit an unrelated ad’s return. Recheck any advice based on those figures with the person who made the decision. Recorded choices and reasons stay as written.
2. Check **Match sales evidence → Withheld amounts** for the receipt ID and rows. In `trivet.history.preview` look for `pendingReceipts` on the month, `was` and totals. In `trivet.decision.list`, use the month and the affected ads in `byAd`. A blank CSV net or a `null` amount means unknown. Keep a counted zero. Never add a withheld amount to receipts.
3. Compare each ad’s `returnAtLeast` and `returnAtMost` over the same months and currency. A missing limit is unknown. With $100 spent, an undated $120 leaves 0.00× to 1.20× possible, so a separate 1.10× cannot settle the choice. An undated refund moves the lower limit. Leave foreign amounts in their own currency. If an inquiry came after the sale, check every ad the receipt could belong to.
4. Confirm the date, signed amount and currency with billing. Keep the receipt ID and [revise the sources](docs/revisions.md#revise-sources). For an untouched imported month, preview the corrected files before importing with `update: true`. Repeating those files leaves the same month in place. For a decision someone made, review the correction with them.
5. Reopen both IDs. Use `trivet.decision.list` with `cursor: "reviews"`, the revised `decisionId` and the original `compareTo`. Report a higher matched return only when its lower limit exceeds the other upper limit. A `null` change in `matchedNetMicros` means no gain can be inferred from the earlier figure.

**Undo.** Follow [Go back](#go-back) to signed 0.1.49. Keep the same store, migration 0038, its `refund_revision` column and its `trivet_preserve_refund` trigger. Earlier and corrected versions still open. Avoid decisions on incomplete receipts there. Old saves can again show $0 received, and 0.1.49 can give an unrelated ad the wrong limits. Return to 0.1.50, reopen the same IDs, check the choices and export fresh copies.

### Trivet 0.1.49

A receipt ID with neither a payment date nor an amount now leaves the return of its ad unknown instead of 0. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.48 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

After the update:

1. Refresh `tools/list` and reopen any comparison before you use its figures. Export a fresh CSV, because a copy from 0.1.48 keeps the false 0.
2. Look for `pendingReceipts: true` on the months of `trivet.decision.list` and on the months, `was` and `totals` of `trivet.history.preview`. The page links the row under the campaign table, and **Match sales evidence → Withheld amounts** lists them all.
3. Take back any advice to stop, cut or raise an ad that rested on a 0.00× or a `returnAtMost` from such a month. The update corrects no report you already sent and changes no recorded choice. Tell the person who decided, and let them decide again.
4. Give counted money as counted so far. Leave the return and both limits unknown, and name no winner that depends on them. Never fill the gap with 0 or with Booked.
5. Ask billing for the payment date and the signed amount of that receipt ID, then [revise the sources](docs/revisions.md#revise-sources) under the same ID. Report the amount now on record. The change in `matchedNetMicros` stays `null`, because the start was unknown. Sending the corrected file again changes nothing.
6. Some sheets hold an invoice number under Receipt ID before anyone has paid. Those ads now read as unknown. Leave Receipt ID empty until there is a payment, and the order counts as unpaid.

A receipt with only a date or only an amount reads as in 0.1.48: withheld, with a net that can show $0.00. These readings rank no ads and prove no lift.

**Undo.** Follow [Go back](#go-back) to signed 0.1.48 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger. Every record made on 0.1.49 stays and opens. Decide nothing about an ad with an incomplete receipt there:

- For months saved before 0.1.49 it shows $0.00, 0.00× and the false limits again.
- For months saved on 0.1.49 it withholds the return, but the page prints the unknown net as $0.00.

After you take 0.1.49 again, reopen the same IDs. The unknown returns are back, and nothing has to be repaired.

### Trivet 0.1.48

Money and sales stages that a file never measured now read as unknown instead of 0. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.47 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

After the update:

1. Refresh `tools/list` and reopen any comparison before you use its figures.
2. Look again at every gain in cash that was reported from a month whose first sales file had no **Payment date** and **Amount** columns, or a receipt ID without a date and an amount. Read the pair with `trivet.decision.list`, `cursor: "reviews"` and the later `decisionId`, and `compareTo` for another baseline. If the campaign's change in `matchedNetMicros` is `null`, withdraw the gain. Say what is on record now and that the amount before is unknown. The update rewrites no saved record and corrects no report you already sent.
3. Read `null`, an empty CSV cell and — as unknown, and 0 as counted. `qualified`, `won` and `booked` are `null` if the file has no such column, or if no sales row names the campaign. A sum with an unknown part is `null` too. Never put 0 in its place before adding up or comparing.
4. Beside `noPayments: true` every 0 received is only a default. That goes for `received` and `was.received` in `trivet.history.preview` and for `receivedMicros` in `trivet.decision.list`. `totals.receivedMicros` has no mark of its own, so check its months. A month without any sales row has no mark either.
5. Before you compare ads within a month, look for receipts that have an ID but neither a date nor an amount. The comparison of two saved IDs treats them as unknown. The page, the CSV line of the campaign and `byAd` still count them as nothing received, with `returnAtMost` as if nothing could come. Complete the receipt or take it out with **Revise sources**, then compare.
6. When you send old files again with `update`, a month can get one new version because it now reads differently, also if its spend and activity are the same. The original keeps its ID and stays readable. The same files a second time change nothing.

These readings say what the evidence supports. They rank no ads and prove no lift.

**Undo.** Follow [Go back](#go-back) to signed 0.1.47 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger, and go on numbering refunds as [0.1.43](#trivet-0143) describes. Every record made on 0.1.48 stays and opens. Report no gain or stage count from 0.1.47:

- It shows the old $0 start and the false gain again.
- For a month that 0.1.48 saved from a file without stage columns, it prints `null` beside the campaign and 0 in the totals. Both mean unknown.
- `trivet.history.preview` has no `noPayments` there, and sending unchanged files with `update` can save another version of a month.

After you take 0.1.48 again, reopen the same IDs. The unknown starts are back, and nothing has to be repaired.

### Trivet 0.1.47

The guide to [handing over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) now keeps a later page check apart from the original capture. The program is that of 0.1.46. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.46 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

To come back to a handover:

1. In a fresh shell in the checkout root set `desk` to the original folder, in quotes. A folder from 0.1.45 or 0.1.46 works unchanged.
2. For the original seven rows of the exercise, run `unset visit` and then **Reopen the file**.
3. For a later check, save a new visit file with the third block and keep `pairs.json` as it is. Set `visit` to that file, not to the folder, and run **Reopen the file** again.
4. Read `page` and `note` as the original capture, and `checkedPage` and `checkedNote` as the read at `checkpoint`. Compare the words, both addresses, the revision, the reference and the time of each. `current: []` does not compare the words.
5. Leave a null note, a null page and `destination_unobserved` as unknown. Do not copy words from another row.

A visit file holds one read for each pair. Save another file for another capture. Each run reads `pairs.json` and one visit file. It does not compare one visit with another, so keep every file and compare their times and notes yourself. Trivet stores none of these files.

**Undo.** Follow [Go back](#go-back) to signed 0.1.46 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger. Records, comparisons and checks stay as they are, and only this guide is lost. Keep `pairs.json` and every visit file, each as its own file. The 0.1.46 guide replays `pairs.json` and does not read visit files, so there compare the later evidence with the original by hand.

### Trivet 0.1.46

The guide to [handing over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) now prints the folder that its second command needs. The program is that of 0.1.45. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.45 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

To reopen a handover, open a fresh shell in the checkout root, set `desk="/path/to/the printed folder"` with the quotes and run the second command. The folder contains `pairs.json`.

A handover made with 0.1.45 has the same form. Keep its folder and the original JSON unchanged. The path that 0.1.45 printed ends in `/pairs.json`: set `desk` to its parent folder, without that ending. `ENOTDIR` means that `desk` still names the file. The records are not damaged, so do not make them again. The handover rules under [0.1.45](#trivet-0145) still apply, also for a file from 0.1.44.

**Undo.** Follow [Go back](#go-back) to signed 0.1.45 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger. Records, comparisons and checks stay as they are, and only this guide is lost. Keep the exercise folder and the original JSON. The 0.1.45 guide prints the file again, so go on using its parent folder for `desk`, not `pairs.json`.

### Trivet 0.1.45

The guide to [handing over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) now covers captures that disagree. The program is that of 0.1.44. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.44 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

For each handover:

1. Pass on every saved pair with its exact target and address, the requested and the resolved one, the copy and page revisions, and the original notes word for word. Leave an unknown value null.
2. Keep three times apart: `observed.at` for the ad, `destination.evidence.at` for the page capture and `at` for the filing. Never change one to settle an order.
3. If captures with the same time disagree, pass on all of them as unresolved. Their IDs order the display only. Get a later capture. It answers for the page from then on, not for the time of the conflict.
4. `previous: null` with `changed: []` means that there was nothing to compare. Even with a predecessor, `changed` does not compare the words of the notes.
5. `offerListed: true` means that the label was on the dated list. Let a person compare the words of the ad with the notes. Without a note the claim is unverified.

Trivet stores none of this. Keep the JSON and the notes where the company keeps its records. A file saved with the 0.1.44 example is a plain list of pairs. Keep it unchanged. For the new second command make a copy of the form `{"bindings": [that list], "notes": {"PAGE_REF": "original note"}}`, where `PAGE_REF` is the pair's `destination.evidence.ref`. Add only notes you really have.

**Undo.** Follow [Go back](#go-back) to signed 0.1.44 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger. Records, comparisons and checks stay as they are, and only this guide is lost. Keep the original records, the JSON files and the new handover notes. The second command of the 0.1.44 guide reads the plain list, so give it a copy of `bindings`.

### Trivet 0.1.44

[An old form can no longer replace a newer comparison](docs/revisions.md#return-after-a-correction), and `destination.check` tells a page captured late from the current offer. No migration, setting, binding or scope, and rer stays at 0.2.282. From 0.1.43 follow [Update](#update). From earlier versions read the entries you crossed and apply every missing migration through `0038_refund_revision.sql`.

After the update:

1. Refresh `tools/list` and reopen any comparison that was open in a browser before you edit it.
2. Look for months in which an old form already put wrong figures back. In each month that was corrected, open the revision switcher and compare the current version with the one before it and with the original receipts, also if both have the same sales cutoff. The update repairs none of them.
3. If the corrected version was replaced, open it, choose **Restore this revision** and review the decision again. If people disagree about a receipt, leave every version as it is and let the person who keeps the books settle it before anyone restores or ranks ads.
4. An agent that gets `revision_conflict` checks its original key with `recordKey`, reads the current comparison and decides again. It must not put old figures under the newer ID or leave out `review.supersedes`.
5. For ads that are only text, include all saved pairs in `destination.check` and read `textHistory`. An unknown page status is now `destination_status_unknown` there instead of `destination_unreachable`. A pair that passed on 0.1.43 can now be superseded, or need a capture taken after the text was seen. [Hand over text and page versions](docs/creative.md#hand-over-text-and-page-versions-offline) has the commands. Keep the JSON yourself.

**Undo.** Finish or close all open edits and let agents record nothing. Then follow [Go back](#go-back) to signed 0.1.43 on the same database. Hosted, `pnpm exec rer deploy --put-back VERSION_ID` can serve it, because both versions have the same migrations. Keep migration 0038, its column and trigger, and go on numbering refunds as [0.1.43](#trivet-0143) describes. Use 0.1.43 only to read comparisons:

- It reads every comparison, decision and restore made on 0.1.44.
- It accepts a save from an old form again, and corrected figures can be lost without a message.
- It gives no `textHistory`, and an old page captured late can pass as current. Keep the JSON and repeat the check on 0.1.44.

After you take 0.1.44 again, open the current version of each month, check its refunds and ID, and only then let people and agents save.

### Trivet 0.1.43

[A refund total can be corrected](docs/results.md#correct-a-cumulative-refund), also to a lower one or to zero. No setting, binding or scope, and rer stays at 0.2.282.

One migration. `0038_refund_revision.sql` adds one empty column to the orders and a trigger that protects numbered refund totals. It changes no order. Apply it once, before the new version serves, as the steps of [Update](#update) do. From earlier versions read the entries you crossed and apply every missing migration through 0038.

After the update:

1. Feeds that send no `refundRevision` go on as before, and the highest total stands. Change nothing if no refund was reported too high.
2. To correct a refund, have the source of the payment number its changes and send the right total with `refundRevision`. Every program that reports refunds for that payment must send numbers from the same sequence first.
3. From then on number every change to that payment, real further refunds included. Trivet answers 409 to a refund without a number, with an older one, or with another total under the same number, and changes nothing. Read the source again before you answer a 409 with a higher number.
4. Read the line again with `trivet.results.read`. Saved comparisons do not change by themselves. [Save a fresh one](docs/results.md#verify-and-save-the-correction) from the corrected receipts, with `review.supersedes` set to the old ID.
5. Correct commission separately where it is recorded. Hold any ranking of ads while a refund that could change it is uncertain.

A backup made before the update can be restored into this version. It holds no numbers, so send the latest number and total of every corrected payment again after such a restore, before old messages can arrive.

**Undo.** Stop sending numbered refunds first, and keep every later change to those payments in a queue at the source. Then follow [Go back](#go-back) to signed 0.1.42 with its step 4, which copies `0038_refund_revision.sql`. Keep the database, the column and the trigger. Hosted, `rer deploy --put-back` does not cross this release, so run `rer deploy` as described there. On 0.1.42:

- Corrected totals stay, and an old higher total for them gets 409.
- `refundRevision` is refused with 400. No refund total can be lowered, and a payment that already has a number can take no further refund, not even a real one. A total that is the same or lower gets 200 and changes nothing, so do not read that 200 as a correction.
- Payments, and refunds of payments without a number, work as before.

**Results** misses the queued refunds until then, so do not rank ads that they touch. After you take 0.1.43 again, send the latest number and total of each queued payment and check the lines. The migration is not applied a second time.

For the rehearsal, keep the built `dist/server` of 0.1.42 outside the checkout, build this version and run `TRIVET_PARENT_42=/path/to/server node --experimental-strip-types --test tests/results-line.test.mjs`.

### Trivet 0.1.42

From 0.1.41 follow [Update](#update). The database, bindings, settings, scopes and rer 0.2.282 stay the same. From earlier versions read the entries you crossed and apply all missing migrations through `0037_erased_events.sql` before starting the new Worker.

1. Refresh `tools/list`. If a request waiting for approval closes with `approval_evidence_changed`, preview the current evidence and submit it again for a new decision.
2. Send the newest files to `trivet.history.preview`. A month can now read differently even if the files are unchanged. Compare each `differs` with `was`. Check repeat customers, signed refunds and any payments without a deal against the [original inquiry](docs/exports.md#sales-and-payments).
3. Follow [Move in](docs/move-in.md) to send `trivet.history.import` with `"update":true` and a fresh key. A changed import gets a new version. Repeating those files with the same cutoff makes no further change. A month already decided on or revised by hand keeps its saved figures. To correct one, open that comparison and [revise the sources](docs/revisions.md), or use `trivet.decision.record` with `review.supersedes` set to its ID.
4. Check the current month and its CSV, then **All months by ad** or `trivet.decision.list` with `from` and `to`. Check both ends of the return range and any unconfirmed balances. Previously saved comparisons retain their original matches. In `trivet.results.read` check visits and requests separately. A partial breakdown can leave either unknown.
5. Before the next launch, read each landing address again and run `destination.check` as in [Check current destination](docs/creative.md#check-current-destination-rights-and-placements). An address that passed on 0.1.41 can now return `tracking_duplicate` with the label in `parameter`, and a live placement on it is listed under `stops`. Find what adds the second copy, such as the ad's own address, a short link or a redirect, and leave the label there once. Then check a new read of the address. Inquiries that already arrived without their campaign stay as they were recorded.

**Undo.** To reverse an import, use its `importId` as `undo` in `trivet.history.import`, newest first. Months revised since are kept. To reverse the program, follow [Go back](#go-back) to signed 0.1.41 with the same database and bindings. For a hosted installation on the same migrations, use `pnpm exec rer deploy --put-back VERSION_ID`. Keep migration 0037 and the records written since the update. The old program can credit a later inquiry for an earlier sale and show a single return where a refund is in doubt. Check those orders by hand before acting or repeating an import. In **Results** it can show 0 for a label it never reached, and one failed read hides every count, so check a 0 in the analytics tool. It also calls an address ready when a required label is repeated with the same value, so look for repeats yourself before a launch.

### Trivet 0.1.41

**All months by ad** adds up what each ad cost and brought, and weekly imports and the deletion of a customer are more exact. No setting, binding or scope, and rer stays at 0.2.282.

One migration. `0037_erased_events.sql` repairs what the agent reads after a deletion. From 0.1.34 on, a deletion erased the request that had waited for a yes and left its events, if the stored answer of that request named the customer, as a monthly decision does, or an import with the customer in its notes. After that `trivet.events.list` answered `execution_failed` on every call. The migration empties the events of requests that are already erased, so the list answers again, and nobody has to be deleted once more. It adds two triggers and no table, and leaves every other event as it is. The steps of [Update](#update) apply it.

From 0.1.40 there is nothing to decide first. Keys, people, sessions, Pause and Stop go on as before. Refresh `tools/list`: the descriptions of `trivet.decision.list`, `trivet.decision.record`, `trivet.history.import` and `trivet.history.export` say more, and no field was taken away.

Before the update, answer what waits. These requests close as `approval_evidence_changed` on a later yes, because their pages now read differently: `trivet.person.delete`, a budget with no new spend that names money spent elsewhere, and an import, an update or a monthly decision whose sales this version counts differently. Nothing runs, and the agent asks again.

After the update:

1. Send the past months again with the newest files and `"update":true`, as in any week. Months that 0.1.40 counted differently get one new version, such as those of customers who asked in two months, who counted in neither before. `was` holds the old figures, so tell the owner what changed. Sent once more, the same files change nothing. A month that somebody decided on keeps its figures. See [Move in](docs/move-in.md#bring-the-history-in).
2. Open **All months by ad** under **Saved comparisons** with the owner. If orders name no ad, ask where those customers came from before an ad is stopped or raised.
3. If customers were deleted on an earlier version, a payment that names only their job, receipt or click number is not recognised as theirs. [People deleted before Trivet 0.1.41](docs/delete-a-person.md#people-deleted-before-trivet-0141) has the steps.
4. If customers were deleted on an earlier version, call `trivet.events.list` once without `after`. It answers again, also with what happened while it failed.

A backup made before the update can be restored into this version. The restore repairs the events as well, so `compare-copies.mjs` names those of erased requests as changed.

Tell the owner that this was tried with invented files on a local database only, never with a real Meta or Google account or a real deployment.

From an older version, follow [Trivet 0.1.38](#trivet-0138) and the ones before it, which add migrations and close some requests. The steps of [Update](#update) add every missing table before the new version serves.

Undo: 0.1.40 has the same tables and reads every month as it was saved.

1. Follow [Go back](#go-back) with its step 4, which copies `0037_erased_events.sql`. Never remove the migration. With it the events stay readable on 0.1.40, also after another deletion there. Hosted, `rer deploy --put-back` does not cross this release, so run `rer deploy` as described there.
2. Leave the Campaign ID blank there where it says `none`. 0.1.40 takes `none` for a campaign it does not know.
3. Save sales files with commas. 0.1.40 refuses semicolons.
4. Take the payments of deleted customers out of the sheet yourself. 0.1.40 does not recognise one that names only a job, receipt or click number.
5. A month that an update on 0.1.40 changes counts customers who asked in two months in neither again. The next update after the return puts that right.

For the [rehearsal](tests/release-40-return.mjs), keep the built `dist/server` of 0.1.40 outside the checkout, build this version and run `TRIVET_PARENT_40=/path/to/server node --experimental-strip-types --test tests/release-40-return.mjs`. [The one for deletions](tests/release-40-deletion-return.mjs) runs the same way.

### Trivet 0.1.40

An owner or administrator can [stop an ad](docs/stop-an-ad.md) without an agent. No migration, setting, binding or scope, and rer stays at 0.2.282. The store stays at 0036. A person's stop is saved with the decisions of the campaign.

From 0.1.39 there is nothing to decide first. Keys, people, sessions and Pause go on as before. Refresh `tools/list`: `trivet.campaign.apply` has the new op `take_back` with the field `request`. Other calls work as before.

Waiting requests stay good, with two exceptions. [The hourly job](#the-hourly-job) ends requests to buy or extend an ad whose last day is over, with `last_day_passed`. If a person stops an ad while a purchase that looks like it waits, that purchase has to be asked again.

[The hourly job](#the-hourly-job) now also sends a stop that the network has not confirmed. Check after the update that it runs.

Tell the owner that the stop was tried with a simulated ad network only, and that ads bought directly at a network are not listed in Trivet.

From an older version, follow [Trivet 0.1.38](#trivet-0138) and the ones before it, which add migrations and close some requests. The steps of [Update](#update) add every missing table before the new version serves.

Undo: confirm open stops first. 0.1.39 has the same tables, but it does not send an open stop again.

1. Read `trivet.campaign.read` and look for `stoppedByPerson` with `confirmed: false`. For each one, press **Try again now** on the page of the ad, or stop the ad at the network.
2. If one stays open and you have to go back, tell the owner which ad may still be running. In 0.1.39 an agent can stop it with `trivet.campaign.apply` and op `stop`.
3. Tell your agents which ads a person stopped. 0.1.39 lets an agent buy a copy of such an ad if company policy allows it.
4. Follow [Go back](#go-back) without its step 4. Hosted, `rer deploy --put-back` works.

An open stop stays saved. When you come back to 0.1.40, the hourly job goes on with it.

For the [rehearsal](tests/release-39-return.mjs), keep the built `dist/server` of 0.1.39 outside the checkout, build this version and run `TRIVET_PARENT_39=/path/to/server node --experimental-strip-types --test tests/release-39-return.mjs`.

### Trivet 0.1.39

The tool works as in 0.1.38. Only the public site, the guides and the README changed. No migration, setting, binding or scope, and rer stays at 0.2.282. The store stays at 0036.

From 0.1.38 there is nothing to decide and nothing to ask again: requests that wait stay good, and keys, people, sessions, Pause and Stop go on as before. From an older version, follow [Trivet 0.1.38](#trivet-0138) and the ones before it, which add migrations and close some requests. The steps of [Update](#update) add every missing table before the new version serves.

Undo: 0.1.38 has the same tables. Follow [Go back](#go-back) without step 4. Hosted, `rer deploy --put-back` works. Nothing has to be answered first, and nothing closes in either direction.

For the [rehearsal](tests/release-38-return.mjs), keep the built `dist/server` of 0.1.38 outside the checkout, build this version and run `TRIVET_PARENT_38=/path/to/server node --experimental-strip-types --test tests/release-38-return.mjs`.

### Trivet 0.1.38

One migration. `0036_staged_comparisons.sql` adds the table in which an import or a deletion prepares its months before it saves them all at once. Apply it before the new Worker. Without it, imports of past months, deletions of a person and [the hourly job](#the-hourly-job) fail. The steps of [Update](#update) add it. rer goes to 0.2.282. The copies of Agent Door, sign-in, first owner, demo label and Business settings are those of Base `rer-v0.2.282`, commit `a4492b07`. No new scope. One new setting is optional: `RER_IMPORT_DOOR=off` keeps agents from bringing records in while Trivet is linked to a Business, whatever the owner chose.

Before the update, answer what waits. These requests close as `approval_evidence_changed` on a later yes, because their pages now read differently: every `trivet.campaign.apply`, a budget that names money spent elsewhere, an import of past months, an update or undo of one, and a monthly decision. Nothing runs, and the agent asks again. A budget without such money, `trivet.person.delete` and `trivet.campaign.decide` stay good.

After the update:

1. Reload open pages. Keys, Business grants, people and sessions go on as before.
2. If Trivet is linked to a Business, the owner looks at **Records coming in** on **Agents**. It is on. While it is off, imports and monthly decisions answer `imports_closed`. See [If records coming in is off](docs/move-in.md#if-records-coming-in-is-off).
3. If purchases were closed as lost on 0.1.37, look at **Campaigns** after the hourly job has run. One that the network names now counts its cap again, also if the network's answer cannot be used. Then read what is left of the month again.
4. Where mail works, a new key at `/agents/keys` needs a sign-in with a mailed link or an Open from the Business in the last 10 minutes.
5. An agent with 200 requests waiting gets `too_many_waiting` for the next one. Nothing is lost: the owner answers some of them first.

Undo: answer what waits on 0.1.38, then follow [Go back](#go-back) with the added file. Never remove it or its table. `rer deploy --put-back` does not cross this release. On 0.1.37:

- Requests of the kinds above that were asked for on 0.1.38 close as `approval_evidence_changed` on a yes. Those that nobody answered meanwhile are good again when 0.1.38 returns.
- **Records coming in** is gone and does not hold. If the owner had turned it off, let the policy hold or block `sensitive` before you go back.
- Months from a large sales file stay readable, but a file of that size can fail with nothing saved. Send fewer months or rows in one call.
- A closed purchase that the network names in an answer Trivet cannot use stays uncounted, if it was not found before. So look at the network's own page for purchases closed as lost.
- A backup made there can be restored into 0.1.38.

For the [rehearsal](tests/release-37-return.mjs), keep the built `dist/server` of 0.1.37 outside the checkout, build this version and run `TRIVET_PARENT_37=/path/to/server node --experimental-strip-types --test tests/release-37-return.mjs`.

### Trivet 0.1.37

Three migrations. `0035_lost_purchases.sql` adds the table of lookups for purchases without an answer. Without it no campaign can be read or bought. `0033_orders.sql` adds the table of paid orders. Without it, `trivet.results.read` and `POST /api/orders` fail. `0034_business_open.sql` adds a table of short-lived marks. With it, an owner who opens Trivet from the Business shows that they are there. The steps of [Update](#update) add all three. rer goes to 0.2.281. The copies of Agent Door, sign-in, first owner and demo label are those of Base `rer-v0.2.281`, commit `7b5c051624c58c85f62ae015b589529afaac9a42`. No new scope. `trivet.results.read` is a new tool under `campaigns:read`.

Six new settings are optional: `TRIVET_ORDERS_KEY`, `TRIVET_VISITS_URL`, `TRIVET_VISITS_KEY`, `TRIVET_VISITS_SITE`, `TRIVET_VISITS_GOAL` and `TRIVET_TIME_ZONE`. [Results](docs/results.md#connect-it-once) says what each holds. With none set, the door answers `503 orders_not_connected` and the line shows what is unknown.

After the update:

1. Reload open pages. Business grants, installer keys, people and waiting requests go on as before.
2. The owner can let the agent on their own computer in at `/agents/keys`. See [Connect your agent](docs/connect-agent.md#make-a-key-for-your-own-agent).
3. If Trivet is linked to a Business, everyone who was signed in before the update signs in once more before the next yes: the owner by opening Trivet from the Business, anyone by a link by mail. An older session can read, but a yes answers `person_proof_required`.
4. If your policy holds reports for a yes, have the agent collect approved reports before the update, or ask again after it. `trivet.campaign.read` and `trivet.campaign.google_inventory` now name every row, so an answer approved on 0.1.36 ends with `approval_evidence_changed`. The same holds after going back. From then on these two and `trivet.results.read` are read again with their present figures, and refuse in the same way if a row was added or is gone since the yes.
5. Look at **Campaigns** for purchases without an answer. From the first empty lookup on, each can be [closed as lost](docs/campaigns.md#close-a-purchase-that-was-lost) after a day.

A backup holds the orders and what was closed as lost. After a [restore](#restore), have each payment tool send again what it sent since the backup. An order that is already there counts once. Keys from `/agents/keys` are not in the archive, so the owner makes new ones.

Undo: answer waiting ad requests, then follow [Go back](#go-back) with the three added files. Never remove them or their tables. `rer deploy --put-back` does not cross this release. 0.1.36 starts without the files, but `rer export` then refuses with `migration_ledger:unknown`. On 0.1.36:

- Payment tools get 404 from `/api/orders`, and `trivet.results.read` is gone. The recorded orders stay. After the return, have the tools send again what they gave up on.
- `/agents/keys` answers 404 and every key made there gets 401. So give an agent that has to go on an [installer key](docs/connect-agent.md#get-access-with-an-installer-key) first. The keys work again after the return, until their day. To end one for good, stop it before you go back.
- A purchase, a higher cap or a later end date that was asked for on 0.1.37 closes as `approval_evidence_changed` on a yes. Nothing is bought, and the agent asks again.
- A purchase closed as lost counts its full cap again, and nobody can close one. Nothing looks for it by the hour, but a read of its `id` does. The closing is kept for the return.
- People, Business grants, other waiting requests and `trivet.person.delete` work as before. Requests that nobody answered meanwhile are good again when 0.1.37 returns.

For the [rehearsal](tests/release-36-return.mjs), keep the built `dist/server` of 0.1.36 outside the checkout, build this version and run `TRIVET_PARENT_36=/path/to/server node --experimental-strip-types --test tests/release-36-return.mjs`.

### Trivet 0.1.36

No migration, new setting, new binding or new scope. The store stays at 0032 and rer stays at 0.2.278. Approval pages say more, an ended campaign needs the authority of a resume to start again, and large files need less memory.

Before the update:

1. Decide who may start ads. A later end date that makes an ended campaign run again is now classed `live`, as `resume` is. A policy that holds `live` holds it, and one that lets agents do `live` acts alone lets it through.
2. Open **Agents** and answer the waiting requests in the first row below. Afterwards they close as `approval_evidence_changed`, because their page now says more. Nothing runs, nothing is bought, and the agent asks again with a new `idempotency_key`. The others wait on and run once when somebody says yes.

| After the update, a yes to a request from before it | Requests |
| --- | --- |
| Closes it, and nothing runs | a monthly decision; an import, update or undo of past months; a deletion; a revision of a budget; a campaign decision with inquiries that belong to other sources or lie outside its window; a later end date for an ended campaign; a pause of a Google campaign by its ID; any request whose names or texts hold unusual spaces or invisible characters |
| Carries it out once | a campaign purchase, resume or other change; a new budget; a campaign decision without such inquiries |

After the update:

1. Reload open pages.
2. If a purchase at your own broker answered `network_refused` with HTTP 408 before the update, look for the campaign at the broker. It may exist there although Trivet does not count it.
3. For **Look for lost records**, give `--missing` the name of a new file. The script no longer writes over one.

Undo: 0.1.35 has the same tables, and both versions read each other's records. Answer the waiting requests in the first row above first, because 0.1.35 closes them in the same way. Then follow [Go back](#go-back) without step 4. Hosted, `rer deploy --put-back` works, because both versions have the same tables. On 0.1.35 a later end date starts an ended campaign again without asking for `live`, and the pages show less, so look at the campaign or the month itself before you say yes. Requests that nobody answered meanwhile are good again when 0.1.36 returns.

For the [rehearsal](tests/release-35-return.mjs), keep the built `dist/server` of 0.1.35 outside the checkout, build this version and run `TRIVET_PARENT_35=/path/to/server node --experimental-strip-types --test tests/release-35-return.mjs`.

### Trivet 0.1.35

Migration `0032_agent_standing_approvals.sql` adds the table of lasting approvals. Apply it before the new Worker serves. The steps of [Update](#update) do that. Trivet sends customers nothing, so the table stays empty. rer goes to 0.2.278. The copy of Agent Door is that of Base `rer-v0.2.278`, commit `8a5c7310c9b7404551e078050b19ea5224831b74`. No new scope. `trivet.history.export` is a new tool under `decisions:read`.

`RER_AGENT_INSTALLER_KEYS` is a new optional setting of a hosted deployment that stands alone. [Connect your agent](docs/connect-agent.md) says how to make it. Without it nothing changes.

Before the update, answer the waiting requests under **Agents**. A campaign purchase, a change or resume of a campaign, a monthly decision and a past-month import or its undo can close as `approval_evidence_changed` when they are answered afterwards, because their page now says more. Nothing runs and nothing is bought. The agent asks again with a new `idempotency_key`. A waiting budget or deletion runs as before.

After the update:

1. Read the company's `external` rules on **Agents** or in Business. An ad is public, and those rules decide about it as before.
2. Months that were brought in once can now be brought up to date with `"update":true`. See [Move in](docs/move-in.md#bring-the-history-in).
3. Before the next import, take everyone who was deleted out of the sheet. The answer names the rows.

Undo: first take back on 0.1.35 any update of past months you do not want, because 0.1.34 cannot and keeps the updated month as the current one. Answer the waiting requests of the kinds above, because 0.1.34 closes them in the same way. Then follow [Go back](#go-back) with the added file. Keep the file and its record in `d1_migrations`. `rer deploy --put-back` does not cross this release. On 0.1.34:

- An agent has to pause a rejected ad before it can change it, a day without a figure is only a missing line, and there is no export of past months.
- `trivet.person.delete` fails with `execution_failed` and deletes nobody if a stored answer names the customer, as it does for 30 days after somebody typed the name in a reason. The cause is that 0.1.34 does not know the added table. So delete who asked for it before you go back. If somebody asks later, stop Trivet and save the records. Check that `SELECT count(*) FROM agent_door_standing_approvals` gives 0, run `DROP TABLE agent_door_standing_approvals`, and send the deletion again with a new key. Local: `pnpm exec wrangler d1 execute DB --local --command "…" -y`.
- Before 0.1.35 serves again, run the file once if you dropped the table: `pnpm exec wrangler d1 execute DB --local --file migrations/core/0032_agent_standing_approvals.sql -y`. The update does not, because the database records it as applied.

Requests that nobody answered meanwhile are good again when 0.1.35 returns. For the [rehearsal](tests/release-34-return.mjs), keep the built `dist/server` of 0.1.34 outside the checkout, build this version and run `TRIVET_PARENT_34=/path/to/server node --experimental-strip-types --test tests/release-34-return.mjs`.

### Trivet 0.1.34

No migration, new setting, new binding or new scope. The store stays at 0031 and rer stays at 0.2.273. Agents get two new tools, `trivet.person.find` and `trivet.person.delete`, for a [customer who asks to see or delete their data](docs/delete-a-person.md). Deleting is in the destructive class, so check what your policy does with that class before an agent uses it.

Before the update:

1. Make a new backup with all steps of [Back up](#back-up), even if you have one. An archive alone, without the settings and the program, does not bring Trivet back when the computer is lost. If an earlier update was ever cut off half way, also [look for lost records](#look-for-lost-records) with the newest backup from before it. The script comes with this release: `git show NEW:scripts/compare-copies.mjs > exports/compare-copies.mjs`.
2. Open **Agents** and answer every waiting request to save a budget, record a decision, import past months or undo an import, and to decide on a campaign. 0.1.33 shows only a part of what such a yes saves. If the page does not tell you enough, reject the request and have the agent ask again after the update. A request of these kinds that still waits after the update may answer `approval_evidence_changed`. Nothing runs, and the agent has to ask again with a new `idempotency_key`. A waiting campaign purchase or change keeps waiting. Do this before any **Pause agents**, because Pause closes every waiting request.

After the update:

1. Reload open pages. The page of a new budget request lists its rationale, its revisit date and any money outside Trivet.
2. If you use your own ad broker (`TRIVET_AD_NETWORK=http`) and **Campaigns** ever showed the connection token in a network note, [replace the network token](docs/campaigns.md#replace-the-network-token) and have the broker end the old one. The update does not remove a note that is already saved, so the old token stays readable there until the broker reports a newer version of that campaign.
3. If a campaign at your own broker has a carriage return in its name, its spend was missing from the `historyCsv` of a spend read. Read that month again and record a new decision that replaces the old one. The update changes no saved decision.
4. A company that wants a person's yes before ads start holds `money` or `external` in its policy, not only `live`. A launch is classed `money` and `external`. Keep `live` held as well, because `resume` is classed `live` alone.
5. After you delete a customer, save the `deletions` list, make a new backup and delete the older ones you no longer need. An older one still holds the customer.

Undo: 0.1.33 has the same tables, and both versions read each other's records. First answer the waiting requests of the kinds above on 0.1.34, because 0.1.33 closes them in the same way. Requests that nobody answered meanwhile are good again when 0.1.34 returns. Keep the hourly job, the new broker token and `exports/deletions.json`. A deleted customer stays deleted, but 0.1.33 cannot delete anyone, so do not restore an older backup or import an old export there. 0.1.33 can save a network note with the token again. It can also refuse to change or resume a campaign whose note 0.1.34 withheld, with `campaign_unconfirmed`, until the broker reports a newer version of that campaign. Pause and stop work. For a restore, use the steps and the script of 0.1.34.

### Trivet 0.1.33

No migration, new setting or new binding. The store stays at 0031 and rer stays at 0.2.273. The Worker's copies of Agent Door and access revocation are those of Base `rer-v0.2.275`, commit `f3aeeb683874861ddaa0166e51dd2e4f1f1e34ed`.

After the update, `curl -s https://TOOL/.well-known/oauth-protected-resource/mcp` on an installation paired with a Business shows `"bearer_max_lifetime_seconds":86400`. Requests that were already waiting keep the deadline they were given.

Undo: 0.1.32 has the same tables. A request made on 0.1.33 stays listed there, but a yes given on 0.1.32 after the asking key ended closes it as `approval_authority_lost`. Nothing runs and the agent must ask again. Requests nobody answered meanwhile are good again after the return. 0.1.32 accepts agent keys of 15 minutes at most, and Business mints short ones again by itself.

### Trivet 0.1.32

No migration. rer goes to 0.2.273. The Worker gains [the hourly job](#the-hourly-job).

Undo: 0.1.31 with rer 0.2.262 has the same tables. First reject imports that wait for approval. Months imported in one large call stay readable. 0.1.31 takes 1 MiB per request and 350,000 characters per file, so a revision of a month with larger files has to wait. Its `leftMicros` counts campaigns of earlier months in full again and has no estimate. Hosted, remove the hourly trigger with that deployment, or ignore its errors in the log.

### Trivet 0.1.30

Migration `0031_campaign_decisions.sql` adds the table of campaign decisions. Without it, campaign reads by `id`, the campaign list and **Campaigns** fail.

Undo: 0.1.29 needs the added file, as in [Go back](#go-back). Never remove 0031 or its table. `rer deploy --put-back` does not cross this release. 0.1.29 keeps reading, buying, changing and stopping campaigns. It has no `trivet.campaign.decide`, no **Campaigns** page and no `commitments`, and it refuses the `refunded` outcome. Reject a held campaign decision before the undo, because a yes on 0.1.29 refuses it and closes the request. Saved decisions are there again when 0.1.30 returns. Export and restore with 0.1.30, because plain 0.1.29 refuses a store or archive that has 0031.

### Trivet 0.1.26

From 0.1.25 retain 0030 and rer 0.2.262. Review existing access before switching. Missing developer tokens no longer block monthly reporting, inspection or pause. Follow the [connection and retained return guide](docs/google-connection.md#upgrade-reversal-and-return).

### Trivet 0.1.25

Keep the matched runtime and existing stores from 0.1.24. No migration. Refresh discovery. Delegate `google:inventory` separately for direct interval reports. Follow [reversal and return](docs/google-inventory.md#reversal-and-return) with the retained build.

### Trivet 0.1.24

From 0.1.23 keep the matched runtime and isolation controls below. Follow the [direct Google pause guide](docs/google-pause.md#upgrade-reversal-and-return). Apply 0030 once to preserve attempts across restarts. Keep the new connection disabled unless explicitly authorised. Reversal leaves Google status unchanged.

### Trivet 0.1.23

Use rer 0.2.262 and the Worker copies of Agent Door and access revocation from Base `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39` together. These steps take precedence over earlier reversal instructions.

1. Stop scheduling work. Match native decisions, budget revisions and campaign requests to their original keys, approvals, audit and independent readback. Verify delivery separately and reserve unresolved exposure. Pause agents. Block ingress outside the Worker for MCP, agent pages and APIs, subscriptions, approvals, relay and all alternate entry points. Drain open streams, calls, approval runners, jobs and old writers. Keep revocation enforcement current and reconcile undelivered withdrawals before reopening. Preserve the store and private settings together.
2. Check migration history and `PRAGMA table_info(agent_door_reviews)`. The 0.1.22 schema already has Business settings, retirement, access revocations and replay aliases in 0019–0023. Apply 0028 (Base 0051) once where review version is absent, then 0029 (0052 including Business Stop) once. Verify existing marks start at version zero and discard previous snapshots. Keep pending reviews. Unbound Business holds close as `approval_unbound`. Interrupted executions without results can be uncertain. Never backfill authority, reset a claim, reopen a closed hold or replay an effect.
3. Switch all writers, Worker and assets together. Verify the withdrawal triggers, Stop, Pause, sponsor access and outstanding token denials, review versions, original receipts, usage and erasure state. Inspect unresolved work before enabling currently authorised calls. Keep Google reporting under prior consent and its existing per-request limits.
4. For a retained return, drain again. Keep **all** traffic and writers away from the old door at the routing boundary even under Stop or Pause. The old code can expose facts and cannot enforce the new approval rules. Run the matched 0.1.22 Worker and assets in isolation with health checks only. Retain the migrated database, policies, revocations, tombstones, aliases, holds, original evidence and usage. Never rewind schema or data. If isolation, compatibility or reconciliation fails, stay closed and correct forward. Restore 0.1.23 or its corrected successor, verify the preserved state and discard stale snapshots before resuming.

Rehearse with `TRIVET_PARENT_22` pointing at the retained 0.1.22 `dist/server` and run `node --test tests/receipt-return.mjs` after building the candidate. This uses synthetic local D1 and sends only health checks to the retained build after migration.

### Earlier editions

Migration 0026 adds a separate table for private budget revisions. Freeze writes and preserve the database and configuration together before updating. Keep the new database, including audit and draft rows, even if restoring the previous code. The old code cannot open or archive those proposals. Reapply the update against the preserved database to recover access. A database rewind loses subsequent writes.

Version 0.1.0 accepts the combined `operations:read` scope for transfer import and restore. Keep agents paused during any rollback. Reconcile outstanding grants, held calls and scope classification with the version actually served before resuming. The [agent guide](docs/agents.md#scope-boundaries) lists the changed scopes.

A newer import can refuse an archive from 0.1.0 or a prerelease checkout. Restore it with that exact source in an empty, offline folder, then follow [Update](#update) there. Old sign-in links, invitations and sessions come back with it, so end them before anyone else can reach the copy. Compare it and make a new backup before use.
