import assert from 'node:assert/strict'
import test from 'node:test'
import { openRows } from '../src/trivet/close/evidence.ts'
import { reconcileRows } from '../src/trivet/evidence/reconcile.ts'
import { micros, removeRows, writeRows } from '../src/trivet/evidence/source.ts'

const input = {
  account: '100-200-3000', month: '2025-06', currency: 'USD', timeZone: 'America/New_York',
  extracted: '2025-07-01', asOf: '2025-07-31', windowDays: 30,
  qualification: 'Sales accepted an enterprise evaluation (v2)', controlMicros: 500_000_000,
  historyCsv: '', evidenceCsv: '',
}
const history = {
  campaigns: ['72810', '72811'].map(campaign => ({
    campaign, name: 'Search | Demo', cost: 250_000_000, clicks: 71, impressions: 920,
    conversions: 6, rows: [2], grain: 'monthly', missingDays: [],
  })),
  spend: 500_000_000, variance: 0, findings: [],
}
const headers = [
  'Contact ID', 'Deal ID', 'Receipt ID', 'Click ID', 'Campaign ID', 'Account ID',
  'Interaction date', 'Qualified date', 'Won date', 'Payment date', 'Booked', 'Amount', 'Currency',
  'Mapped Campaign ID', 'Mapped Account ID', 'UTM Campaign', 'Date entered "Qualified"',
]
const grid = (...records) => [headers, ...records.map(record => headers.map(header => record[header] ?? ''))]
const search = { 'Campaign ID': '72810', 'Account ID': input.account }
const interaction = { 'Interaction date': '2025-06-03' }
const payment = { 'Payment date': '2025-07-16', Currency: 'USD' }
const receipt = { 'Receipt ID': 'PAY-652', Amount: '100.00', ...payment }
const june = grid(
  { 'Click ID': 'example-click-41', 'Mapped Campaign ID': '72810', 'Mapped Account ID': input.account },
  { 'Contact ID': 'HS-4129', 'Click ID': 'example-click-41', ...interaction, 'Qualified date': '2025-07-03' },
  { 'Contact ID': 'HS-4148', ...search, ...interaction, 'Date entered "Qualified"': '2025-06-18' },
  { 'Contact ID': 'HS-4129', 'Deal ID': 'OP-129' },
  { 'Contact ID': 'HS-4148', 'Deal ID': 'OP-129' },
  { 'Deal ID': 'OP-129', 'Won date': '2025-07-06', Booked: '125.00', Currency: 'USD' },
  { 'Deal ID': 'OP-129', ...receipt },
  { 'Contact ID': 'HS-4148', ...receipt },
  { 'Deal ID': 'OP-129', 'Receipt ID': 'REF-508', ...payment, 'Payment date': '2025-07-25', Amount: '-20' },
  { 'Deal ID': 'OP-129', 'Receipt ID': 'REF-511', ...payment, 'Payment date': '2025-08-04', Amount: '-5' },
  { ...search, 'Account ID': '901-200-3000', ...interaction,
    'Contact ID': 'HS-3910', 'Qualified date': '2025-06-04', 'UTM Campaign': 'Search | Demo' },
  { ...search, 'Interaction date': '2025-05-30', 'Contact ID': 'HS-4130', 'Qualified date': '2025-06-04' },
  { ...search, ...interaction, 'Contact ID': 'HS-4149', 'Qualified date': '2025-07-04' },
)

test('reconciles an interaction cohort and revises net receipts at a later cutoff', () => {
  const july = reconcileRows(input, history, june)
  assert.deepEqual(july.attributed, [{
    campaign: '72810', totals: { qualified: 2, won: 1, booked: 125_000_000, net: 80_000_000 },
  }])
  assert.deepEqual(july.unresolved, [])
  assert.equal(july.matches.filter(match => match.receipt === 'PAY-652' && match.net).length, 1)
  assert.match(july.findings.join('\n'), /Evidence CSV record 11.*after the as-of date/)
  // An inquiry that came to nothing is a count of zero for its campaign, and leaves nothing to match.
  const other = { ...search, 'Campaign ID': '72811', ...interaction, 'Contact ID': 'HS-4160' }
  const nothing = reconcileRows(input, history, [...june, ...grid(other).slice(1)])
  assert.deepEqual(nothing.attributed[1], { campaign: '72811', totals: { qualified: 0, won: 0, booked: 0, net: 0 } })
  assert.equal(openRows({ ...history, evidence: nothing }).length, openRows({ ...history, evidence: july }).length)
  // One in doubt that names the campaign too leaves it unknown.
  assert.equal(reconcileRows(input, history, [...june, ...grid(other, { ...other, 'Contact ID': 'HS-4148', 'Deal ID': 'OP-129' }).slice(1)])
    .attributed.some(row => row.campaign === '72811'), false)
  const august = reconcileRows({ ...input, asOf: '2025-08-15' }, history, june)
  assert.equal(august.attributed[0].totals.net, 75_000_000)
})

