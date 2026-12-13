import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBudget } from '../src/trivet/budget.ts'

const usd = dollars => dollars * 1_000_000
const spend = (dollars, through = '2026-02-10') => ({
  micros: usd(dollars), through, refreshedOn: '2026-02-14',
})
const campaign = (id, allocation, dollars, budgetId, type = 'search', billing = 'standard') => ({
  id, type, billing, budgetId, allocationMicros: usd(allocation), spend: spend(dollars),
})
const daily = (id, dollars) => ({
  id, mode: 'average_daily', settingMicros: usd(dollars), refreshedOn: '2026-02-05',
})
const fixture = () => ({
  month: '2026-02', revision: 4,
  envelopes: [{ currency: 'USD', limitMicros: usd(1000) }, { currency: 'CAD', limitMicros: usd(200) }],
  accounts: [
    {
      provider: 'google', id: 'g-42', currency: 'USD', allocationMicros: usd(600), boosts: [],
      budgets: [daily('shared-search', 50), daily('pmax-leads', 12)],
      campaigns: [
        campaign('brand', 350, 300, 'shared-search'),
        campaign('nonbrand', 250, 50, 'shared-search'),
        campaign('warmup', 0, 0, 'pmax-leads', 'performance_max', 'pay_per_lead'),
      ],
    },
    {
      provider: 'microsoft', id: 'ms-12', currency: 'USD', allocationMicros: usd(400), budgets: [], boosts: [],
      campaigns: [{ ...campaign('brand', 400, 70, null), spend: spend(70, '2026-02-14') }],
    },
    {
      provider: 'meta', id: 'meta-8', currency: 'CAD', allocationMicros: usd(150), budgets: [], campaigns: [],
      boosts: [{
        id: 'post-boost', campaignId: 'delivery-77', owner: 'stump',
        commitmentMicros: usd(100), spend: spend(25), receipts: [],
      }],
    },
  ],
})
const plan = state => runBudget({ op: 'plan', state, asOf: '2026-02-14', staleAfterDays: 2 })
const edit = (provider, account, campaign, dollars) => ({ provider, account, campaign, allocationMicros: usd(dollars) })

test('budget job forecasts dated spend, identifies drivers, and describes shared billing settings', () => {
  const state = fixture()
  const output = plan(state)
  assert.equal(output.ok, true)
  const [usdEnvelope, cadEnvelope] = output.envelopes
  assert.equal(usdEnvelope.spendToDateMicros, usd(420))
  assert.equal(usdEnvelope.plannedToDateMicros, usd(500))
  assert.equal(usdEnvelope.projectedMicros, usd(1120))
  assert.equal(usdEnvelope.projectedOverrunMicros, usd(120))
  assert.deepEqual(usdEnvelope.drivers.map(d => [d.provider, d.id]), [['google', 'brand']])
  assert.equal(cadEnvelope.spendToDateMicros, usd(25))
  assert.equal(cadEnvelope.projectedMicros, usd(100))
  const google = output.accounts[0]
  assert.equal(google.campaigns[0].lagDays, 4)
  assert.deepEqual(google.campaigns[0].source, { refreshedOn: '2026-02-14', ageDays: 0, stale: true })
  assert.equal(google.budgets[0].shared, true)
  assert.equal(google.budgets[0].source.stale, true)
  assert.equal(google.budgets[0].indicativeDailyBillingLimitMicros, usd(100))
  assert.equal(google.budgets[1].dailyRule, 'google_no_daily_limit')
  assert.equal(google.budgets[1].indicativeDailyBillingLimitMicros, null)

  state.accounts[1].campaigns[0].spend = null
  assert.equal(plan(state).envelopes[0].projectedMicros, null)
  state.accounts[1].campaigns[0].spend = spend(70, '2026-02-30')
  assert.equal(plan(state).error, 'invalid_input')
})

