# Campaign incident recovery

Call `runRecovery(input)` with one account's JSON evidence. Use
`incident.inspect` for diagnosis or `campaign.recover` with a single
`request` for a control and its readback. Invalid input returns
`{ "ok": false, "error": "…" }`. A valid result includes the scoped diagnosis,
exposure, and recovery status as of the supplied UTC timestamp.

```json
{
  "operation": "campaign.recover",
  "account": { "provider": "google", "id": "ACCOUNT_ID", "currency": "USD" },
  "asOf": "2026-08-20T11:00:00Z",
  "incident": {
    "id": "INCIDENT_ID",
    "signalId": "AFTER_OBSERVATION",
    "change": {
      "id": "PROVIDER_CHANGE_ID", "actor": null, "at": "2026-08-20T09:00:00Z",
      "kind": "budget", "resourceId": "BUDGET_ID",
      "before": 50000000, "after": 150000000
    }
  },
  "observations": [
    {
      "id": "BEFORE_OBSERVATION", "at": "2026-08-20T08:00:00Z", "revision": "r18",
      "kind": "budget", "resourceId": "BUDGET_ID", "campaigns": ["CAMPAIGN_A", "CAMPAIGN_B"],
      "value": 50000000
    },
    {
      "id": "AFTER_OBSERVATION", "at": "2026-08-20T10:00:00Z", "revision": "r19",
      "kind": "budget", "resourceId": "BUDGET_ID", "campaigns": ["CAMPAIGN_A", "CAMPAIGN_B"],
      "value": 150000000
    }
  ],
  "exposure": [
    {
      "id": "SPEND_OBSERVATION", "campaignId": "CAMPAIGN_A", "at": "2026-08-20T10:30:00Z",
      "from": "2026-08-20T00:00:00Z", "through": "2026-08-20T10:00:00Z",
      "costMicros": 112400000, "pendingMicros": 9420000,
      "impressions": 1374, "purchases": 2, "expiredOpportunities": 5
    }
  ],
  "support": [
    {
      "id": "CAPABILITY_OBSERVATION", "at": "2026-08-20T10:00:00Z",
      "action": "restore", "kind": "budget", "resourceId": "BUDGET_ID", "supported": true
    }
  ],
  "request": { "action": "restore", "kind": "budget", "resourceId": "BUDGET_ID" }
}
```

This returns a `ready` restore for the observed budget revision, with both
campaigns in scope and a desired setting of 50,000,000 micros. Budget diagnosis
reports the observed setting increase. Accrued and pending spend come from
dated exposure records. Each observation is preserved, including overlapping
periods, late reports and unknown (`null`) metrics. Use native IDs, one account
currency and safe integer micros throughout.

Each observation includes `id`, UTC `at`, `revision`, `kind`, `resourceId`,
`campaigns` and `value`. A campaign uses its own ID in `campaigns`, with its
configured status in `value` (`enabled`, `paused`, `removed`) and
`effective` delivery (`delivering`, `paused`, `limited`, `stopped`,
`unknown`). A destination uses the ad ID and configured URL with `statusCode`,
`finalUrl` and `issue` (each nullable, with issue values `unreachable`,
`wrong-offer`, `missing-tracking`). A review uses the ad ID and creative
revision with `status` (`disapproved`, `pending`, `approved`), nullable
`reason`, and nullable `appeal` with case `id` and `decision`
(`pending`, `approved`, `rejected`). A disapproval requires its provider
reason. An appeal request includes `correctionEvidence` IDs.

The caller supplies trusted provider observations and capability evidence. A
`ready` control describes the exact action and precondition for the integration
to check under current authority and Pause. Retain the plan evidence, returned
`plannedAt` and opaque control `id`. After an attempt, reuse the request with
that `plannedAt` and add a `receipt` with `controlId`, `externalId` (or
`null`), UTC `at`, `actor` and `outcome` (`accepted`, `failed`,
`unknown`). For a pause or restore, append the independently acquired provider
observation with `readbackFor` set to the control ID. A pause verifies only
when configured and effective state are both paused. A destination restore
also requires a successful destination check. For an appeal, use the provider
case ID as `externalId` and append current review observations for that case.
The result retains the original change, receipt and current observation. Persist
them through the integration's audit trail and keep `unconfirmed` or `pending`
outcomes open. Reconcile an uncertain attempt through readback before retrying.
The function performs local JSON validation and comparison only.
