# Connect Google Ads and check one campaign

## What changed in 0.1.26

In 0.1.25, inventory could succeed while monthly reporting returned `no_source` and inspection and pause refused with `network_not_connected` solely because a developer token was absent. All four now support the same Google Cloud project access model. Each still requires its own authority.

Google [retired developer tokens](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) on 9 September 2026. The Google Cloud project that issued the OAuth client determines API access. Google transferred active access based on the preceding 90 days of use. Check each project in Google Cloud, including a separate pause project if used. Never assume a transfer succeeded. Enable the Google Ads API. [Test access](https://developers.google.com/google-ads/api/docs/access-levels) covers test accounts only. Production needs eligible production access and available quota. For Standard API access check permissible use. Reporting covers reads. A pause requires Ad creation / management.

Checked 2026-12-21 UTC against the sunset notice, [REST authentication](https://developers.google.com/google-ads/api/rest/auth), [access model](https://developers.google.com/google-ads/api/docs/oauth/access-model), [v26 REST discovery](https://googleads.googleapis.com/$discovery/rest?version=v26) and Google's [Python client 35.2.0](https://pypi.org/project/google-ads/35.2.0/). In the published package, `google/ads/googleads/client.py` accepts an omitted developer token and `interceptors/metadata_interceptor.py` conditionally adds its metadata. The dated sunset guidance supersedes older page summaries requiring it. Google currently ignores the optional header and warns of future rejection. Trivet sends `developer-token` only to Ads when a nonblank legacy binding exists. Omit it for new setups. Never invent a value or substitute a project ID.

## Before enabling access

1. Check the [effective Google role](https://support.google.com/google-ads/answer/9977851) for the exact advertiser, including inherited manager access. Both Search and Mutate use `https://www.googleapis.com/auth/adwords`. This scope alone cannot isolate reads. Use a Read-only identity for [reporting](google-reporting.md) with either the existing current bearer or the complete offline OAuth set. Use a **different** identity with Standard or Admin edit access for the [dedicated connection](google-pause.md#operator-prerequisites). Supply its current bearer separately only when authorised. Trivet can reject identical bearer values but cannot prove distinct identities, roles or project eligibility from opaque tokens.
2. Use private bindings. Keep `TRIVET_GOOGLE_CUSTOMER_ID` on the ten-digit client. When using a linked manager, set `TRIVET_GOOGLE_LOGIN_CUSTOMER_ID` to its ten digits for the shared `login-customer-id` header. Omit it for direct access. Inspection and pause require `TRIVET_GOOGLE_PAUSE_CUSTOMER_ID` equal to the client and `TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN`. Withhold both to leave that connection off. Reporting never renews the dedicated bearer.
3. Review existing delegation, site, sponsor, expiry, pending holds and policy before upgrading. Previously blocked paths can now work with existing valid access. Removing a legacy binding **does not disable access**. Withdraw unwanted authority and disconnect the relevant credentials. No scopes are added. Keep the HTTP broker selector for broker installations. Direct inventory and the dedicated connection can coexist with it. Direct monthly reads require `TRIVET_AD_NETWORK=google`. No automatic switch or broker fallback.

## Manager check

Use the paired installation's `/mcp` for an active owner or administrator. Refresh `tools/list`. The [synthetic journey](../tests/google-connection.test.mjs) makes these `tools/call` requests separately. Stop at the boundary of your delegation.

| Tool | Scope | Arguments and decision |
| --- | --- | --- |
| `trivet.campaign.google_inventory` | `google:inventory` | `{"account":"1234567890","from":"2025-05-01","through":"2025-05-02"}` · Require complete [dated evidence](google-inventory.md). Campaign 71 has 7,200,003 USD micros across two observed days. Zero conversions alone cannot justify a pause. |
| `trivet.campaign.google_state` | `google:inspect` | `{"account":"1234567890","campaignId":"71"}` · Check the full resource, both ENABLED states, fresh observation, prior attempts and reversals. |
| `trivet.campaign.read` | `campaigns:read` | `{"account":"1234567890","month":"2025-05"}` · Check currency, time zone and independent account control. The complete month totals 7,200,020 micros including 17 on campaign 72. The interval overlaps this month. Never sum them. |
| `trivet.campaign.google_pause` | `google:pause` | Only under explicit authority for this managed pair and current live and sensitive policy, follow the [pause procedure](google-pause.md#manager-procedure). Supply the exact pair and a unique decision key. Check the exact target and status-only change on any hold. Approval can execute it. |
| `trivet.campaign.google_state` | `google:inspect` | Read the same pair again. Match the attempt and require fresh PAUSED status. Verify subsequent delivery and cost independently. |

Stop on gaps, conflicting IDs, stale observations or changed authority. The Worker rejects stale HTTP Date or Age evidence beyond one minute when supplied. These headers cannot establish provider data finality. Check Google access on denial. Never retry under another identity. Honour both Pauses, Stop, withdrawal, erasure and retirement. Follow up reviews and use [approved collection](agents.md#collect-an-approved-result) under current authority. Preserve audit and original receipts. An uncertain mutation remains pending. Never reissue it, even with another key. An authorised fresh inspection can confirm PAUSED. A request in flight can still finish.

Only synthetic local Worker calls have been exercised. Live project admission, consent, role inheritance, query acceptance, mutation propagation, delivery, billing and savings remain unverified.

## Upgrade, reversal and return

Keep rer 0.2.262 paired and migration 0030 intact. No schema change. Follow [Operations](../OPERATIONS.md#trivet-0123) for isolation and draining. Stop scheduling, pause agents, block every entry point and drain calls, approvals and writers. Reconcile provider effects independently. Defer reversal while uncertain. Switch Worker and assets together at the same origin. Keep configuration, D1, attempts, usage, receipts, audit, holds, reviews, expiry, withdrawals, erasures, retirement, both Pauses and Stop. Run retained .25 in isolation for health only. Never add a placeholder to restore the old paths. Never rewind storage, replay effects or restore expired rights. On return check preserved controls and denials, refresh discovery and reread under current authority before reopening. Stay closed on mismatch.

For [local rehearsal](../tests/google-connection-return.mjs) retain the built `dist/server` from `df927e269827988618ca804ba19b5b3c9fff0bc2` outside the checkout. Build .26 and run `TRIVET_PARENT_25=/path/to/server node --test tests/google-connection-return.mjs tests/google-connection.test.mjs` with disposable synthetic storage and outbound fixtures.
