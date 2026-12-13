import assert from 'node:assert/strict'
import test from 'node:test'
import { runSignal } from '../src/trivet/signal.ts'

const destination = {
  account: '1234567890', loginAccount: '1234567890', action: '217654321',
  type: 'UPLOAD_CLICKS', enabled: true, evidence: 'ads-action-read-27',
  checkedAt: '2026-10-15T12:00:00Z', windowDays: 30,
}
const job = {
  asOf: '2026-10-15T12:01:00Z', destination,
  policy: {
    decision: 'allow', purpose: 'conversion_measurement', reference: 'policy-ads-v3',
    account: destination.account, action: destination.action,
  },
}
const baseEvent = {
  eventId: 'crm-deal-184', transactionId: 'invoice-2026-184', selected: true, firstParty: true,
  occurredAt: '2026-10-12T15:10:31Z', clickAt: '2026-10-08T09:22:01Z', source: 'OTHER',
  consent: { adUserData: 'granted', evidence: 'form-consent-184', capturedAt: '2026-10-08T09:24:00Z' },
  gclid: 'Cj0KCQjwxY-DBhCAF0synthetic184_EALw_wcB', valueMicros: 120_000_036, currency: 'USD',
}
const secondEvent = {
  ...baseEvent, eventId: 'crm-deal-186', transactionId: 'invoice-2026-186',
  gclid: 'Cj0KCQjwxY-DBhCAF0synthetic186_EALw_wcB', valueMicros: 80_000_000,
}
const receiptInput = {
  op: 'receipt', response: { requestId: 'ingest-29c4a' }, observedAt: '2026-10-15T12:02:00Z',
}

test('previews a mixed batch and builds the Google request for eligible events', () => {
  const events = [
    { ...baseEvent, selected: false },
    { ...baseEvent, consent: { adUserData: 'denied' } },
    { ...baseEvent, gclid: undefined },
    { ...baseEvent, valueMicros: Number.MAX_SAFE_INTEGER + 1 },
    { ...baseEvent, occurredAt: '2026-09-31T10:00:00Z' },
    baseEvent,
    { ...secondEvent, transactionId: baseEvent.transactionId },
  ]
  const preview = runSignal({ ...job, op: 'validate', events })
  assert.equal(preview.request, null)
  assert.deepEqual(preview.exclusions.map(({ index, code }) => [index, code]), [
    [0, 'local_only'], [1, 'ad_user_data_consent_required'], [2, 'gclid_required'],
    [3, 'invalid_value_or_currency'], [4, 'invalid_event_time_or_source'], [6, 'duplicate_identity'],
  ])
  assert.equal(preview.disclosure.policyRef, job.policy.reference)
  assert.equal(preview.disclosure.events[0].consentEvidence, baseEvent.consent.evidence)
  assert.ok(!JSON.stringify(preview).includes(baseEvent.gclid))
  const { request } = runSignal({ ...job, op: 'submit', events, validateOnly: false })
  assert.deepEqual(request, {
    destinations: [{
      operatingAccount: { accountType: 'GOOGLE_ADS', accountId: destination.account },
      loginAccount: { accountType: 'GOOGLE_ADS', accountId: destination.loginAccount },
      productDestinationId: destination.action,
    }],
    events: [{
      transactionId: baseEvent.transactionId, eventTimestamp: '2026-10-12T15:10:31.000Z',
      eventSource: 'OTHER', adIdentifiers: { gclid: baseEvent.gclid },
      consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' },
      conversionValue: 120.000036, currency: 'USD',
    }],
    validateOnly: false,
  })
  const check = (update) => runSignal({ ...job, op: 'validate', events: [baseEvent], ...update }).exclusions[0].code
  assert.equal(check({ destination: { ...destination, type: 'WEBPAGE' } }), 'unsupported_conversion_action')
  assert.equal(check({ policy: { ...job.policy, action: '217654322' } }), 'policy_not_allowed')
  assert.equal(check({ events: [{ ...baseEvent, valueMicros: Number.MAX_SAFE_INTEGER }] }),
    'unrepresentable_provider_value')
  assert.equal(check({ events: [{ ...baseEvent, clickAt: '2026-09-09T09:22:01Z' }] }), 'click_outside_window')
})

