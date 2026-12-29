import { test } from 'node:test'
import assert from 'node:assert/strict'
import { month } from './month.mjs'
import { submission } from '../src/trivet/period.ts'
import { reconcile } from '../src/trivet/store.ts'
import { exportComparison } from '../src/trivet/decision.ts'
import { applyReview } from '../src/trivet/decision/review.ts'
import { decisionView } from '../src/trivet/close/decision.ts'
import { matchSales, openRows } from '../src/trivet/close/evidence.ts'
import { balances } from '../src/trivet/evidence/owed.ts'

test('a closed period reconciles two campaigns, shared invoice, late refund and unresolved cash', () => {
  const report = reconcile(submission(month))
  assert.equal(report.history.variance,0)
  assert.equal(report.history.spend,725000000)
  assert.equal(report.unmatchedSpend,225000000)
  const paid = report.campaigns.find(c => c.campaign === '321')
  assert.deepEqual([paid.qualified,paid.won,paid.net,paid.costPerQualified,paid.returnOnSpend],[5,2,800000000,100000000,1.6])
  assert.equal(report.evidence.unresolved[0].totals.net,180000000)
  assert.ok(report.recommendation && report.reasons.length)
  assert.ok(exportComparison({id:'d',recorded:'2025-08-02',actor:'Analyst',report}).includes('Payroll integrations'))
  const revision = reconcile(submission({...month,evidenceCsv:month.evidenceCsv.replace('620,-20','620,-35')}))
  assert.equal(revision.campaigns.find(c=>c.campaign==='321').net,785000000)
  assert.equal(paid.net,800000000)
})

const sale = 'A,D1,P1,,,7123456789,2025-04-02,,2025-04-06,2025-04-09,750,750,USD'
const inquiry = 'A,D2,,G2,321,7123456789,2025-04-18,2025-04-22,,,,,USD'
const april = (...rows) => submission({
  ...month, windowDays:30, asOf:'2025-06-01', controlMicros:500_000_000,
  historyCsv:month.historyCsv.split('\n').slice(0,2).join('\n'),
  evidenceCsv:[month.evidenceCsv.split('\n')[0], ...rows].join('\n'),
})

test('a later click on another deal cannot claim a returning contact’s earlier sale', () => {
  const input = april(sale, inquiry), report = reconcile(input)
  const control = reconcile(april(sale, inquiry.replace('A,D2', 'B,D2')))
  assert.deepEqual(report.campaigns, control.campaigns)
  assert.deepEqual(report.evidence.attributed, [
    { campaign:'321', totals:{ qualified:1, won:0, booked:0, net:0 } },
  ])
  assert.deepEqual(report.evidence.unresolved, [
    { currency:'USD', totals:{ qualified:0, won:1, booked:750_000_000, net:750_000_000 } },
  ])
  assert.deepEqual(report.evidence.matches.map(m => [m.row,m.receipt,m.campaign]), [[2,'P1',null],[3,'','321']])
  const [ad] = report.campaigns
  assert.deepEqual([ad.cost,ad.conversions,ad.returnOnSpend], [500_000_000,7,0])
  assert.equal(report.recommendation, control.recommendation)
  // The settlement came after the second inquiry. A contact recorded against
  // the receipt alone tells us nothing new about the order's source.
  const linked = reconcile(april(inquiry, sale.slice(1).replace('04-09','05-12'), 'A,,P1,,,7123456789,,,,,,,USD'))
  assert.deepEqual(linked.campaigns, control.campaigns)
  assert.deepEqual(linked.evidence.unresolved, report.evidence.unresolved)
  assert.equal(linked.recommendation, control.recommendation)
  // A date on the link disagrees with the receipt. Even a win after both
  // inquiries gives no reason to prefer the second date.
  const unclear = reconcile(april(inquiry.replace('D2',''), sale.slice(1).replace('04-06','04-26').replace('04-09','05-12'),
    'A,,P1,,,7123456789,2025-04-18,,,,,,USD'))
  assert.deepEqual(unclear.campaigns, control.campaigns)
  assert.deepEqual(unclear.evidence.unresolved, report.evidence.unresolved)
  const reviewed = applyReview(report, {
    calls:[{campaign:'321',choice:'Collect better data'}], reasons:'Find the source of D1.', revisit:'2025-06-08',
  })
  const original = {id:'original',actor:'Analyst',recorded:'2025-06-01',report:reviewed}
  assert.match(decisionView(original,false), /1 unmatched row · \$750\.00 unresolved net/)
  const csv = exportComparison(original)
  assert.match(csv, /"campaign_decision",,"Collect better data","321"/)

  // Correct the source with a link to the actual deal. The earlier decision keeps its evidence.
  const corrected = reconcile(submission({...input,
    evidenceCsv:input.evidenceCsv + '\nA,D1,,G1,321,7123456789,2025-04-02,,,,,,USD',
  }))
  assert.equal(corrected.campaigns[0].returnOnSpend, 1.5)
  assert.deepEqual(corrected.evidence.unresolved, [])
  assert.equal(exportComparison(original), csv)
  assert.equal(input.evidenceCsv, april(sale, inquiry).evidenceCsv)
})

