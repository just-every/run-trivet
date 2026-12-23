import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSnapshots } from '../src/trivet/history/amendments.ts'
import { reconcileHistory } from '../src/trivet/history/import.ts'
import { readReportingPage } from '../src/trivet/history/reporting.ts'

const input = {
  account: '123-456-7890', month: '2024-02', currency: 'USD', timeZone: 'America/Los_Angeles',
  extracted: '2024-03-04', asOf: '2024-03-05', windowDays: 30, qualification: 'Qualified v1',
  controlMicros: 100_000_001, historyCsv: '', evidenceCsv: '',
}
const rows = (table) => table.trim().split('\n').map(row => row.trim().split('|'))

test('campaign history reconciles overlap, action rows, amendments and provider controls', () => {
  const snapshot = reconcileHistory(input, rows(`
    Campaign ID|Campaign|Cost|Clicks|Impressions|Conversions|Day|Month|Customer ID|Currency code|Conversion action|Ad group ID|Campaign status|Extraction date
    00074989011112222|Search Leads|80.000001|80|800|8||Feb 2024|1234567890|USD|||Removed|2024-03-02
    00074989011112222|Search Leads|90.000001|90|900|9||Feb 2024|1234567890|USD|||Removed|2024-03-04
    00074989011112222|Search Leads (older)|10|10|100|1.25|Feb 1, 2024||1234567890|USD|Lead form|0042|Paused|2024-03-02
    00074989011112222|Search Leads (older)|10|10|100|0.75|2024-02-01||1234567890|USD|Phone call|0042|Paused|2024-03-02
    00074989011112222|Search Leads|5|5|50|1|2024-02-29||1234567890|USD||0042|Removed|
    00980|Brand (paused)|10|10|100|2||2024-02|1234567890|USD|||Paused|
    --|Total: Account|100.000001|100|1000|11||2024-02|1234567890|USD||||
    00980|Other customer|14|14|140|2||2024-02|2222222222|USD||||
    00980|Missing date|17|17|170|2|||1234567890|USD||||
    00980|Bad cost|17.0000001|17|170|2||2024-02|1234567890|USD||||
    |||||||||||||
  `))
  const [search, brand] = snapshot.campaigns
  assert.equal(search.campaign, '00074989011112222')
  assert.equal(search.name, 'Search Leads')
  assert.equal(search.cost, 90_000_001)
  assert.equal(search.grain, 'monthly')
  assert.equal(search.missingDays.length, 27)
  assert.equal(brand.missingDays.length, 29)
  assert.equal(snapshot.spend, input.controlMicros)
  assert.equal(snapshot.variance, 0)
  const [overlap] = snapshot.overlaps
  assert.deepEqual(overlap.dailyDates, ['2024-02-01', '2024-02-29'])
  assert.deepEqual(overlap.daily, { cost: 15_000_000, clicks: 15, impressions: 150, conversions: 3 })
  assert.equal(overlap.monthlyLessDaily.cost, 75_000_001)
  assert.equal(snapshot.sourceRows[2].group, '0042')
  assert.equal(snapshot.sourceRows[2].action, 'Lead form')
  for (const pattern of [/amends row 2/, /CSV account control/,
    /customer differs from the selected account/, /both Day and Month/, /inexact cost/, /empty row/]) {
    assert.ok(snapshot.findings.some(finding => pattern.test(finding)), String(pattern))
  }
})

const older = 'Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions\r\n00123,"Brand, Search",10,20,100,1.5\r\n'

test('undated legacy rows keep the selected month and ambiguous action cost is surfaced', () => {
  const monthly = reconcileHistory(input, [
    older.split('\r\n')[0].split(','),
    ['00123', 'Brand, Search', '10', '20', '100', '1.5'],
  ])
  assert.equal(monthly.sourceRows[0].month, input.month)
  assert.equal(monthly.campaigns[0].grain, 'monthly')
  const amended = reconcileHistory(input, [
    monthly.headers,
    ['00123', 'Brand, Search', '12', '20', '100', '1.5'],
  ])
  assert.deepEqual(compareSnapshots(monthly, amended)[0].fields, [
    { header: 'cost', before: '10', after: '12' },
  ])
  const daily = reconcileHistory(input, rows(`
    Campaign ID|Campaign|Cost|Clicks|Impressions|Conversions|Day|Conversion action
    00123|Brand Search|10|||1|2024-02-01|Lead form
    00123|Brand Search|12|||2|2024-02-01|Phone call
  `))
  assert.equal(daily.campaigns[0].conversions, 3)
  assert.equal(daily.spend, 0)
  assert.equal(daily.campaigns[0].cost, null)
  assert.equal(daily.incompleteSpend,true)
  assert.ok(daily.findings.some(finding => finding.includes('ambiguous cost')))
})

test('words inside a cell never decide whether spend is complete', () => {
  for (const cost of ['not-a-number', '9999 after the as-of date', 'customer differs']) {
    const {incompleteSpend, spend} = reconcileHistory(input, rows(`
      Campaign ID|Campaign|Cost|Clicks|Impressions|Conversions
      7|Garden|10|20|100|1
      8|Hedges|${cost}|20|100|1
    `))
    assert.deepEqual([spend, incompleteSpend], [10_000_000, true], cost)
  }
  const named = reconcileHistory(input, rows(`
    Campaign ID|Campaign|Cost|Clicks|Impressions|Conversions|Ad group
    7|Garden|10|20|100|1|unambiguous offers
  `))
  assert.deepEqual([named.spend, named.incompleteSpend], [10_000_000, false])
})

test('a total row is never spend or a broken row, whichever column carries its label', () => {
  for (const first of ['Day', 'Month', 'Customer ID', 'Currency code', 'Campaign status']) {
    const dated = first === 'Day' || first === 'Month' ? '' : '|Month'
    const value = {Day: '2024-02-01', Month: 'Feb 2024', 'Customer ID': '123-456-7890', 'Currency code': 'USD', 'Campaign status': 'Enabled'}[first]
    const {spend, incompleteSpend} = reconcileHistory(input, rows(`
      ${first}${dated}|Campaign|Campaign ID|Cost|Clicks|Impr.|Conversions
      ${value}${dated && '|Feb 2024'}|Total Home Care|7|100.000001|10|100|1
      Total: Account${dated && '| --'}| --| --|100.000001|10|100|1
    `))
    assert.deepEqual([spend, incompleteSpend], [100_000_001, false], first)
  }
})

test('public CSV job reads a quoted Editor campaign name', async () => {
  const { history } = await import('../src/trivet/history.ts')
  const result = history({ ...input, historyCsv: '\uFEFF' + older, controlMicros: 10_000_000 })
  assert.equal(result.variance, 0)
  assert.equal(result.campaigns[0].name, 'Brand, Search')
})

test('reporting resume keeps the last completed page after a timeout', async () => {
  const first = await readReportingPage(async token => {
    assert.equal(token, null)
    return { results: [{ campaignId: '00123' }], nextPageToken: 'page-2' }
  })
  await assert.rejects(readReportingPage(async token => {
    assert.equal(token, 'page-2')
    throw new Error('provider timeout')
  }, first), /provider timeout/)
  assert.equal(first.rows.length, 1)
  const done = await readReportingPage(async token => {
    assert.equal(token, 'page-2')
    return { results: [{ campaignId: '00124' }] }
  }, first)
  assert.deepEqual(done.rows.map(row => row.campaignId), ['00123', '00124'])
  assert.equal(await readReportingPage(() => assert.fail('queue complete'), done), done)
})
