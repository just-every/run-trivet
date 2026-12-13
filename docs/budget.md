# Trivet budget jobs

Pass a JSON object to `runBudget(input)` from `src/trivet/budget.ts`. The result is JSON with `ok: true` or `ok: false` and an `error` code. The same inputs produce the same result. Callers supply dated evidence, authorize and route changes, and persist successful revisions.

## Private proposals

Use `op` equal to `propose` to check a budget without observations. This operation needs no account state. The following example proposes no new spend while the company checks capacity.

```json
{
  "op": "propose",
  "proposal": {
    "month": "2027-04",
    "newSpendMicros": 0,
    "rationale": "Confirm service capacity before advertising the spring range.",
    "revisit": "2027-04-15"
  }
}
```

Use nonnegative safe integer millionths. Include a three-letter uppercase `currency` for a positive amount. For zero, omit it if unknown. The month and a nonblank rationale of up to 4,000 characters are required. The revisit date is optional. The output contains the validated proposal alone with its status. The [private save and read tools](agents.md#save-a-first-budget) persist that proposal separately from allocation state, observations, comparisons and receipts.

## State

The operations below take a `state` object. Fields listed below are required unless specified. IDs are nonblank strings and preserve their original spelling. Dates use `YYYY-MM-DD` in the relevant source's calendar. Monetary inputs are nonnegative safe integer millionths of the named currency. For example, `1000000` is one unit. Signed balances can show a deficit. Unsafe arithmetic returns `invalid_input`.

| Object | Fields |
| --- | --- |
| State | `month` as `YYYY-MM`, nonnegative integer `revision`, `envelopes` array, `accounts` array |
| Envelope | `currency` as a three-letter uppercase code, `limitMicros`. One envelope per currency. |
| Account | `provider` (`google`, `microsoft`, `meta`), `id`, envelope `currency`, `allocationMicros`, `budgets`, `campaigns`, and `boosts` arrays |
| Provider budget | `id`, `mode` (`average_daily` or `lifetime`), `settingMicros`, `refreshedOn` |
| Campaign | `id`, provider `type` such as `search`, `billing` (`standard`, `pay_for_conversions`, `pay_per_lead`, `other`), `budgetId` within the account or `null`, `allocationMicros`, `spend` |
| Meta boost | Promotion `id`, linked delivery `campaignId` if known or `null`, `owner` (`stump` or `external`), `commitmentMicros`, `spend`, `receipts` array |
| Spend | `null` if missing. Otherwise, `micros` covers the start of the state month through the inclusive date `through`. `refreshedOn` dates the snapshot. |
| Stump receipt | `id`, `previousId` (`null` for the first), `requestedMicros`, effective `commitmentMicros`, `receivedOn` |

Scope account IDs by provider and campaign, promotion, and budget IDs by account. For a linked boost, send one boost record with its commitment and spend. Include its native delivery campaign ID when known. An account with duplicate promotion IDs or a delivery campaign used by both a boost and a campaign fails validation. Stump receipts are ordered oldest first. A successful reconciliation stores the latest effective commitment in the boost record.

## Operations

- **`plan`** takes `asOf` and a nonnegative integer `staleAfterDays`. It returns account and currency balances, per-campaign and per-promotion pacing, and provider budget settings with shared membership and source dates. The company plan accrues uniformly over calendar days. The forecast extends each cumulative observation using its own measured days and rounds half up to the nearest micro. An incompletely measured boost forecasts at least its commitment. With no observation, its commitment is the known portion. `spendToDateMicros` sums the observed spend. With no spend observation the spend total is null. A measured zero remains zero. With no observations or commitments, even the known projection is null. A missing observation yields a null overall `projectedMicros` and the available `knownProjectedMicros`. An overrun is reported when the known projection already exceeds the limit or the full projection is available. Envelope `drivers` lists items above their local plan, largest variance first. Measurement lag counts elapsed period days after coverage. A spend snapshot is stale when its refresh age or lag exceeds the threshold. A provider setting is stale when its refresh age exceeds the threshold. Supply a snapshot dated on or before `asOf` to reproduce a past plan.
- **`allocate`** takes `expectedRevision`, a `changes` array of `{provider, account, campaign, allocationMicros}` assignments, and an optional `limits` array of `{currency, limitMicros}` assignments for existing envelopes. Use `campaign: null` for an account cap. Supply the account and campaign edits together when both levels need to move. The entire batch succeeds or fails. The result includes the candidate `state`, `balance` and the affected provider budget IDs and campaign memberships. An unchanged batch preserves the revision. An account reserves each campaign's allocation or observed spend, whichever is larger, and each boost's commitment or observed spend, whichever is larger. Its envelope reserves that total or its account cap, whichever is larger. An edit that creates or worsens a deficit returns `insufficient_balance` with the current balance.
- **`suggestBoost`** takes `expectedRevision`, the Meta `account`, `promotion`, and `requestedMicros`. It checks capacity and returns a Stump `handoff` and `proposedBalance`. Treat this as a proposal until Stump supplies a receipt.
- **`reconcileBoost`** takes `expectedRevision`, the Meta `account`, `promotion`, and a Stump `receipt`. Copy `requestedMicros` and `previousId` from the handoff. Use Stump's effective commitment and receipt record for the other fields. The result returns the updated state and `matchedRequest`, including when verified facts exceed the original request or create a deficit. A replay of identical receipt data returns the current state with `replayed: true`. A reused ID with different fields or an out-of-sequence receipt returns `receipt_conflict`.

Pass the latest stored snapshot alongside the editor's original expected revision. A `revision_conflict` carries the current balance so the editor can replan. Persist candidate states with an atomic compare-and-swap on the stored plan revision. Stump remains the executor for its boosts.

Google average daily settings can yield an indicative 2× daily billing limit for standard Search, Shopping, Display, Video, and Performance Max. Pay for Conversions and Performance Max pay-per-lead goals use Google's no-daily-limit rule. The monthly estimate for classified Google budgets uses 30.4× the observed setting. Mixed daily rules, lifetime settings, and unclassified cases leave the daily amount unavailable. The estimates describe billing rules under the observed setting. The dates a campaign ran and changes to its settings can affect actual provider limits. [Google Ads spending limits](https://support.google.com/google-ads/answer/10486637)

## Example

Start a USD envelope with a 1,000-unit monthly limit. On February 14 of a 28-day month, the uniform plan to date is 500,000,000 micros.

```json
{
  "op": "plan",
  "asOf": "2026-02-14",
  "staleAfterDays": 2,
  "state": {
    "month": "2026-02",
    "revision": 0,
    "envelopes": [{ "currency": "USD", "limitMicros": 1000000000 }],
    "accounts": []
  }
}
```