test('keeps receipt replay idempotent and validation-only requests outside the ledger', () => {
  const submit = { ...job, op: 'submit', events: [baseEvent] }
  const dry = runSignal({ ...submit, validateOnly: true })
  assert.deepEqual(runSignal({ ...receiptInput, disclosure: dry.disclosure }), { ok: false, code: 'validation_only' })
  const { disclosure } = runSignal({ ...submit, validateOnly: false })
  const saved = runSignal({ ...receiptInput, disclosure })
  const receipts = [saved.receipt]
  assert.equal(saved.added, true)
  assert.equal(saved.receipt.disclosure.events[0].eventId, baseEvent.eventId)
  assert.deepEqual(runSignal({ ...receiptInput, disclosure, receipts }), { ...saved, added: false })
  const repeated = runSignal({ ...submit, validateOnly: false, receipts })
  assert.equal(repeated.request, null)
  assert.equal(repeated.exclusions[0].code, 'duplicate_identity')
  assert.equal(runSignal({ ...receiptInput, response: { requestId: 'different-id' }, disclosure, receipts }).code,
    'duplicate_identity')
})

test('uses provider record indices and retains attribution as unverified', () => {
  const { disclosure } = runSignal({ ...job, op: 'submit', validateOnly: false, events: [
    { ...baseEvent, gclid: undefined }, baseEvent, secondEvent,
  ] })
  const { receipt } = runSignal({ ...receiptInput, disclosure })
  const row = {
    destination: {
      operatingAccount: { accountType: 'GOOGLE_ADS', accountId: destination.account },
      productDestinationId: destination.action,
    },
    requestStatus: 'PARTIAL_SUCCESS', eventsIngestionStatus: { recordCount: '2' },
    errorInfo: { errorCounts: [{ reason: 'PROCESSING_ERROR_REASON_INVALID_GCLID', recordCount: '1', recordIndices: [0] }] },
    warningInfo: { warningCounts: [
      { reason: 'PROCESSING_WARNING_REASON_CUSTOM_VARIABLE_NOT_PREDEFINED', recordCount: '1', recordIndices: [1] },
    ] },
  }
  const input = { op: 'diagnostics', receipt, requestId: receipt.requestId, observedAt: '2026-10-15T12:04:00Z' }
  const status = runSignal({ ...input, response: { requestStatusPerDestination: [row] } })
  assert.equal(status.attribution, 'unverified')
  assert.deepEqual(status.eventProcessing.map(({ eventId, processing }) => [eventId, processing]),
    [[baseEvent.eventId, 'failed'], [secondEvent.eventId, 'processed']])
  assert.deepEqual(status.warnings[0].recordIndices, [1])
  const aggregate = runSignal({ ...input, response: { requestStatusPerDestination: [{
    ...row, errorInfo: { errorCounts: [{ reason: 'PROCESSING_ERROR_REASON_INVALID_GCLID', recordCount: '1' }] },
  }] } })
  assert.deepEqual(aggregate.eventProcessing.map(({ processing }) => processing), ['unknown', 'unknown'])
  assert.equal(runSignal({ ...input, requestId: 'other-request' }).code, 'invalid_status_observation')
})

test('ties a correction to the original account, transaction and receipt', () => {
  const { disclosure } = runSignal({ ...job, op: 'submit', validateOnly: false, events: [baseEvent] })
  const { receipt } = runSignal({ ...receiptInput, disclosure })
  const correction = { op: 'correction', receipt, eventId: baseEvent.eventId }
  const restated = runSignal({ ...correction, kind: 'restate', valueMicros: 100_000_000, currency: 'USD' })
  assert.equal(restated.original.transactionId, baseEvent.transactionId)
  assert.equal(restated.original.requestId, receipt.requestId)
  assert.equal(restated.capability, 'supported_if_matched')
  assert.equal(restated.code, 'unmatched_transaction_can_create_conversion')
  assert.equal(runSignal({ ...correction, kind: 'retract' }).capability, 'unsupported')
})
