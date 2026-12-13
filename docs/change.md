# Paid campaign changes

Use an account-scoped preview before submitting a change. Keep its request and observations together. A request names the provider, native account ID, currency, stable change ID, integer revision, expected outcome, observation date and the targeting, creative, schedule and budget context. Each item has a stable key, entity kind, action and supported fields. Edits and status changes name the target. Children name their native parent with `{ id }` or refer to an earlier creation in the batch with `{ change }`.

| Network | Create and edit fields | Status actions |
| --- | --- | --- |
| Google Search | Campaign budgets, Search campaigns, standard ad groups, keyword criteria, campaign negatives and responsive search ads. Edit budget amounts, campaign names and dates, and ad group names and bids. Replace ad text or criteria with a new item. | Campaign, ad group and ad |
| Microsoft Search | Search campaigns with an English language setting, ad groups with CPC bids and optional dates, and responsive search ads. Edit campaign name or daily budget, ad group name, bid or dates, or the complete responsive ad assets. | Campaign, ad group and ad |
| Meta | Auction traffic campaigns with an explicit empty special-ad-category list, ad sets with daily budget and country/age targeting, and ads with an existing creative ID. Edit names and supported ad-set budget, targeting and dates. | Campaign, ad set and ad |

`launch` and `resume` configure an enabled state. Creation starts delivery entities paused. Monetary inputs and observations use safe integer micros. Graph daily budgets are converted to whole minor units in USD, CAD, GBP, EUR or AUD. Microsoft SOAP amounts use decimal strings in account currency. Campaign and ad group dates use `YYYY-MM-DD` in the account time zone. Meta schedule times use `YYYY-MM-DDThh:mm:ssZ`.

## Preview examples

A Google shared budget edit uses the full resource name. Its observation lists every affected campaign and carries the current `amountMicros` in `values`. A new campaign negative uses `{ kind: 'negative', action: 'create', parent: { id: campaignResource }, fields: { text, matchType: 'EXACT' } }` plus an item key. Include that campaign in the affected list.

~~~js
const item = {
  key: 'daily-budget', kind: 'budget', action: 'edit',
  target: budgetResource, fields: { amountMicros: desiredDailyMicros },
}
const request = {
  id: changeId, revision: 1, provider: 'google', account: customerId, currency: 'USD',
  expectedOutcome, observeOn, context: { targeting, creative, schedule, budget }, items: [item],
}
const preview = runChange({ op: 'preview', request, observations: [budgetObservation] })
~~~

For a Microsoft ad group pause, set the provider to `microsoft` and use `{ key: 'pause', kind: 'adGroup', action: 'pause', target: adGroupId, parent: { id: campaignId }, fields: {} }`. The payload describes `UpdateAdGroups` with the native numeric IDs retained as strings. A Microsoft transport serializes the body in SOAP schema order. A nested `type` denotes `xsi:type`, as does `adType` on an ad payload.

For a Meta ad set edit, set the provider to `meta` and use `{ key: 'daily', kind: 'adSet', action: 'edit', target: adSetId, parent: { id: campaignId }, fields: { dailyBudgetMicros } }`. Graph paths are relative to the adapter's versioned base. Meta writes require Trivet management of the target scope and every affected campaign, including when a creative comes from an existing post.

## Comparison and execution

An observation includes the item `key`, `version`, `owner`, `target`, `parent`, normalized `values`, `configuredStatus`, `effectiveStatus`, `reviewStatus`, `affectedCampaigns`, `impactComplete` and UTC `observedAt`. Use `null` for absent IDs or state. Normalize writable values to the input field names and units, including native IDs in resolved references and a `negative` boolean for criteria. Configured status uses `enabled`, `paused` or `other`. Keep delivery and review in separate provider-specific fields. Use a version that covers writable state, ownership and impact.

`runChange({ op: 'compare', request, observations, current })` gives both previews and the keys with changed settings, scope or version. Refresh and increment the revision after drift. For a creation that depends on another item, the compiled request is available after that item has confirmed provider IDs. Invalid JSON input returns an `error` string.

`executeChange(preview, transport)` rebuilds the payloads from the reviewed request and observations. Its typed transport supplies current authoritative observations, company policy and Pause, durable journaling and the provider operations. The transport must check account, currency and controlling campaign or manager for the entire affected scope. The journal serializes overlapping changes in the company account and binds an ID to its scope and ordered item identities. The caller retains the same ID and item keys when revising or resuming. Keep the original preview for identical-revision retries.

Execution observes the target again and checks current authority before each provider call. A stale item returns the observed comparison and waits for a new revision. For conditional execution, the adapter checks `expectedVersion` using the strongest provider precondition available and reports a definitive refusal if policy requires a guarantee it cannot provide. A fresh observation alone cannot prevent an outside manager from editing between the read and the write.

Each write has a durable attempt recorded before submission. Readback uses the original request identifier and any provider request and resource IDs on its receipt. A positively correlated observation supplies the resulting values and resource IDs. A failed read or a missing match leaves the outcome `unknown`. Evidence of `unapplied` must rule out a pending or applied write, including when a resource is absent or its settings are unchanged. A newer revision can resume a confirmed unapplied item after a fresh comparison and authority check. Applied and unknown attempts stay in the journal, with independent items able to proceed. An adapter must preserve these semantics across retries and must avoid automatic mutation retries on transport errors.

To evaluate already collected evidence offline, use `runChange({ op: 'readback', attempt, receipt, evidence })`. The pure operation accepts a correlated evidence envelope and returns `applied`, `unapplied` or `unknown`. A local evaluation does not establish provider delivery or review.
