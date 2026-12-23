import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compare, exportComparison } from '../src/trivet/decision.ts'

const micros = dollars => dollars * 1_000_000

function fixture() {
  const period = {
    account: '000-500-0123', month: '2026-04', currency: 'USD',
    timeZone: 'America/New_York', extracted: '2026-05-01', asOf: '2026-05-15',
    windowDays: 30, qualification: 'Sales accepted v2', controlMicros: micros(750),
  }
  const history = {
    spend: micros(700), variance: micros(50), findings: ['Apr 9 spend needs reconciliation.'],
    campaigns: [
      { campaign: '101', name: 'Brand search', cost: micros(500), clicks: 210, impressions: 1400,
        conversions: 12, rows: [2, 3], grain: 'monthly', missingDays: [] },
      { campaign: '102', name: ' \uFEFF=1+1, "Search"\r\nform fills', cost: micros(200), clicks: 350,
        impressions: 2500, conversions: 40, rows: [4], grain: 'daily', missingDays: ['2026-04-09'] },
      { campaign: '103', name: 'Dormant search', cost: 0, clicks: 0, impressions: 0,
        conversions: null, rows: [5], grain: 'monthly', missingDays: [] },
    ],
  }
  const matches = Array.from({ length: 5 }, (_, i) => ({
    contact: `lead-${i + 1}`, deal: i < 2 ? 'deal-1' : '', receipt: i === 0 ? 'receipt-1' : '',
    click: `click-${i + 1}`, campaign: '101', reason: null, qualified: true, won: i < 2,
    booked: i === 0 ? micros(1200) : 0, net: i === 0 ? micros(1000) : 0,
    currency: 'USD', row: i + 2,
  }))
  matches.push({ ...matches[0], receipt: 'refund-1', booked: 0, net: micros(-200), row: 7 })
  const unresolvedLead = {
    contact: 'lead-6', deal: 'deal-2', receipt: 'receipt-2', click: '', campaign: null,
    reason: 'Missing click mapping', qualified: true, won: true,
    booked: micros(300), net: micros(200), currency: 'USD', row: 8,
  }
  matches.push(
    unresolvedLead,
    { ...unresolvedLead, contact: 'lead-7', deal: '', receipt: '', won: false, booked: 0, net: 0, row: 9 },
    { ...unresolvedLead, contact: '', deal: '', receipt: 'refund-2', qualified: false, won: false,
      booked: 0, net: micros(-20), currency: 'EUR', row: 10 },
  )
  const evidence = {
    matches,
    attributed: [{ campaign: '101', totals: { qualified: 5, won: 1, booked: micros(1200), net: micros(800) } }],
    unresolved: [
      { currency: 'USD', totals: { qualified: 2, won: 1, booked: micros(300), net: micros(200) } },
      { currency: 'EUR', totals: { qualified: 0, won: 0, booked: 0, net: micros(-20) } },
    ],
    findings: ['Evidence row 8 has no click mapping.'],
  }
  return { period, history, evidence }
}

test('compares a controlled month with immature and unresolved outcomes', () => {
  const { period, history, evidence } = fixture()
  const report = compare(period, history, evidence)
  const [brand, formFills, dormant] = report.campaigns
  assert.equal(brand.qualified, 5)
  assert.equal(brand.won, 1)
  assert.equal(brand.costPerQualified, micros(100))
  assert.equal(brand.returnOnSpend, 1.6)
  assert.equal(brand.net, micros(800))
  assert.equal(formFills.costPerQualified, null)
  assert.equal(dormant.returnOnSpend, null)
  assert.equal(report.unmatchedSpend, micros(200))
  assert.equal(report.revisit, '2026-05-30')
  assert.match(report.recommendation, /no spend/i)
  const reasons = report.reasons.join('\n')
  assert.match(reasons, /5 matched, 2 unresolved \(71\.4% matched\)/)
  assert.match(reasons, /Net receipt coverage in USD micros: 800000000 matched, 200000000 unresolved/)
  assert.match(reasons, /Net receipt coverage in EUR micros: 0 matched, -20000000 unresolved/)
  assert.match(reasons, /variance of 50000000/)
  assert.match(reasons, /102 reports conversions at the ad network and has no matched qualified leads/)
  assert.match(reasons, /credits those conversions to its ads, which does not show that the ads caused them/)
  assert.match(reasons, /Immature cohort until 2026-05-30/)
})

test('exports the saved snapshot with formula-safe text and native amounts', () => {
  const { period, history, evidence } = fixture()
  const decision = {
    id: '+decision-1', actor: '@reviewer', recorded: '2026-05-15',
    report: compare(period, history, evidence),
  }
  const saved = exportComparison(decision)
  assert.ok(saved.includes('"decision","decision_id","\'+decision-1"'))
  assert.ok(saved.includes('"decision","actor","\'@reviewer"'))
  assert.match(saved, /"google_conversions_note","Conversions are what the ad platform credits to its ads by its own count, not what the ads caused/)
  assert.ok(saved.includes('"campaign",,,"102","\' \uFEFF=1+1, ""Search""\r\nform fills","USD"'))
  // A spreadsheet that splits on semicolons or tabs starts a cell inside the quotation marks.
  assert.ok(exportComparison({...decision, actor: 'Lee; =1+1\t@x - y'}).includes('"actor","Lee; \'=1+1\t\'@x - y"'))
  assert.ok(saved.includes('"decision","extracted","2026-05-01"'))
  // No sales record names campaign 102, so its sales cells are blank. Nobody counted zero.
  assert.match(saved, /form fills","USD",\d+,\d*,\d*,\d*,,,,,,,,,,,,,/)
  assert.ok(saved.includes('"decision","qualification","Sales accepted v2"'))
  assert.ok(saved.includes('"decision","cohort_status","immature"'))
  assert.match(saved, /"value_coverage",,,,,"EUR",,,,,,,,,0,0,,0,-20000000,/)
  assert.ok(saved.includes('"decision","control_less_imported_micros",50000000'))
  assert.ok(saved.includes('"2 3","2 3 4 5 6 7","monthly"'))

  period.asOf = '2026-06-02'
  evidence.matches.push({ ...evidence.matches[5], receipt: 'refund-3', net: micros(-100), row: 11 })
  evidence.attributed[0].totals.net -= micros(100)
  const revised = compare(period, history, evidence)
  assert.equal(revised.campaigns[0].returnOnSpend, 1.4)
  assert.equal(revised.revisit, '2026-06-09')
  assert.equal(exportComparison(decision), saved)
})

test('withholds return for foreign and ambiguous campaign values', () => {
  const { period, history, evidence } = fixture()
  evidence.matches[0].currency = 'EUR'
  const mixed = compare(period, history, evidence)
  assert.equal(mixed.campaigns[0].returnOnSpend, null)
  assert.match(mixed.reasons.join('\n'), /mixed-currency monetary evidence/)
  assert.match(mixed.reasons.join('\n'), /Net receipt coverage in USD micros: 0 matched, 200000000 unresolved \(coverage unavailable\)/)

  evidence.matches[5].currency = 'EUR'
  const foreign = compare(period, history, evidence)
  assert.equal(foreign.campaigns[0].costPerQualified, micros(100))
  assert.equal(foreign.campaigns[0].returnOnSpend, null)
  assert.match(foreign.reasons.join('\n'), /Net receipt coverage in EUR micros: 800000000 matched, -20000000 unresolved/)
})