test('budget job moves $100 atomically and returns the new balance to a stale editor', () => {
  const state = fixture()
  const changes = [
    edit('google', 'g-42', null, 500), edit('google', 'g-42', 'nonbrand', 150),
    edit('microsoft', 'ms-12', null, 500), edit('microsoft', 'ms-12', 'brand', 500),
  ]
  const command = { op: 'allocate', state, expectedRevision: 4, changes }
  const result = runBudget(command)
  assert.equal(result.ok, true)
  assert.equal(result.state.revision, 5)
  assert.deepEqual(result.state.accounts.map(a => a.allocationMicros), [usd(500), usd(500), usd(150)])
  assert.deepEqual(result.affectedBudgets[0].campaigns, ['brand', 'nonbrand'])
  assert.equal(state.accounts[0].allocationMicros, usd(600))
  const stale = runBudget({ ...command, state: result.state })
  assert.equal(stale.error, 'revision_conflict')
  assert.deepEqual(stale.balance, result.balance)
  const raise = runBudget({ ...command, changes: [], limits: [{ currency: 'USD', limitMicros: usd(1100) }] })
  const race = { ...command, state: raise.state, expectedRevision: 5 }
  const first = runBudget({ ...race, changes: [edit('google', 'g-42', null, 700)] })
  const second = runBudget({ ...race, state: first.state, changes: [edit('microsoft', 'ms-12', null, 500)] })
  assert.equal(second.error, 'revision_conflict')
  assert.equal(second.balance.envelopes[0].availableMicros, 0)

  const rejected = runBudget({ ...command, changes: [edit('microsoft', 'ms-12', null, 501)] })
  assert.equal(rejected.error, 'insufficient_balance')
  assert.equal(runBudget({ ...command, changes: [edit('google', 'g-42', null, 1.0000001)] }).error, 'invalid_input')
})

test('budget job routes a boost to Stump and counts the observed receipt and spend once', () => {
  const state = fixture()
  const target = { state, expectedRevision: 4, account: 'meta-8', promotion: 'post-boost' }
  const suggested = runBudget({ op: 'suggestBoost', ...target, requestedMicros: usd(120) })
  assert.equal(suggested.ok, true)
  assert.equal(suggested.handoff.owner, 'stump')
  assert.equal(suggested.handoff.previousId, null)
  assert.equal(state.accounts[2].boosts[0].commitmentMicros, usd(100))

  const receipt = {
    id: 'stump-86', previousId: suggested.handoff.previousId, receivedOn: '2026-02-14',
    requestedMicros: suggested.handoff.requestedMicros, commitmentMicros: usd(170),
  }
  const request = { op: 'reconcileBoost', ...target, receipt }
  const confirmed = runBudget(request)
  assert.equal(confirmed.ok, true)
  assert.equal(confirmed.matchedRequest, false)
  const meta = plan(confirmed.state).accounts[2]
  assert.equal(meta.boosts.length, 1)
  assert.equal(meta.committedMicros, usd(170))
  assert.equal(meta.availableMicros, -usd(20))
  assert.equal(meta.spendToDateMicros, usd(25))
  assert.equal(meta.reservedMicros, usd(170))
  assert.equal(meta.boosts[0].lastReceipt.id, receipt.id)
  const replay = runBudget({ ...request, state: confirmed.state })
  assert.equal(replay.replayed, true)
  assert.equal(replay.state.revision, 5)
  assert.equal(runBudget({ ...request, state: replay.state, receipt: { ...receipt, commitmentMicros: 0 } }).error,
    'receipt_conflict')

  confirmed.state.accounts[2].boosts[0].spend = { ...spend(75, '2026-02-28'), refreshedOn: '2026-02-28' }
  const closed = runBudget({ op: 'plan', state: confirmed.state, asOf: '2026-02-28', staleAfterDays: 2 })
  assert.equal(closed.accounts[2].projectedMicros, usd(75))

  state.accounts[2].campaigns.push(campaign('delivery-77', 0, 25, null))
  assert.equal(plan(state).error, 'invalid_input')
})
