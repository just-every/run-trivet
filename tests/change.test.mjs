import assert from 'node:assert/strict'
import test from 'node:test'
import { executeChange, runChange } from '../src/trivet/change.ts'

const google = 'customers/2984173056/'
const campaign = google + 'campaigns/41008'
const budget = google + 'campaignBudgets/71025'
const group = google + 'adGroups/54002'
const observedAt = '2026-12-11T17:30:00Z'
const draft = (provider, account, items, revision = 1) => ({
  id: 'winter-service-search', provider, account, currency: 'USD', revision, items,
  expectedOutcome: 'Collect qualified demo requests within the December allocation',
  observeOn: '2026-12-18',
  context: { targeting: 'US service teams', creative: 'Scheduling demo', schedule: 'December', budget: 'Up to $50 per day' },
})
const observation = (key, extra = {}) => ({
  key, version: 'snapshot-1', owner: 'trivet', target: null, parent: null, values: {},
  configuredStatus: null, effectiveStatus: null, reviewStatus: null, affectedCampaigns: [],
  impactComplete: true, observedAt, ...extra,
})
const plan = (request, observations) => runChange({ op: 'preview', request, observations })

function transport(current, { submit, readback, authorize = async () => ({ allowed: true }) }) {
  let saved = null
  let previous = Promise.resolve()
  return {
    exclusive(_scope, _id, run) {
      const result = previous.then(() => run({
        load: async () => structuredClone(saved),
        save: async value => { saved = structuredClone(value) },
      }))
      previous = result.catch(() => {})
      return result
    },
    authorize,
    observe: async (_request, item, { parent }) => ({ ...current[item.key], parent }),
    submit,
    readback,
  }
}

test('creates a paused Google Search campaign and assets using confirmed native IDs', async () => {
  const request = draft('google', '2984173056', [
    { key: 'fund', kind: 'budget', action: 'create', fields: { name: 'December Search', shared: false, amountMicros: 50_000_000 } },
    { key: 'search', kind: 'campaign', action: 'create',
      fields: { name: 'Scheduling software', budget: { change: 'fund' }, euPoliticalAdvertising: false } },
    { key: 'group', kind: 'adGroup', action: 'create', parent: { change: 'search' }, fields: { name: 'Demo', cpcBidMicros: 2_500_000 } },
    { key: 'keyword', kind: 'keyword', action: 'create', parent: { change: 'group' }, fields: { text: 'service scheduling software', matchType: 'PHRASE' } },
    { key: 'exclude', kind: 'negative', action: 'create', parent: { change: 'search' }, fields: { text: 'free template', matchType: 'EXACT' } },
    { key: 'rsa', kind: 'ad', action: 'create', parent: { change: 'group' },
      fields: {
        headlines: ['Service Scheduling', 'Book a Product Demo', 'Manage Teams in One Place'],
        descriptions: ['See how scheduling works for a growing service team.', 'Explore a demo with your operations leads.'],
        finalUrl: 'https://example.com/scheduling?utm_source=google',
      } },
  ])
  const observations = request.items.map(item => observation(item.key))
  const preview = plan(request, observations)
  assert.equal(preview.lines[1].mutation, null)
  assert.deepEqual(preview.lines[0].mutation.body.mutateOperations[0].campaignBudgetOperation.create,
    { amountMicros: '50000000', name: 'December Search', explicitlyShared: false, deliveryMethod: 'STANDARD' })

  const ids = { fund: budget, search: campaign, group, keyword: google + 'adGroupCriteria/54002~12003',
    exclude: google + 'campaignCriteria/41008~12004', rsa: google + 'adGroupAds/54002~62004' }
  const current = Object.fromEntries(observations.map(row => [row.key, row]))
  current.exclude = { ...current.exclude, affectedCampaigns: [{ id: campaign, owner: 'trivet' }] }
  const sent = []
  const adapter = transport(current, {
    submit: async attempt => {
      sent.push(attempt)
      return { state: 'accepted', resourceId: ids[attempt.key], providerRequestId: 'receipt-' + attempt.key }
    },
    readback: async (attempt, receipt) => ({
      requestId: attempt.requestId, state: 'applied', providerRequestId: receipt.providerRequestId,
      evidenceId: 'observed-' + attempt.key,
      observation: observation(attempt.key, {
        target: receipt.resourceId, parent: attempt.parent, values: attempt.desired,
        configuredStatus: attempt.desired.status ?? null, effectiveStatus: 'NOT_SERVING', reviewStatus: 'PENDING',
      }),
    }),
  })
  const [result, replay] = await Promise.all([executeChange(preview, adapter), executeChange(preview, adapter)])
  assert.equal(sent.length, 6)
  assert.deepEqual(result, replay)
  assert.ok(result.results.every(row => row.state === 'applied'))
  assert.equal(sent[1].mutation.body.mutateOperations[0].campaignOperation.create.campaignBudget, budget)
  assert.equal(sent[4].mutation.body.mutateOperations[0].campaignCriterionOperation.create.negative, true)
  assert.equal(sent[5].mutation.body.mutateOperations[0].adGroupAdOperation.create.ad.finalUrls[0],
    'https://example.com/scheduling?utm_source=google')
  assert.equal(result.results[5].entry.readback.observation.reviewStatus, 'PENDING')
})

