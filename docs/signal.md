# Google Ads conversion signal

`runSignal(input: unknown): unknown` evaluates an explicit selection of first-party
outcomes. It supports GCLID-based offline conversions to one enabled Google Ads
`UPLOAD_CLICKS` conversion action per request. The operating account owns the
action. The login account identifies the advertiser account or its authorized
manager. The caller supplies observed destination configuration and a policy
decision scoped to that account and action.

## Preview and build

Replace the angle-bracket placeholders with locally held references and a GCLID.
Times use UTC with seconds and optional milliseconds. Use stable local event
and provider transaction IDs. The transaction ID can be the stable order ID or
the event ID. Use opaque IDs and evidence references. Supply `clickAt` when
available so the preview can check the configured click-through window.

```json
{
  "op": "validate",
  "asOf": "2026-10-15T12:01:00Z",
  "destination": {
    "account": "<10-digit account ID>",
    "loginAccount": "<10-digit login account ID>",
    "action": "<conversion action ID>",
    "type": "UPLOAD_CLICKS",
    "enabled": true,
    "checkedAt": "2026-10-15T12:00:00Z",
    "evidence": "<destination evidence reference>",
    "windowDays": 30
  },
  "policy": {
    "decision": "allow",
    "purpose": "conversion_measurement",
    "reference": "<policy decision reference>",
    "account": "<10-digit account ID>",
    "action": "<conversion action ID>"
  },
  "events": [{
    "eventId": "<local event ID>",
    "transactionId": "<stable transaction ID>",
    "selected": true,
    "firstParty": true,
    "occurredAt": "2026-10-12T15:10:31Z",
    "source": "OTHER",
    "valueMicros": 120000036,
    "currency": "USD",
    "gclid": "<first-party click ID>",
    "consent": {
      "adUserData": "granted",
      "capturedAt": "2026-10-08T09:24:00Z",
      "evidence": "<consent evidence reference>"
    }
  }]
}
```

Preview yields an ordered disclosure and exclusions with the input index, event
ID when available and reason. Only events explicitly selected with current
ad-user-data consent evidence and an eligible destination can enter the disclosure.
The provider request sets ad personalization to denied for this measurement job.

For a request body, use the same input with `"op": "submit"` and an explicit
`"validateOnly": true` for provider validation or `false` for proposed ingestion.
`request` is null when nothing is eligible. The request contains the GCLID and
Google's numeric `conversionValue`. Domain amounts and disclosures retain integer
micros. The builder excludes values that cannot be represented exactly to the
micro in the provider JSON. The disclosure carries policy, destination and
consent evidence references and the ordered event identities.

## Receipt and status

The host stores the exact disclosure used for an authorized request and associates
the actual transport response with it. In the examples below replace each
angle-bracket disclosure, receipt or array placeholder with the corresponding JSON
object or array.

```json
{
  "op": "receipt",
  "disclosure": "<disclosure from submit>",
  "response": { "requestId": "<Google request ID>" },
  "observedAt": "2026-10-15T12:02:00Z",
  "receipts": []
}
```

Persist the returned `receipt` when `added` is true. Pass stored receipts to
subsequent `validate`, `submit` and `receipt` operations via the `receipts` array.
Identity is scoped to the operating account and conversion action. Either a
repeated local event ID or a repeated provider transaction ID excludes a new
submission. Replaying the same request ID and disclosure returns the original
receipt with `added: false`. Provider validation-only responses cannot enter
the ingestion ledger.

```json
{
  "op": "diagnostics",
  "receipt": "<stored receipt>",
  "requestId": "<Google request ID used for lookup>",
  "observedAt": "2026-10-15T12:04:00Z",
  "response": { "requestStatusPerDestination": "<Google status response rows>" }
}
```

A receipt identifies the events in the accepted request. Status observations
preserve Google error and warning counts and index lists. Indices refer to the
disclosed order after local exclusions. In partial processing, event status
stays unknown where the reported indices do not resolve it. Attribution
remains unverified.

## Corrections and transport

```json
{
  "op": "correction",
  "receipt": "<stored original receipt>",
  "eventId": "<local event ID>",
  "kind": "restate",
  "valueMicros": 100000000,
  "currency": "USD"
}
```

The result identifies the original destination, event, transaction and request.
Google supports a value restatement when it matches the same transaction in the
same action. An unmatched transaction can create a new conversion. The caller
needs independent confirmation of the original before any correction is sent.
`retract` and `replace_identifiers` return unsupported for this path.

`SignalTransport` defines future ingestion and status retrieval. Integration
owns current authority, Pause, declared externals, association of provider
observations with the submitted plan, durable identity reservations and
ambiguous timeout handling. These local operations build data and interpret
observations.

[Offline event format](https://developers.google.com/data-manager/api/devguides/events/google-ads/offline/send-events) ·
[Status and diagnostics](https://developers.google.com/data-manager/api/devguides/diagnostics) ·
[Conversion adjustments](https://developers.google.com/data-manager/api/devguides/events/google-ads/conversion-adjustments)
