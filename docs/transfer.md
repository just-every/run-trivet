# Campaign handover

Through MCP, send `inventory`, `inspect`, `export`, `request` and `resume` to `trivet.operations.plan` with `planning:read`, `job` set to `transfer` and the JSON string in `input`. Send `import` and `restore` to `trivet.transfer.ingest` with `transfer:import` and just the JSON string in `input`. Both ingestion operations share that scope and return caller-held state. Installation backup and restore follow [Operations](../OPERATIONS.md).

`runTransfer(input)` accepts decoded JSON and throws a `TypeError` for invalid
records or operations. Each successful operation returns JSON. Callers persist the
returned state and enforce their installation's access policy and revision checks.

## Inventory and campaign review

```js
const empty = {
  accounts: [], campaigns: [], assets: [], rules: [], totals: [], changes: [],
  cases: [], work: [], permissions: [], dependencies: [], evidence: [],
}
const { state } = await runTransfer({ op: 'inventory', state: collectedInventory })
const campaign = await runTransfer({ op: 'inspect', state, accountId, campaignId })
```

`state` always holds the eleven lists above, empty or not, and each entry takes exactly these fields. A refusal names the path that is wrong and what it needs.

| List | Fields |
| --- | --- |
| `accounts` | `id,nativeId,provider,holder,billingOwner,managerIds,conversionActionIds` |
| `campaigns` | `id,accountId,nativeId,name,assets` |
| `assets` | `id,accountId,kind,revision,reference` |
| `rules` | `id,accountId,name,source,status,classification`, with status `active`, `inactive` or `unknown` |
| `totals` | `campaignId,month,currency,spendMicros,outcomes` |
| `changes` | `id,campaignId,actor,occurredAt,summary,source,verifiedAt` |
| `cases` | `id,campaignId,providerUrl,status,updatedOn` |
| `work` | `id,campaignId,owner,nextAction,dueOn,status,currency,amountMicros` |
| `permissions` | `scope,source,observedAt` |
| `dependencies` | `request,readback`, see [below](#request-and-resume-one-dependent-item) |
| `evidence` | see [below](#evidence-imports) |

Use installation IDs for references and keep the provider IDs in `nativeId`.
Each account records its holder, billing owner, manager IDs, and conversion
action IDs. Each campaign binds creative revisions to page revisions through
`assets: [{ creativeId, pageId }]`. Rules record their source, status and one of
`executable`, `described-only`, or `missing`. Executable describes the
source rule's availability. The inventory contains classification and
provenance for rules.

`totals` stores one campaign, month, and currency per row with `spendMicros`
and `outcomes: { qualified, won, booked, net }`. Amounts are safe integer
micros. Net receipts can be negative. The campaign view returns those
totals, linked assets, external cases, and the latest change with a verified
observation. A change records its actor, source, occurrence time and nullable
verification time. The view shows ready work first when choosing its
`nextAction`, in inventory order.

## Evidence imports

```js
const imported = await runTransfer({
  op: 'import', state,
  file: { id: evidenceId, accountId, source: 'optmyzr', filename, dated, kind: 'csv', csv },
})
const withPdf = await runTransfer({
  op: 'import', state: imported.state,
  file: {
    id: pdfId, accountId, source: 'agency', filename: pdfName,
    dated: pdfDate, kind: 'document', reference: pdfUrl, sha256: pdfDigest,
  },
})
```

Convert spreadsheet sheets to UTF-8 CSV and map their headers to the schema
below. Use inventory campaign IDs and convert the source currency amounts to
integer micros before importing. The parser handles quoted fields, BOM and
CRLF. Headers and values are trimmed. Header order is flexible.

| Source | CSV headers |
| --- | --- |
| Optmyzr, Adalysis, agency | `campaignId,month,currency,spendMicros` |
| Opteo | `campaignId,changeId,occurredOn,actor,summary` |

An adapter can instead supply normalized JSON `rows` with `kind: 'report'`
or `kind: 'changelog'`. Opteo rows remain unverified and linked to their
source file. Imported reporting rows are source evidence. The original
inventory totals stay authoritative for the campaign view. For PDFs,
spreadsheets and other original files, a document record carries the
source, filename, date, HTTPS reference, and lowercase SHA-256 digest.
Keep the original in the authorized evidence store. A repeat import with
the same ID and contents returns the existing evidence.

## Request and resume one dependent item

```js
const scope = {
  accountId, kind: 'asset', resourceId: pageRevisionId, principal: successor, right: 'revision.read',
}
const requested = await runTransfer({
  op: 'request', state: withPdf.state,
  dependency: {
    id: dependencyId, workId, scope, administrator, providerUrl, reason, requestedBy, requestedAt,
  },
})
const resumed = await runTransfer({
  op: 'resume', state: requested.state, dependencyId,
  observation: {
    scope, observedBy, observedAt, source: readbackUrl,
    effective: 'granted', grantedBy: administrator, grantedAt,
  },
})
```

A scope names the account, an account, campaign or linked asset resource,
the recipient, and the requested right. Supply the provider's HTTPS access
page and the reason the named administrator is required. A request produces
a local record for the caller to route. The caller supplies a provider
readback identifying who granted the right, who observed it, its source,
and when each acted. For an absent right use `effective: 'missing'` with
both grant fields set to `null`. Readback must match the entire scope and
postdate the request. Pass dates as `YYYY-MM-DD` and UTC event timestamps
as `YYYY-MM-DDTHH:mm:ssZ`.

A work item is ready when all its dependencies have a matching recorded
grant. Other work remains available while the item waits. This status
describes the recorded transfer evidence. The calling integration checks
current permission and policy before executing any provider work.

## Export and restore

```js
const handover = await runTransfer({ op: 'export', state: resumed.state })
const restored = await runTransfer({
  op: 'restore', state: empty, package: JSON.parse(JSON.stringify(handover)),
})
```

Version 1 carries the validated inventory and evidence as inert JSON.
Restore requires every destination collection to be empty. It restores the
campaign links, totals, changes, cases, open commitments and historical
permission observations. The schema accepts only declared fields and uses
clean HTTPS references with numeric account or campaign selectors where
needed. Supply reviewed evidence descriptions and stable references with
access control at the source. The local operation has no provider effects.
Scheduled or encrypted backups, original document storage, and live access
checks belong to installation integration.