test('uses Microsoft and Meta native IDs and rejects unsupported fields before submission', async () => {
  const pause = { key: 'pause', kind: 'adGroup', action: 'pause', target: '1173902186', parent: { id: '76328529' }, fields: {} }
  const microsoft = plan(draft('microsoft', '19239107', [pause]), [
    observation('pause', { target: pause.target, parent: pause.parent.id, configuredStatus: 'enabled' }),
  ])
  assert.deepEqual(microsoft.lines[0].mutation, {
    provider: 'microsoft', action: 'UpdateAdGroups',
    body: { CampaignId: '76328529', AdGroups: { AdGroup: [{ Id: '1173902186', Status: 'Paused' }] } },
  })
  const edit = { key: 'daily', kind: 'adSet', action: 'edit', target: '120219008625370056',
    parent: { id: '120219008620360056' }, fields: { dailyBudgetMicros: 50_000_000 } }
  const live = observation('daily', { target: edit.target, parent: edit.parent.id, values: { dailyBudgetMicros: 40_000_000 } })
  const request = draft('meta', '790293871286245', [edit])
  const preview = plan(request, [live])
  assert.deepEqual(preview.lines[0].mutation, { provider: 'meta', path: edit.target, body: { daily_budget: '5000' } })
  assert.match(plan({ ...request, items: [{ ...edit, fields: { keyword: 'scheduling' } }] }, [live]).error, /unsupported field keyword/)
  const changed = { ...live, owner: 'stump', version: 'delegated' }
  const result = await executeChange(preview, transport({ daily: changed }, { submit: async () => assert.fail('delegated write') }))
  assert.equal(result.results[0].state, 'blocked')
  const paused = await executeChange(preview, transport({ daily: live }, {
    authorize: async ({ phase }) => phase === 'submit' ? { allowed: false, reason: 'Company Pause' } : { allowed: true },
    submit: async () => assert.fail('write after Pause'),
  }))
  assert.equal(paused.results[0].entry.readback.detail, 'Company Pause')
})

test('compares changed budgets, rechecks authority and resumes only proven unapplied work', async () => {
  const items = ['shared', 'north', 'east', 'west'].map((key, index) => ({
    key, kind: 'budget', action: 'edit', target: google + 'campaignBudgets/' + (71025 + index),
    fields: { amountMicros: 50_000_000 },
  }))
  const before = items.map((item, index) => observation(item.key, {
    target: item.target, values: { amountMicros: 42_000_000 },
    affectedCampaigns: [{ id: google + 'campaigns/' + (41008 + index), owner: 'trivet' }],
  }))
  const current = Object.fromEntries(before.map(row => [row.key, row]))
  current.shared = { ...current.shared, version: 'agency-edit', values: { amountMicros: 45_000_000 } }
  const request = draft('google', '2984173056', items)
  const compared = runChange({ op: 'compare', request, observations: before, current: Object.values(current) })
  assert.deepEqual(compared.changed, ['shared'])
  const sent = []
  const guard = []
  const northProbes = []
  const adapter = transport(current, {
    authorize: async ({ phase, item }) => {
      guard.push([phase, item.key])
      return { allowed: true }
    },
    submit: async attempt => {
      sent.push([attempt.key, attempt.revision])
      if (attempt.key === 'north' || (attempt.key === 'east' && attempt.revision === 1)) throw new Error('response lost')
      return { state: 'accepted', resourceId: attempt.target, providerRequestId: 'receipt-' + attempt.key }
    },
    readback: async (attempt, receipt) => {
      const { requestId, key, target, desired } = attempt
      if (key === 'north') {
        northProbes.push(requestId)
        return { requestId, state: 'unknown', detail: 'No request-linked evidence yet' }
      }
      if (key === 'east' && attempt.revision === 1) return { requestId, state: 'unapplied', evidenceId: 'confirmed-rollback' }
      return { requestId, state: 'applied', evidenceId: 'observed-' + key, providerRequestId: receipt.providerRequestId,
        observation: observation(key, { target, values: desired }) }
    },
  })
  const first = await executeChange(compared.before, adapter)
  assert.deepEqual(first.results.map(row => row.state), ['stale', 'unknown', 'unapplied', 'applied'])
  const second = await executeChange(plan({ ...request, revision: 2 }, Object.values(current)), adapter)
  assert.deepEqual(second.results.map(row => row.state), ['applied', 'unknown', 'applied', 'applied'])
  assert.deepEqual(northProbes, Array(2).fill(first.results[1].entry.attempt.requestId))
  assert.deepEqual(sent, [['north', 1], ['east', 1], ['west', 1], ['shared', 2], ['east', 2]])
  assert.deepEqual(guard.filter(([phase]) => phase === 'submit').map(([, key]) => key), sent.map(([key]) => key))
  const { attempt, receipt } = second.results[0].entry
  const evidence = { requestId: attempt.requestId, state: 'applied', evidenceId: 'wrong-resource',
    providerRequestId: receipt.providerRequestId, observation: observation(attempt.key, { target: budget + '6', values: attempt.desired }) }
  assert.equal(runChange({ op: 'readback', attempt, receipt, evidence }).state, 'unknown')
})