const disputed = grid(
  { ...search, ...interaction, ...receipt, Currency: 'EUR', 'Contact ID': 'HS-4129',
    'Deal ID': 'OP-129', 'Qualified date': '2025-06-19', 'Won date': '2025-07-06' },
  { ...search, 'Campaign ID': '72811', ...interaction, ...receipt, Currency: 'EUR',
    'Contact ID': 'HS-4129', 'Deal ID': 'OP-129', 'Qualified date': '2025-06-19', 'Won date': '2025-07-06' },
  { ...interaction, 'Contact ID': 'HS-4150', 'Qualified date': '2025-06-19',
    'Click ID': 'example-click-unknown', 'UTM Campaign': 'Search | Demo' },
  { ...search, ...interaction, 'Contact ID': 'HS-4151' },
  { ...search, ...interaction, 'Qualified date': '2025-06-19' },
  { ...search, ...interaction, ...payment, 'Receipt ID': 'PAY-679', Amount: '45', Currency: 'GBP' },
)
test('deduplicates disputes and accounts for unresolved eligibility and native money', () => {
  const report = reconcileRows(input, history, disputed)
  const unresolved = new Map(report.unresolved.map(entry => [entry.currency, entry.totals]))
  assert.deepEqual(report.attributed, [])
  assert.deepEqual(unresolved.get('USD'), { qualified: 2, won: 1, booked: 0, net: 0 })
  assert.deepEqual(unresolved.get('EUR'), { qualified: 0, won: 0, booked: 0, net: 100_000_000 })
  assert.equal(unresolved.get('GBP').net, 45_000_000)
  const findings = report.findings.join('\n')
  assert.match(findings, /record 2.*Conflicting candidate campaigns/)
  assert.match(findings, /record 4.*Missing click mapping/)
  assert.match(findings, /record 5.*Missing historical qualification date/)
  assert.match(findings, /record 6.*Withheld or missing contact ID/)
})

test('a customer who asked in two months is one qualified lead, in the month of the first inquiry that met the rule', () => {
  const twice = { ...search, 'Contact ID': 'HS-4170', 'Qualified date': '2025-06-19' }
  const rows = grid({ ...twice, ...interaction }, { ...twice, 'Campaign ID': '72811', 'Interaction date': '2025-07-08', 'Qualified date': '' })
  const qualified = month => {
    const { attributed, withheldQualified, matches } = reconcileRows({ ...input, month, asOf: '2025-09-30' }, history, rows)
    assert.deepEqual(withheldQualified, [])
    return [attributed, matches.at(-1).reason]
  }
  const totals = { qualified: 1, won: 0, booked: 0, net: 0 }
  assert.deepEqual(qualified('2025-06')[0], [{ campaign: '72810', totals }])
  assert.deepEqual(qualified('2025-07')[0], [{ campaign: '72811', totals: { ...totals, qualified: 0 } }])
  assert.match(qualified('2025-07')[1], /counts there as a qualified lead/)
  // Too late for the June inquiry, in time for the July one.
  rows[1][headers.indexOf('Qualified date')] = '2025-07-20'
  assert.deepEqual(qualified('2025-07')[0], [{ campaign: '72811', totals }])
})

test('erasure removes source associations and recomputes without stale conflicts', () => {
  const source = removeRows(disputed, { kind: 'row', row: 3 })
  const report = reconcileRows(input, history, source)
  assert.deepEqual(report.attributed[0].totals, { qualified: 1, won: 1, booked: 0, net: 0 })
  assert.equal(report.unresolved.find(entry => entry.currency === 'EUR').totals.net, 100_000_000)
  const erased = removeRows(disputed, { kind: 'contact', id: 'HS-4129' })
  assert.ok(!writeRows(erased).includes('PAY-652'))
  assert.ok(!reconcileRows(input, history, erased).matches.some(match => match.contact === 'HS-4129'))
  assert.equal(disputed.length, 7)
  assert.equal(micros('-0.000001'), -1)
  assert.equal(micros('9007199254.740991'), Number.MAX_SAFE_INTEGER)
  assert.equal(micros('9007199254.740992'), null)
})

test('keeps disputed payment amounts and dates out of as-of cash', () => {
  const source = grid(
    { ...search, ...interaction, ...receipt },
    { ...search, ...interaction, ...receipt, Amount: '120.00' },
    { ...search, ...interaction, ...receipt, 'Receipt ID': 'PAY-653', 'Payment date': '' },
  )
  const report = reconcileRows(input, history, source)
  assert.deepEqual(report.attributed, [])
  assert.deepEqual(report.unresolved, [])
  assert.match(report.findings.join('\n'), /Conflicting amount or currency for the same ID/)
  assert.match(report.findings.join('\n'), /Missing payment date/)
})

test('public CSV job reconciles and erases through the shared parser', async () => {
  const { evidence, eraseEvidence } = await import('../src/trivet/evidence.ts')
  const submission = { ...input, evidenceCsv: '\uFEFF' + writeRows(june) }
  assert.deepEqual(evidence(submission, history), reconcileRows(input, history, june))
  const erased = eraseEvidence(submission, history, { kind: 'receipt', id: 'REF-508' })
  assert.equal(erased.evidence.attributed[0].totals.net, 100_000_000)
  assert.deepEqual(evidence(erased.submission, history), erased.evidence)
})
