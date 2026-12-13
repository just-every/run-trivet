import assert from 'node:assert/strict'
import test from 'node:test'
import { runTransfer } from '../src/trivet/transfer.ts'

const empty = {
  accounts: [], campaigns: [], assets: [], rules: [], totals: [], changes: [],
  cases: [], work: [], permissions: [], dependencies: [], evidence: [],
}
const accountId = 'search-us'
const campaignId = 'commercial-hvac'
const campaign = { accountId, campaignId }
const providerUrl = 'https://ads.google.com/aw/accountaccess/users?ocid=123456789'
const state = {
  ...empty,
  accounts: [{
    id: accountId, nativeId: '123456789', provider: 'google',
    holder: 'Lakeview Climate', billingOwner: 'Lakeview Finance',
    managerIds: ['900654321'], conversionActionIds: ['7134920'],
  }],
  campaigns: [{
    id: campaignId, accountId, nativeId: '498201', name: 'Commercial HVAC maintenance',
    assets: [{ creativeId: 'service-ad-v3', pageId: 'service-page-v2' }],
  }],
  assets: [
    { id: 'service-ad-v3', accountId, kind: 'creative', revision: '3',
      reference: 'https://media.example.test/ads/service-v3' },
    { id: 'service-page-v2', accountId, kind: 'page', revision: '2',
      reference: 'https://lakeview.example.test/maintenance' },
  ],
  rules: [{
    id: 'budget-watch', accountId, name: 'Weekly spend alert', source: 'Agency inventory',
    status: 'active', classification: 'described-only',
  }],
  totals: [{
    campaignId, month: '2026-10', currency: 'USD', spendMicros: 500_000_000,
    outcomes: { qualified: 5, won: 1, booked: 950_000_000, net: 800_000_000 },
  }],
  changes: [{
    id: 'chg-1820', campaignId, occurredAt: '2026-10-03T10:00:00Z',
    verifiedAt: '2026-10-03T10:05:00Z', actor: 'Maya Chen',
    summary: 'Paused weekend delivery', source: 'Google Ads change history',
  }],
  cases: [{
    id: 'case-407', campaignId, status: 'Pending provider review', updatedOn: '2026-10-18',
    providerUrl: 'https://support.google.com/google-ads/cases/407',
  }],
  work: [
    { id: 'check-page', campaignId, owner: 'Rae Ortiz', nextAction: 'Review the maintenance page revision',
      dueOn: '2026-11-10', status: 'open', currency: 'USD', amountMicros: 0 },
    { id: 'close-month', campaignId, owner: 'Rae Ortiz', nextAction: 'Reconcile October invoices',
      dueOn: '2026-11-12', status: 'open', currency: 'USD', amountMicros: 500_000_000 },
  ],
}
const scope = {
  accountId, kind: 'asset', resourceId: 'service-page-v2',
  principal: 'Rae Ortiz', right: 'revision.read',
}
const dependency = {
  id: 'page-read', workId: 'check-page', scope, administrator: 'Maya Chen',
  reason: 'Maya alone can grant read access to the archived page revision',
  providerUrl: 'https://cms.example.test/revisions/service-page-v2/access',
  requestedBy: 'Rae Ortiz', requestedAt: '2026-11-02T10:00:00Z',
}
const evidence = {
  id: 'october-pdf', accountId, source: 'agency', filename: 'October report.pdf',
  dated: '2026-10-31', kind: 'document', reference: 'https://files.example.test/october.pdf',
  sha256: '536d2a9d8f0f3c7d13de0ab8d116ae4778cfc981cb611f35dcaeb0bd2ba094c9',
}

