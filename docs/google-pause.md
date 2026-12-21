# Pause one Google Ads campaign

If you only know the client, [find and verify a campaign](google-inventory.md) under separate read authority first.

Use this when a manager has identified waste and has authority to pause that specific campaign. Confirm that Trivet manages the campaign or has explicit takeover authority. Coordinate with the previous executor, automatic rules and any broker first. Reconcile pending changes. A different writer could resume it.

## Manager procedure

Use the paired agent at this installation's `/mcp` for an active owner or administrator. Refresh `tools/list`. Check the exact client and native campaign IDs against the spend evidence. Never select by campaign name, manager ID, local broker ID or position in a list. For example, use these synthetic `tools/call` parameters individually.

1. Inspect under `google:inspect` and sensitive policy.

```json
{"name":"trivet.campaign.google_state","arguments":{"account":"1234567890","campaignId":"71"}}
```

Require `state: observed`, the exact `customers/1234567890/campaigns/71`, a fresh UTC `asOf` and no pending attempt. Check the two status fields independently. Only proceed if both are ENABLED. A suspended client can contain an enabled campaign. An enabled campaign may be ineligible, outside its schedule or have no impressions.

2. If authorised, ask for PAUSED under the distinct `google:pause` scope and both live and sensitive policy. This scope includes the necessary status checks. Choose a unique key for this decision and keep the original arguments privately.

```json
{"name":"trivet.campaign.google_pause","arguments":{"account":"1234567890","campaignId":"71","idempotency_key":"garden-71-pause-01"}}
```

Inspect the client, campaign and ENABLED → PAUSED transition on a hold. Follow [approval and collection](agents.md) and current policy. Approval can execute immediately. A permitted identical retry can collect the original receipt. Follow up on post-execution reviews. Refusal, withdrawal, erasure, retirement, either Pause or Business Stop cannot cancel an already submitted Google request. Preserve the block and obtain independent verification from the authorised operator if access ends.

3. Repeat step 1, even after a successful receipt. Quote both timestamps, the account and campaign states, the attempt and any uncertainty. In the [synthetic journey](../tests/google-pause.test.mjs), the account stays ENABLED and campaign 71 changes from ENABLED to PAUSED. A later ENABLED observation reports `reversed`. The original receipt still describes PAUSED.

`providerWrites` counts attempted mutation calls in that execution. Acknowledgement checks the returned resource. Only an independent Search confirms the observed setting, and even that cannot identify who caused it. Neither the setting nor a zero write count establishes a delivery stop or a saving. `observedDelivery` and `spendMicros` are null. Check provider impressions and dated costs separately, allowing for reporting lag, previous auctions and late charges. [Google reporting](google-reporting.md) remains separately authorised. Its provisional window excludes today.

## Interruptions and competing edits

- `read_failed` before submission means no write from this execution. Check incomplete pages, mismatched identity, access or quota. Discard the observation. For `unchanged`, inspect the fresh preflight. A removed campaign, paused campaign or disabled account receives no mutation.
- For a missing reply, `pending`, timeout, changed authority or conflict, keep the original key. Inspect the exact pair again under current authority. Never resend a pause to find out what happened. Do not substitute another key or use the broker. A failed or mismatched mutation response may accompany a subsequently observed PAUSED setting. Keep both facts. A fresh PAUSED read can settle delayed confirmation. An attempt with no response recorded can still be in flight or interrupted before dispatch. It stays blocked even on PAUSED. Preserve the ledger and reconcile independently with the operator before any repair.
- On `rate_limited`, stop calls and observe Google's quota guidance and backoff before another read. For `access_denied`, have the operator verify expiry and rights. Investigate an invalid request before proceeding. The adapter never retries a mutation, including a 401. An explicit HTTP 400, 401, 403 or 429 closes the attempt as rejected. Unknown failures stay open.
- For `prior_attempt_changed`, a rejection or reversal, investigate the latest evidence and whoever else may be editing the campaign. Only after a new decision for a currently enabled pair, use a fresh key and add `afterRequest` equal to the latest `attempt.request` from step 1. This cannot override an unresolved attempt. Google supplies no conditional campaign version on this operation. A change can race the last read. Trivet serialises its own claims per resource and updates only status. No enable, budget, buying, billing or automatic compensation is available here.

## Operator prerequisites

This path has no HTTP broker dependency. It is off by default. Existing reporting, campaign grants and installer jobs confer neither new scope. Use separate explicit delegation for the permitted job. Grant only inspection for monitoring. The pause scope can target any eligible campaign in the configured client, so restrict delegation accordingly. Never place credentials in arguments or audit evidence.

Use private Worker bindings for one client. Set both `TRIVET_GOOGLE_CUSTOMER_ID` and `TRIVET_GOOGLE_PAUSE_CUSTOMER_ID` to its same ten digits without hyphens. Check the [OAuth project and permitted use](google-connection.md) for the target environment and campaign management. Omit the legacy developer token. For manager access also set `TRIVET_GOOGLE_LOGIN_CUSTOMER_ID` to the ten-digit linked manager ID. The client and manager settings are shared with reporting. Never change the reporting client to reach another campaign.

Supply a dedicated current `TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN` for an authorised Google user with Standard or Admin edit access to that client and the adwords OAuth scope. Use a separate identity from read-only reporting. Google does not restrict this bearer to pause alone. Protect it, renew it outside Trivet and remove the pause bindings when withdrawing access. Neither reporting OAuth mode renews this bearer. The dedicated connection is independent of the broker selector and never uses the reporting bearer. Check [access levels](https://support.google.com/google-ads/answer/9977851), [OAuth and headers](https://developers.google.com/google-ads/api/rest/auth) and [developer access](https://developers.google.com/google-ads/api/docs/access-levels).

Checked 2026-12-21 UTC against the [release notes](https://developers.google.com/google-ads/api/docs/release-notes), [v26 REST discovery document](https://googleads.googleapis.com/$discovery/rest?version=v26), [campaign](https://developers.google.com/google-ads/api/fields/v26/campaign) and [customer](https://developers.google.com/google-ads/api/fields/v26/customer) fields. Each POST has a 15-second timeout and disallows redirects. Search requires one counted row, exact IDs and resource names, known statuses and no continuation. Mutation uses `v26/customers/{client}/campaigns:mutate` with one update, `status: PAUSED` and `updateMask: status`. The built Worker tests use synthetic storage and network responses. Live permissions, query acceptance, propagation, delivery and billing remain unverified.

## Upgrade, reversal and return

Keep rer 0.2.262 paired. Follow [Operations](../OPERATIONS.md) to isolate agent entry points, pause scheduling, drain writers and preserve private configuration. Upgrade 0.1.23 by applying 0030 once before switching Workers and assets. No automatic new grants. Verify policy, reviews, access denials and discovery before reopening.

Before reversing, reconcile submitted effects and verify provider state separately. Defer while uncertain. Keep local Pause and isolation in place. Restore the retained 0.1.23 Worker and assets at the same origin for health checks only. It cannot see direct pauses. Preserve D1 including 0030, attempts, broker evidence, policies, grants, expiry, revocations, retirement, erasure markers, Stop, holds, reviews and audit. Never rewind, replay or regrant. Returning to 0.1.24, check those controls again, rediscover and inspect provider status under current authority before resuming. Neither switch reverses provider changes.

Retain the built 0.1.23 `dist/server` at `cfa21dc0cb52a7ad7c4da6218ac97a758adab74e` outside the checkout. After building the candidate run `TRIVET_PARENT_23=/path/to/server node --test tests/google-pause.test.mjs tests/google-pause-return.mjs`.
