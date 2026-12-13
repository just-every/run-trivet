import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runRecovery } from '../src/trivet/recovery.ts'

const timestamp = hour => `2026-08-20T${String(hour).padStart(2, '0')}:00:00Z`
const account = { provider: 'google', id: '5801902741', currency: 'USD' }
const campaigns = ['18206421070', '18206421071']
const budget = { kind: 'budget', resourceId: '982000412' }
const campaign = { kind: 'campaign', resourceId: campaigns[0] }
const ad = { kind: 'review', resourceId: '626371123' }
const destination = { ...ad, kind: 'destination' }
const observation = (target, id, hour, revision, fields) => ({
  ...target, id, at: timestamp(hour), revision, campaigns, ...fields,
})
const supported = (target, action, supported = true) => ({
  ...target, id: `cap-${action}`, at: timestamp(8), action, supported,
})

function inspect(signal, observations, change) {
  return {
    operation: 'incident.inspect', account, asOf: timestamp(11), observations, exposure: [],
    incident: { id: 'SEARCH-471', signalId: signal.id, ...(change && { change }) },
  }
}

function request(job, target, action, options = {}) {
  return { ...job, operation: 'campaign.recover', request: { ...target, action, ...options } }
}

function receiptFor(control, outcome = 'accepted', externalId = 'google-request-231872') {
  return { controlId: control.id, actor: 'search-operator', at: timestamp(12), outcome, externalId }
}

test('shared budget recovery retains the original edit and verifies the exact amount', () => {
  const before = observation(budget, 'budget-before', 8, '18', { value: 50_000_000 })
  const spike = observation(budget, 'budget-spike', 10, '19', { value: 150_000_000 })
  const change = { ...budget, id: 'google-change-329', at: timestamp(9), actor: 'agency-operator',
    before: before.value, after: spike.value }
  const job = inspect(spike, [spike, before], change)
  job.support = [supported(budget, 'restore')]
  const input = request(job, budget, 'restore')
  const result = runRecovery(input)
  assert.equal(result.diagnosis.verified, true)
  assert.equal(result.diagnosis.linked, true)
  assert.deepEqual(result.diagnosis.campaigns, campaigns)
  assert.equal(result.diagnosis.increaseMicros, 100_000_000)
  assert.equal(result.diagnosis.change.actor, 'agency-operator')
  assert.equal(result.recovery.status, 'ready')
  const { control } = result.recovery
  assert.deepEqual(control.precondition, { revision: '19', value: spike.value, campaigns })

  const receipt = receiptFor(control, 'unknown', null)
  const restored = observation(budget, 'budget-readback', 13, '20', { value: before.value, readbackFor: control.id })
  const later = { ...input, asOf: timestamp(14), observations: [...input.observations, restored] }
  const savedRequest = { ...input.request, plannedAt: control.plannedAt }
  assert.equal(runRecovery({ ...later, request: savedRequest }).recovery.status, 'stale')
  const confirmation = { ...later, request: { ...savedRequest, receipt } }
  const confirmed = runRecovery(confirmation)
  assert.equal(confirmed.recovery.status, 'verified')
  assert.equal(confirmed.recovery.readback.value, 50_000_000)
  assert.equal(confirmed.diagnosis.change.id, change.id)

  const other = observation({ ...budget, resourceId: '982000413' }, 'foreign-budget', 13, '20',
    { value: before.value, readbackFor: control.id })
  assert.equal(runRecovery({ ...confirmation, observations: [...input.observations, other] }).recovery.status, 'unconfirmed')
  const otherReceipt = { ...receipt, controlId: 'different-control' }
  assert.equal(runRecovery({ ...confirmation, request: { ...savedRequest, receipt: otherReceipt } })
    .recovery.status, 'receipt-mismatch')
  assert.equal(runRecovery({ ...job, observations: [before, { ...spike, value: Number.MAX_SAFE_INTEGER + 1 }] }).ok, false)
})

