# Keep Google Ads reporting connected

An operator can authorise **one client** for recurring reports. Each admitted
Google report obtains a short-lived bearer from Google using the same offline
consent. No hourly update, scheduled job, extra agent grant or interactive sign-in
is needed while that consent remains usable. Existing installations using a
current bearer alone keep their original behaviour.

## Operator setup

1. Check every existing `campaigns:read` delegation. It covers account-wide
   spend including campaigns created outside Trivet. Honour native scope, sponsor,
   expiry, approval and review limits. Keep HTTP installations on their original
   network. Direct Google reporting cannot manage campaigns.
2. Use an [eligible Google Ads API project](google-connection.md), a
   confidential web OAuth client and **read-only Google Ads account access**.
   The operator handles the [Google sign-in and offline authorisation](https://developers.google.com/identity/protocols/oauth2/web-server#offline)
   with the registered redirect URI, `access_type=offline` and the
   `https://www.googleapis.com/auth/adwords` scope. This scope can support
   writes, so limit the account role at Google. Reuse an existing eligible
   refresh grant from that same client. Trivet has no consent callback and
   cannot turn an access token into offline consent.
3. Use the installation's managed Worker secrets. For an owner-run installation
   the same names are in `deploy.json` for a private mode-0600 `--env-file`.
   Keep credentials out of public settings, tool arguments, Git, messages, logs,
   reports and handovers. Use the same client account and manager relationship
   when switching modes. Stop scheduling reads and drain in-flight calls first.

| Private binding | Setting |
| --- | --- |
| `TRIVET_AD_NETWORK` | `google` |
| `TRIVET_GOOGLE_CUSTOMER_ID` | Client customer ID, ten digits without hyphens |
| `TRIVET_GOOGLE_LOGIN_CUSTOMER_ID` | Only when using a manager, its ten digits without hyphens |
| `TRIVET_GOOGLE_DEVELOPER_TOKEN` | Optional legacy binding only. Omit for new installations |
| `TRIVET_GOOGLE_CLIENT_ID` | Offline mode, OAuth client that received consent |
| `TRIVET_GOOGLE_CLIENT_SECRET` | Offline mode, that client's secret |
| `TRIVET_GOOGLE_REFRESH_TOKEN` | Offline mode, its long-lived grant |
| `TRIVET_GOOGLE_ACCESS_TOKEN` | Current-bearer mode only, manually replaced when it expires |

Choose exactly one mode. For automatic renewal install all three offline values
and remove the current bearer binding in the same configuration change. Even
an empty leftover binding can prevent connection. No automatic fallback.
Confirm with the [manager's two-window check](agents.md#check-two-reporting-windows).
To disconnect, pause access, remove the private bindings and have the operator
revoke the grant at Google after checking other users of the same project.
Withdrawing company delegation is separate from revoking Google consent.
A request already sent may finish.

## Google contract and failure handling

Checked against Google's public documentation on 2026-12-21 UTC.

- [Refresh](https://developers.google.com/identity/protocols/oauth2/web-server#offline)
  uses HTTPS POST to `https://oauth2.googleapis.com/token`, form-encoded
  `grant_type=refresh_token`, `client_id`, `client_secret` and `refresh_token`.
  No scope expansion, developer token, manager ID or agent credential goes to
  that endpoint. Expect HTTP 200 JSON with a nonempty `access_token`,
  `token_type` Bearer and a positive integer `expires_in` in seconds. If
  `scope` is present it must include the Ads scope. Use ordinary bearer refresh
  grants. Proof-bound grants and rotating refresh credentials are unsupported.
- [Ads authentication](https://developers.google.com/google-ads/api/rest/auth)
  sends the bearer in Authorization, any configured legacy `developer-token`
  and the optional manager in `login-customer-id` only to the fixed
  [v26 Search endpoint](campaigns.md#google-wire-and-verification).
  Neither request follows redirects. Each has a 15-second timeout.
- The Worker checks company authority before exchange, before each Search
  and before returning data. Concurrent reports exchange independently.
  Each reuses its bearer across pages only for that report. Expiry measured
  from the exchange start or an Ads 401 permits **one** more exchange per
  report. Only a rejected Search page can repeat with its exact query and
  cursor. No 403 retry, broker request, campaign mutation or stored bearer.
  Allow for an OAuth request per report when planning frequency and quotas.

| Observation | Action |
| --- | --- |
| `no_source` | Operator checks account, network and the complete, exclusive binding set. |
| `refresh_denied` | Stop retrying. Google returned 400, 401 or 403. Check the client and [grant lifetime](https://developers.google.com/identity/protocols/oauth2#expiration). Revocation, expiry, testing status or session policy can require operator action. Check the cause before obtaining new consent. |
| `refresh_failed` | Exchange unavailable, redirected or unusable. Investigate configuration and availability, then make a fresh authorised read with backoff. |
| `access_denied` | Check account role, manager link, developer access and OAuth mode. Repeated 401 or a 403 ends the read. |
| `authority_changed` | Discard the read and rediscover under current authority. Respect Pause, Stop, withdrawals and retirement. |

A failed report supplies no totals. Audit records the tool call and disposition.
Check the report's own status even for a completed call.

## Collect an approved report in v0.1.23

Pass the original `requestState` with the same arguments. Each successful
collection reads Google again and returns the original approval receipt.
A campaign or day that was not in the approved report ends it with
`approval_evidence_changed`. Ask again without `requestState`.
If the fresh report fails, the tool refuses with `read_failed` or `no_source`
and safe reasons. Stop on `refresh_denied`. Never substitute the earlier
figures. For any installation that has applied 0028 or 0029, follow the
[0.1.23 cutover](../OPERATIONS.md#trivet-0123) instead of the earlier procedure below.

## Reverse and return with v0.1.22

1. Stop scheduling. Follow steps 1–3 of [campaign recovery](campaigns.md#recover-an-interruption-or-return-to-v0114).
   Keep the full commitment reserved. Verify paused or stopped delivery and
   reconcile unresolved writes by original identity, key and ID. Never
   replay a purchase or change. Defer reversal on uncertainty.
2. Drain calls, set global Pause and verify refusal. Restore the v0.1.21
   Worker and assets together at the same origin. Preserve stores, migrations,
   policies, limits, grants, expiries, approvals, reviews, withdrawals, retired
   identities, Stop, receipts, histories, ledgers and private configuration.
   Keep spending suspended. Never rewind data or regrant access.
3. v0.1.21 understands only the current bearer. Leave refresh-only reporting
   suspended with its secrets retained privately. The older managed spec
   omits Google bindings. Preserve their custody independently. Existing
   current-bearer installations can retain that mode under the same authority.
4. Return the v0.1.22 Worker and assets on the same stores. Verify the original
   private mode and customer, Pause, Stop, withdrawals, holds and audit on both
   sides. Reopen saved comparisons by ID. After authorised resumption, refresh
   discovery and repeat the two-window check. Reconcile independently before
   resuming any other work.

For local evidence retain the pinned v0.1.21 `dist/server` from
`60c704d32cd5812559a430f18834b77c8283e26a` outside the checkout. Build
the candidate and run the following on synthetic storage.

```sh
TRIVET_PARENT_21=/path/to/retained/server node --test tests/google-spend.test.mjs tests/google-renew.test.mjs tests/google-authority.test.mjs tests/google-reversal.mjs
```

The outbound edge simulates Google. These journeys cannot establish live
consent, Google query acceptance, quotas or hosted secret provisioning.
