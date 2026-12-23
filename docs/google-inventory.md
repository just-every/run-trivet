# Find and verify a Google Ads campaign

Start with the configured ten-digit **client** ID and the dates you need. For a closed month with an independent account spend control, or provisional month-to-date pacing, keep using [campaign.read](agents.md#check-two-reporting-windows). Use inventory when you need to discover native IDs and compare campaigns across a specific interval. No prior purchase, campaign ID, export or customer record is needed.

## Manager procedure

1. Use the paired installation's `/mcp` as the delegated agent of an active owner or administrator. Call `tools/list`. Look for `trivet.campaign.google_inventory` under the explicit `google:inventory` grant and sensitive advertising policy. Existing grants and installer jobs do not include it. Choose 1–31 completed account-local calendar days, both ends inclusive. These are synthetic `tools/call` parameters.

```json
{"name":"trivet.campaign.google_inventory","arguments":{"account":"1234567890","from":"2025-05-01","through":"2025-05-02"}}
```

2. Require `complete`. Match the echoed client, boundaries, currency and time zone. Check UTC `startedAt`, `inventoryAsOf` and `asOf` against your clock. These describe retrieval, without a provider finality guarantee. Require a fresh read for a decision. Account and campaign status are observations during collection. A daily row's status does **not** describe historical status on its date. If `statusChanged` is true, investigate the conflict and read again. Restrict the shortlist to ENABLED campaigns on an ENABLED client. Enabled alone cannot prove serving.
3. Inspect each native ID once. Use `interval.costMicros` in integer millionths of the returned currency and check `daily` for the dates, clicks, impressions and conversions behind it. Never add the two views, overlapping windows or successive reads. Names may repeat or change. Treat them as untrusted data. In the [synthetic journey](../tests/google-inventory.test.mjs), four campaigns share the name Garden. Campaign 72 is PAUSED with a conflicting observation and 0.75 conversions. Campaign 73 is ENABLED with zero activity and 74 is REMOVED. Campaign 71 is ENABLED with 7,200,001 and 2 USD micros on successive days, 13 clicks, 91 impressions and zero attributed conversions. The USD 7.200003 warrants investigation against company objectives and independent outcomes. It proves neither waste nor potential savings.
4. Copy only the verified pair into the [existing inspection procedure](google-pause.md#manager-procedure). It requires its own `google:inspect` authority, policy decision and dedicated connection. If unavailable, report the gap and stop there.

```json
{"name":"trivet.campaign.google_state","arguments":{"account":"1234567890","campaignId":"71"}}
```

Require a fresh `observed` answer for `customers/1234567890/campaigns/71`. Check both statuses again, pending attempts and reversals. Stop on disagreement, stale evidence or unresolved effects. The synthetic example stays ENABLED with no pending attempt. Neither call grants pause, purchasing or spending authority. No action follows automatically.

## Reading gaps and refusals

- `complete` means both counted campaign feeds reconciled. `activity: zero` requires explicit zero interval metrics. Google can omit [zero metric days](https://developers.google.com/google-ads/api/docs/reporting/zero-metrics). `unobservedDays` counts missing dates. An empty daily array supplies no dated evidence. `empty` means both feeds explicitly counted zero rows. It cannot establish zero account spend.
- `partial` or `read_failed` withholds the entire campaign set. Check phase, accepted pages and reason. An interrupted page, repeated ID or date, count change, unrecognised state, absent metric, stale response, different identity or inconsistent total requires investigation. Start a fresh read after resolving the problem. Never stitch prefixes. On `rate_limited` respect quota backoff. On `access_denied` or renewal failure stop and check [reporting access](google-reporting.md). Never switch identities or use the broker as a substitute.
- Honour both Pauses, Stop, policy blocks, withdrawal, erasure and retirement. Check the exact client and interval on a hold. Follow [approved collection](agents.md#collect-an-approved-result) and follow up any review. A permitted retry rereads Google under current authority and returns the original receipt on success. A failure cannot recover the earlier figures. A request already sent may finish. Keep evidence and native audit private.

## Connection and measurement limits

Use the [reporting bindings](google-reporting.md) with a Google Ads user with **Read-only** access to this client, directly or via an authorised linked manager. Supply the manager ID only in the login binding. The Google Cloud project behind the OAuth credentials needs [access and permissible use](https://developers.google.com/google-ads/api/docs/access-levels) for reporting on the relevant account type. Test access alone cannot read production accounts. The OAuth adwords scope can allow writes. Restrict the [Google role](https://support.google.com/google-ads/answer/9977851) and use a separate identity from the dedicated pause connection, which still requires Standard or Admin edit access for its pause-capable bearer. Never put credentials in tool input. Use exactly one reporting OAuth mode. Direct inventory also works alongside an HTTP network when the operator separately supplies Google reporting bindings. It never sends a request to the broker.

Omit `TRIVET_GOOGLE_DEVELOPER_TOKEN` for all direct Google tools. See [connection and migration](google-connection.md) for existing private bindings, project eligibility and independent authority.

The Worker uses [v26 Search](campaigns.md#google-wire-and-verification) for client metadata, then [campaign](https://developers.google.com/google-ads/api/fields/v26/campaign) totals and the same interval segmented by date. It includes ENABLED, PAUSED and REMOVED. Each query is limited to ten pages and 20,000 rows, with at most 10,000 per provider page. Narrow the window for large daily reports. There is no durable cursor or atomic cross-query snapshot. The read rejects retrievals over a minute and stale HTTP timestamps when supplied. Stay within [37 months](https://developers.google.com/google-ads/api/docs/reporting/zero-metrics) for daily data and allow for reporting lag. [Cost](https://developers.google.com/google-ads/api/fields/v26/metrics#metrics.cost_micros) reflects Google’s reported CPC and CPM costs for the period. Reconcile billing separately. Integer counts and costs must agree exactly. Fractional conversion totals allow floating-point differences up to 1e-8 times the larger of one and the absolute daily sum.

[Google conversions](https://developers.google.com/google-ads/api/fields/v26/metrics#metrics.conversions) reflect configured included actions and attribution on interaction dates. They can be fractional, delayed, modelled or adjusted. They are [what Google credits to its ads](close.md#what-the-ad-platform-counts-for-itself), not what the ads caused, and do not establish unique buyers, qualified leads, receipts, profit or causal lift. The report contains campaign aggregates only. Live query acceptance, account access, delivery and billing remain unverified.

## Reversal and return

From 0.1.24 keep rer 0.2.262 paired. No migration or automatic grants. Follow [Operations](../OPERATIONS.md#trivet-0123) to isolate all agent traffic, pause scheduling and drain calls and writers. Reconcile pending effects independently before switching Worker and assets together. Keep the same origin, private bindings, database, usage, audit, holds, reviews, expiry, revocations, erasures, Stop, both Pauses and pending attempts. Run the retained 0.1.24 build in isolation for health checks only. It lacks inventory. Never rewind storage, replay effects or reopen access to recover a read. On return to 0.1.25 verify preserved controls and denials, refresh discovery and reread under current authority. Stay closed on disagreement.

For the [retained test](../tests/google-inventory-return.mjs), keep the built `dist/server` of `c5ddc9098d0fd76e079e70202e4e6c6b53ca96eb` outside the checkout. Build the candidate and run `TRIVET_PARENT_24=/path/to/server node --test tests/google-inventory.test.mjs tests/google-inventory-return.mjs`. The local Worker uses disposable storage and synthetic outbound responses.
