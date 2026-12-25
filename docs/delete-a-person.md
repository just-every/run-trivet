# See or delete a customer's data

A customer can ask what you keep about them, or ask you to delete it. Your agent does both in Trivet. It needs the `reconciliation` job.

Trivet holds customers in the sales rows of saved comparisons, in every version of a month, and in reasons somebody typed. It holds no customer list and sends customers nothing.

## Find them

Call `trivet.person.find` (`decisions:read`) with everything that identifies this one person as the sales export writes it: contact ID, email address, full name, phone number.

```json
{"person":["maria@customer.example","Maria Example"]}
```

`comparisons` lists each saved month and version with the number of sales rows. `contactIds` must show one customer. If a name matches two, send the contact ID or email address instead. `found: false` means Trivet keeps nothing under these words. Try the CRM's contact ID before you tell the customer so.

## Delete them

Call `trivet.person.delete` (`decisions:write`) with the same `person` and a new `idempotency_key`. It cannot be undone, and an ordinary backup from just before brings the person back too.

- Their sales rows leave every version of every month. Rows that name only their deal, receipt or click go too. A deal, receipt or click that also stands on another customer's row stays theirs. A number of up to six digits counts as the person only in the contact column, because elsewhere it can be a score or a number of staff.
- The money and leads of those months go down by what they bought. Spend, decisions, dates and other customers stay.
- Their name in typed reasons, and in the notes and source name of an import, becomes `[deleted]`. So does a contact ID or phone number of three or more digits that you sent, where it stands as a word of its own. Look through the reasons once more for other ways to write it.
- What the agent's record holds about a call with their data goes as a whole: the stored answer, the request with its yes or no, its entries in the record of work and its events. **Agents** then shows the time, the action and the outcome as **Erased record**, and no longer who asked. `trivet.events.list` leaves these events out and goes on with all others. The record of the deletion itself stays.
- A restore leaves a copy of the whole backup in the database. `restoreCopy: true` means the person can be in it. Any deletion removes that copy.
- Policy can ask the owner for a yes first, or block deleting. The person who sets the policy decides. The page that asks shows only the start of each name or number, the months, and until it is answered the days the customer first wrote and ordered. Tell the owner who it is and these days beforehand, so that they can compare them with their own papers.

Success is `left.none: true`. Otherwise `next` says what to do. Trivet cannot reach the places in `outsideTrivet`: delete the person in the CRM, the payment records and the exports you kept, or the next import brings them back.

## Keep the deletions list

The answer contains `deletions`. It is a list of checks that names nobody. Save it beside your backups as `exports/deletions.json`, in the form `{"deletions":["…"]}`, and replace the file after each deletion.

A backup made earlier still holds the person. After you restore one with the steps in `OPERATIONS.md`, and before anyone uses it:

1. Call `trivet.person.delete` with the content of that file and a new `idempotency_key`.
2. Call `trivet.person.find` with `{}`. It looks for everyone deleted so far. Require `found: false`. `found: null` means it knows of no deletion and looked for nobody, because step 1 is missing.

Do the second step after importing an old export as well. Delete backups you no longer need.

### People deleted before Trivet 0.1.41

An earlier Trivet kept a check of what you sent and of the contact ID, and none of the job, receipt and click numbers. A payment line without a name that was forgotten in the sheet is then not recognised. Trivet cannot find these numbers out later, because the rows are gone. If you still have a backup from before that deletion:

1. Restore it into a separate installation, not into the one you use.
2. There, call `trivet.person.delete` with your deletions list. The answer holds a longer list, with the checks of those numbers.
3. In the installation you use, call `trivet.person.delete` with that longer list. If a person must approve it, the page says that the new entries were never deleted here. That is right in this case.
4. Save the longer list and delete the separate installation and the backup.

Without such a backup, take the payment and refund lines of these people out of the sheet yourself.

From 0.1.34 to 0.1.40 a deletion could also leave events of an erased request behind, and then `trivet.events.list` answered `execution_failed` on every call. The update to 0.1.41 repairs that by itself. Nobody has to be deleted again for it.

## What the next import and the export do

`trivet.history.preview` and `trivet.history.import` name the rows of your sheet that are about somebody deleted earlier, in `deletedPeople.rows`, and in `moreRows` how many there are beyond the first 5,000. Take them out before you import. A payment line that was forgotten and names only their deal, receipt or click is named too. `trivet.decision.record` and the page **New comparison** save nothing while such a row is in the file. With `update: true` nothing is saved while such a row is in the sheet, and the answer is `person_deleted`.

`trivet.history.export` leaves deleted people out of its files, also when an older backup has brought them back. `leftOutDeleted` then says that they are back, so do both steps above. It does not look through what somebody typed into a budget draft. `trivet.person.find` with `{}` does, so call it before you hand the files on.