test('a contact can link a payment to its inquiry day but cannot merge two deals on that day', () => {
  const late = 'A,,P2,,,7123456789,2025-04-18,,,2025-05-31,,280,USD'
  const joined = reconcile(april(sale, inquiry.replace('D2',''), late))
  assert.equal(joined.campaigns[0].net, 280_000_000)
  assert.equal(joined.evidence.unresolved[0].totals.net, 750_000_000)

  const separate = reconcile(april(inquiry.replace('2025-04-18','2025-04-02'), sale))
  assert.equal(separate.campaigns[0].net, 0)
  assert.equal(separate.evidence.unresolved[0].totals.net, 750_000_000)
})

test('separate deal and receipt rows keep late money on the right deal across contacts', () => {
  const report = reconcile(april(
    inquiry,
    'B,D2,,G3,321,7123456789,2025-04-18,2025-04-22,,,,,USD',
    'A,D1,,,,7123456789,2025-04-02,,2025-04-06,,750,,USD',
    ',D1,P1,,,7123456789,,,,2025-04-09,,750,USD',
    ',D2,P2,,,7123456789,,,2025-05-02,,280,,USD',
    ',,P2,,,7123456789,,,,2025-05-31,,280,USD',
  ))
  assert.deepEqual(report.evidence.exceptions, [])
  assert.deepEqual(report.evidence.attributed, [
    { campaign:'321', totals:{ qualified:2, won:1, booked:280_000_000, net:280_000_000 } },
  ])
  assert.equal(report.evidence.unresolved[0].totals.net, 750_000_000)
  assert.equal(balances(report).owed.size, 0)
})

test('a contact on the deposit links its late balance and refund, while an earlier qualification stays separate', () => {
  const lead = 'A,,,G1,321,7123456789,2025-04-02,,,,,,USD'
  const first = 'A,D0,,,,7123456789,2025-04-01,2025-04-01,,,,,USD'
  const deposit = sale.replace('750,750','750,80')
  const balance = ',D1,P2,,,7123456789,,,,2025-05-20,,670,USD'
  const refund = ',D1,R1,,,7123456789,,,,2025-05-27,,-750,USD'
  const paid = reconcile(april(first, lead, deposit, balance))
  const [ad] = paid.campaigns
  assert.deepEqual([ad.qualified,ad.won,ad.net,ad.returnOnSpend], [0,1,750_000_000,1.5])
  assert.equal(balances(paid).owed.size, 0)
  const reversed = reconcile(april(refund, balance, deposit, lead))
  assert.deepEqual([reversed.campaigns[0].net, reversed.evidence.unresolved], [0,[]])
  const referral = reconcile(april(inquiry, sale.replace(',,,712', ',,none,712')))
  assert.equal(referral.campaigns[0].net, 0)
  assert.match(exportComparison({id:'d',recorded:'2025-06-01',actor:'Analyst',report:referral}), /"no_ad_outcomes".*750000000/)
})