test('broken destination pause requires effective provider status and preserves late exposure', () => {
  const priorUrl = 'https://www.morrow-automation.example/industrial-controls'
  const badUrl = 'https://www.morrow-automation.example/catalog-v2'
  const baseline = observation(destination, 'destination-before', 8, '7',
    { value: priorUrl, statusCode: 200, finalUrl: priorUrl, issue: null })
  const broken = observation(destination, 'destination-404', 10, '8',
    { value: badUrl, statusCode: 404, finalUrl: badUrl, issue: null })
  const change = { ...destination, id: 'google-change-397', at: timestamp(9), actor: null, before: priorUrl, after: badUrl }
  const live = observation(campaign, 'campaign-live', 10, '23',
    { campaigns: [campaign.resourceId], value: 'enabled', effective: 'delivering' })
  const job = inspect(broken, [baseline, broken, live], change)
  job.support = [supported(campaign, 'pause'), supported(destination, 'restore')]
  const restore = request(job, destination, 'restore')
  const { control: correction } = runRecovery(restore).recovery
  const corrected = observation(destination, 'destination-corrected', 13, '9',
    { value: priorUrl, statusCode: 200, finalUrl: priorUrl, issue: null, readbackFor: correction.id })
  const checked = { ...restore, asOf: timestamp(14), observations: [...job.observations, corrected],
    request: { ...restore.request, plannedAt: correction.plannedAt, receipt: receiptFor(correction) } }
  assert.equal(runRecovery(checked).recovery.status, 'verified')
  const brokenAgain = { ...corrected, statusCode: 404 }
  assert.equal(runRecovery({ ...checked, observations: [...job.observations, brokenAgain] }).recovery.status, 'unconfirmed')
  const input = request(job, campaign, 'pause')
  const { control } = runRecovery(input).recovery
  const receipt = receiptFor(control)
  const paused = observation(campaign, 'pause-readback', 13, '24',
    { campaigns: [campaign.resourceId], value: 'paused', effective: 'paused', readbackFor: control.id })
  const exposure = { id: 'report-page-31', at: timestamp(14), from: timestamp(8), through: timestamp(14),
    campaignId: campaign.resourceId, costMicros: 114_820_000, pendingMicros: 9_240_000, impressions: 1374,
    purchases: 2, expiredOpportunities: 5 }
  const applied = { ...input, asOf: timestamp(14), exposure: [exposure],
    request: { ...input.request, plannedAt: control.plannedAt, receipt } }
  const configuredOnly = { ...paused, effective: 'unknown' }
  const unverified = runRecovery({ ...applied, observations: [...job.observations, configuredOnly] })
  assert.equal(unverified.recovery.status, 'unconfirmed')
  const verified = runRecovery({ ...applied, observations: [...job.observations, paused] })
  assert.equal(verified.recovery.status, 'verified')
  assert.equal(verified.recovery.readback.at, '2026-08-20T13:00:00.000Z')
  assert.deepEqual(verified.exposure, [{
    ...exposure, at: '2026-08-20T14:00:00.000Z', from: '2026-08-20T08:00:00.000Z', through: '2026-08-20T14:00:00.000Z',
  }])
  assert.equal(runRecovery({ ...input, support: [supported(campaign, 'pause', false)] }).recovery.status, 'blocked')
})

test('a disapproval appeal stays open until the matching provider case and ad are approved', () => {
  const review = { value: 'asset-set-423-v5', status: 'disapproved', reason: 'Destination mismatch', appeal: null }
  const rejected = observation(ad, 'ad-disapproved', 10, '35', review)
  const job = inspect(rejected, [rejected])
  job.support = [supported(ad, 'appeal')]
  const input = request(job, ad, 'appeal', { correctionEvidence: ['site-release-472', 'destination-capture-24'] })
  assert.equal(runRecovery(request(job, ad, 'appeal')).recovery.status, 'blocked')
  const { control } = runRecovery(input).recovery
  const receipt = receiptFor(control, 'accepted', 'policy-case-77841')
  const applied = { ...input, asOf: timestamp(14), request: { ...input.request, plannedAt: control.plannedAt, receipt } }
  assert.equal(runRecovery(applied).recovery.status, 'unconfirmed')
  const pending = observation(ad, 'ad-in-review', 13, '36',
    { ...review, status: 'pending', appeal: { id: receipt.externalId, decision: 'pending' } })
  const result = runRecovery({ ...applied, observations: [pending, rejected] })
  assert.equal(result.recovery.status, 'pending')
  assert.equal(result.diagnosis.signal.reason, 'Destination mismatch')
  assert.equal(result.diagnosis.signal.value, 'asset-set-423-v5')
  assert.deepEqual(result.recovery.control.evidence.correction, ['destination-capture-24', 'site-release-472'])
  const approved = observation(ad, 'ad-approved', 14, '37',
    { ...review, status: 'approved', reason: null, appeal: { id: receipt.externalId, decision: 'approved' } })
  assert.equal(runRecovery({ ...applied, observations: [rejected, pending, approved] }).recovery.status, 'verified')
  const unrelated = { ...approved, appeal: { id: 'policy-case-77842', decision: 'approved' } }
  assert.equal(runRecovery({ ...applied, observations: [rejected, pending, unrelated] }).recovery.status, 'unconfirmed')
})