test('handover restores campaign evidence and resumes only the observed permission scope', () => {
  const inventory = runTransfer({ op: 'inventory', state }).state
  const imported = runTransfer({ op: 'import', state: inventory, file: evidence }).state
  const history = runTransfer({
    op: 'import', state: imported, file: {
      id: 'opteo-october', accountId, source: 'opteo', filename: 'October changes.csv',
      dated: '2026-10-31', kind: 'changelog', rows: [{
        campaignId, changeId: 'old-12', occurredOn: '2026-10-22',
        actor: 'Incumbent agency', summary: 'Adjusted location targeting',
      }],
    },
  }).state
  const waiting = runTransfer({ op: 'request', state: history, dependency }).state
  const handover = runTransfer({ op: 'export', state: waiting })
  const restored = runTransfer({
    op: 'restore', state: empty, package: JSON.parse(JSON.stringify(handover)),
  }).state
  assert.deepEqual(runTransfer({ op: 'export', state: restored }), handover)
  assert.deepEqual(restored.evidence[0], evidence)

  const view = runTransfer({ op: 'inspect', state: restored, ...campaign })
  assert.equal(view.campaign.nativeId, '498201')
  assert.equal(view.account.billingOwner, 'Lakeview Finance')
  assert.deepEqual(view.assets, state.assets)
  assert.deepEqual(view.totals, state.totals)
  assert.deepEqual(view.cases, state.cases)
  assert.equal(view.rules[0].classification, 'described-only')
  assert.equal(view.lastVerifiedChange.id, 'chg-1820')
  assert.equal(view.historicalChanges[0].source, 'opteo')
  assert.equal(view.historicalChanges[0].verifiedAt, null)
  assert.equal(view.work[0].status, 'waiting')
  assert.equal(view.nextAction.id, 'close-month')

  const observation = {
    scope, observedBy: 'Rae Ortiz', observedAt: '2026-11-03T09:00:00Z',
    source: dependency.providerUrl, effective: 'missing', grantedBy: null, grantedAt: null,
  }
  const resume = (state, observation) =>
    runTransfer({ op: 'resume', state, dependencyId: dependency.id, observation })
  const missing = resume(restored, observation)
  assert.equal(missing.work.status, 'waiting')
  const granted = {
    ...observation, effective: 'granted', observedAt: '2026-11-03T10:05:00Z',
    grantedAt: '2026-11-03T10:00:00Z', grantedBy: 'Maya Chen',
  }
  assert.throws(() => resume(missing.state, { ...granted, scope: { ...scope, principal: 'Agency' } }))
  const resumed = resume(missing.state, granted)
  assert.equal(resumed.work.status, 'ready')
  assert.equal(resumed.work.dependencies[0].readback.grantedBy, 'Maya Chen')
  assert.deepEqual(resume(resumed.state, granted), resumed)
  assert.throws(() => resume(resumed.state, observation), /stale readback/)
})

test('handover rejects unsafe amounts, credential fields, and nonempty restores', () => {
  const handover = runTransfer({ op: 'export', state })
  assert.throws(() => runTransfer({ op: 'restore', state, package: handover }), /empty/)
  assert.throws(() => runTransfer({
    op: 'export', state: { ...state, totals: [{ ...state.totals[0], spendMicros: 2 ** 53 }] },
  }), /spendMicros/)
  assert.throws(() => runTransfer({
    op: 'export', state: { ...state, rules: [{ ...state.rules[0], activeInstructions: {} }] },
  }), /rules/)
  assert.throws(() => runTransfer({
    op: 'import', state, file: { ...evidence, reference: 'https://files.example.test/report?token=redacted' },
  }), /reference/)
  assert.throws(() => runTransfer({
    op: 'export', state: { ...state, accounts: [{ ...state.accounts[0], accessToken: 'redacted' }] },
  }), /accounts/)
  assert.throws(() => runTransfer({ op: 'request', state, dependency: {
    ...dependency, scope: { ...scope, resourceId: 'unlinked-page' },
  } }), /resourceId/)
})

test('imports normalized Optmyzr CSV evidence through the shared parser', async () => {
  const result = await runTransfer({
    op: 'import', state, file: {
      accountId, id: 'optmyzr-october', source: 'optmyzr', filename: 'October spend.csv',
      dated: '2026-10-31', kind: 'csv',
      csv: '\uFEFF month ,campaignId,currency,spendMicros\r\n\r\n2026-10,"commercial-hvac",USD,500000000\r\n',
    },
  })
  assert.deepEqual(result.state.evidence[0].rows, [
    { campaignId, month: '2026-10', currency: 'USD', spendMicros: 500_000_000 },
  ])
  assert.deepEqual(result.state.totals, state.totals)
})