test('two orders agree on the ad for a refund, or else its effect on return stays open', () => {
  const order = sale.replace(',,,712', ',,321,712').replace('04-02,,','04-02,2025-04-03,')
  const other = 'A,D2,P2,,321,7123456789,2025-04-02,,2025-04-09,2025-04-10,125,125,USD'
  const refund = 'A,,R,,,7123456789,2025-04-02,,,2025-05-27,,-750,USD'
  const settled = reconcile(april(order, other, refund))
  assert.deepEqual([settled.campaigns[0].net, settled.campaigns[0].returnOnSpend, settled.evidence.unresolved], [125_000_000,0.25,[]])
  const run = (...rows) => reconcile(submission({...month, evidenceCsv:[month.evidenceCsv.split('\n')[0], ...rows].join('\n')}))
  const competing = other.replace('321','455')
  const open = run(order, competing, refund, 'B,,P3,,,7123456789,2025-04-15,,,2025-05-10,,840,USD')
  assert.deepEqual(open.campaigns.map(c => [c.net,c.returnOnSpend]), [[750_000_000,null],[125_000_000,null]])
  assert.equal(open.evidence.unresolved[0].totals.net, 90_000_000)
  const known = run(order, competing)
  assert.notEqual(open.recommendation, known.recommendation)
  const foreign = run(order, competing, refund.replace('USD','CAD'))
  assert.equal(foreign.campaigns[0].returnOnSpend, known.campaigns[0].returnOnSpend)
  assert.notEqual(foreign.recommendation, known.recommendation)
  const unpaid = 'A,D1,,,321,7123456789,2025-04-02,,2025-04-06,,750,,USD'
  const loose = refund.replace('R,,,','P1,,,').replace('-750','750')
  const maybePaid = run(unpaid, competing, loose.slice(1), 'A,,P1,,,7123456789,,,,,,,USD', unpaid.replace('A,D1','B,D3'))
  assert.deepEqual([...balances(maybePaid).uncertain], ['321'])
  assert.deepEqual([...balances(maybePaid).owed], [['321',750_000_000]])
})

test('a repeated refund points to the counted row, a second one counts and a conflicting one stays open', () => {
  const payment = 'B,D2,P2,,321,7123456789,2025-04-02,,,2025-04-04,,99,USD'
  const refund = 'B,D2,R2,,321,7123456789,2025-04-02,,,2025-04-08,,-19,USD'
  // The net counted for the ad, the rows still open and the row that the last one refers back to.
  const read = last => {
    const report = reconcile(april(payment,refund,last)), decision = {id:'d',report}
    const cells = matchSales(decision,4).split('<tr').find(row => row.includes('row=4#')).split('<td')
    const earlier = cells.at(-1).match(/^[^>]*>[^<]*?(\d+)/)
    const warned = new Set([...decisionView(decision,false).matchAll(/step=3&amp;row=(\d+)/g)].map(link => +link[1]))
    const open = openRows(report).map(match => match.row)
    assert.equal(warned.size > 0, open.length > 0)
    return [report.campaigns[0].net, open, earlier && +earlier[1]]
  }
  assert.deepEqual(read(refund), [80_000_000,[],3])
  assert.deepEqual(read(refund.replace('R2','R3').replace('04-08','04-10')), [61_000_000,[],null])
  assert.deepEqual(read(refund.replace('B,','C,')), [80_000_000,[4],null])
  // Nobody knows which date or amount is right, so neither row of that refund counts yet.
  assert.deepEqual(read(refund.replace('04-08','04-10')), [99_000_000,[3,4],null])
  assert.deepEqual(read(refund.replace('-19','-9')), [99_000_000,[3,4],null])
})
