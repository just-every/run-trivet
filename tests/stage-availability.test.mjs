// Exercise the workspace forms and saved readers against Trivet's schema, without a browser or an account.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { parseCsv, writeRows } from '../src/trivet/csv.ts'
import { byAd } from '../src/trivet/decision/by-ad.ts'
import { lookBack } from '../src/trivet/decision/look-back.ts'
import { revisitDetail } from '../src/trivet/decision/revisit.ts'
import { historyPreview } from '../src/trivet/history/tools.ts'
import { workspace } from '../src/trivet/routes.ts'
import { load } from '../src/trivet/store.ts'
import { month } from './month.mjs'

function desk(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  for (const migration of spec.migrations) sql.exec(migration.sql)
  // D1's statement interface over real SQLite queries.
  const db = {
    prepare(query) {
      const statement = sql.prepare(query)
      const bind = (...args) => ({all:() => ({results:statement.all(...args)}),run:() => statement.run(...args),
        first:key => { const row = statement.get(...args); return key ? row?.[key] : row }})
      return {bind,...bind()}
    },
    batch:statements => statements.map(statement => statement.run()),
  }
  const origin = 'https://trivet.invalid', person = {id:'editor',name:'Editor',active:true,role:'admin'}
  const open = (path,body) => workspace(new Request(origin+path,body ? {method:'POST',headers:{origin},body} : {}),
    {DB:db,AUTH_ORIGIN:origin},person,'Trivet',false)
  async function page(path) {
    const response = await open(path)
    assert.equal(response.status,200)
    return response.text()
  }
  async function post(path,fields) {
    const form = new FormData()
    for (const [name,value] of Object.entries(fields)) form.set(name,value)
    const response = await open(path,form)
    assert.equal(response.status,303)
    return new URL(response.headers.get('location'),origin).searchParams.get('id')
  }
  function save(evidenceCsvText, previous, period = month) {
    const {controlMicros,historyCsv,evidenceCsv,...dates} = period
    return post(previous ? '/app?id='+previous+'&revise' : '/app',{...dates,control:controlMicros/1e6,historyCsvText:historyCsv,evidenceCsvText})
  }
  return {sql,db,person,save,page,post}
}

const billing = ['Contact ID','Deal ID','Receipt ID','Campaign ID','Account ID','Interaction date','Payment date','Amount','Currency']
const crm = ['Qualified date','Won date','Booked'], reached = ['2025-04-04','2025-04-06','150']
const sales = (columns = [],values = [],ads = ['321']) => writeRows([[...billing,...columns],
  ...ads.map((ad,i) => ['C'+i,'D'+i,'P'+i,ad,month.account,'2025-04-02','2025-04-08','100','USD',...values])])
const stages = row => [row.qualified,row.won,row.booked]
const counts = row => [row.qualified,row.won]
const csvRows = text => {
  const [head,...rows] = parseCsv(text)
  return rows.map(row => Object.fromEntries(head.map((name,i) => [name,row[i]])))
}

test('adding CRM columns at the same cutoff reveals outcomes without implying an increase',async t => {
  const {db,save,page} = desk(t), path = id => '/app?id='+id
  const original = await save(sales()), earlier = await page(path(original)+'&csv')
  const first = await load(db,original)
  assert.deepEqual(stages(first.decision.report.campaigns[0]),[null,null,null])
  const [ad] = byAd((await lookBack(db,month.month,month.month)).months)[0].ads
  assert.deepEqual([...counts(ad),ad.receivedMicros,ad.returnOnSpend,ad.owedMicros],[null,null,100000000,0.2,null])
  const revised = await save(sales(crm,reached),original)
  const {before,after,changes} = await revisitDetail(db,revised)
  assert.deepEqual([before.id,before.period.asOf,after.period.asOf],[original,month.asOf,month.asOf])
  assert.deepEqual([before.campaigns[0].qualified,after.campaigns[0].qualified,changes.campaigns[0].qualified],[null,1,null])
  assert.deepEqual([changes.campaigns[0].spendMicros,changes.campaigns[0].matchedNetMicros],[0,0])
  assert.equal((await revisitDetail(db,original,revised)).changes.campaigns[0].qualified,null)
  assert.deepEqual((await lookBack(db,month.month,month.month)).months.map(row => row.id),[revised])
  const old = await page(path(original)), current = await page(path(revised))
  assert.match(old,/Earlier comparison/)
  assert.match(old,/Qualified leads<\/dt><dd>—/)
  for (const label of ['Qualified','Won','Booked']) assert.deepEqual([...old.matchAll(new RegExp('data-label="'+label+'">([^<]*)','g'))].map(m => m[1]),['—','—'])
  assert.doesNotMatch(old+earlier,/0 won deals|\b0 matched, 0 unresolved|without qualified matches|has no matched qualified leads/)
  assert.match(earlier,/Net receipt coverage in USD micros: 100000000 matched, 0 unresolved/)
  assert.match(current,/Qualified leads<\/dt><dd>1<small>1 won deal/)
  assert.match(current,/data-label="Booked">\$150\.00/)
  assert.equal(await page(path(original)+'&csv'),earlier)
  const rows = csvRows(earlier), firstAd = rows.find(row => row.record_type === 'campaign')
  assert.deepEqual([firstAd.matched_qualified,firstAd.matched_won,firstAd.matched_booked_micros,firstAd.matched_net_micros,firstAd.matched_return_on_spend],
    ['','','','100000000','0.2'])
  assert.equal(rows.find(row => row.record_type === 'qualified_coverage').matched_qualified,'')
  assert.equal(rows.find(row => row.record_type === 'value_coverage').matched_booked_micros,'')
  assert.equal(rows.find(row => row.field === 'unmatched_spend_micros').value,'')
  assert.equal((await load(db,original)).input.evidenceCsv,sales())
})

test('measured zero, aliases and each missing field stay distinct across revisions',async t => {
  const {db,save,page} = desk(t)
  const zero = await save(sales(crm,['','','0']))
  assert.match(await page('/app?id='+zero),/Qualified leads<\/dt><dd>0<small>0 won deals/)
  const [ad] = byAd((await lookBack(db,month.month,month.month)).months)[0].ads
  assert.deepEqual([...counts(ad),ad.owedMicros],[0,0,0])
  const row = csvRows(await page('/app?id='+zero+'&csv')).find(row => row.record_type === 'campaign')
  assert.deepEqual([row.matched_qualified,row.matched_won,row.matched_booked_micros],['0','0','0'])
  const one = await save(sales(['Date entered "Qualified"','Date entered "Closed Won"','Deal Amount'],reached),zero)
  assert.equal((await revisitDetail(db,one)).changes.campaigns[0].qualified,1)
  assert.deepEqual(stages((await load(db,one)).decision.report.campaigns[0]),[1,1,150000000])
  for (const [i,expected] of [[0,[null,1,150000000]],[1,[1,null,null]],[2,[1,1,null]]]) {
    const id = await save(sales(crm.toSpliced(i,1),reached.toSpliced(i,1)))
    const {decision:{report}} = await load(db,id)
    assert.deepEqual(stages(report.campaigns[0]),expected)
    const exported = csvRows(await page('/app?id='+id+'&csv')).find(row => row.record_type === 'campaign')
    assert.deepEqual([exported.matched_qualified,exported.matched_won,exported.matched_booked_micros],expected.map(value => String(value ?? '')))
    assert.equal(report.campaigns[0].returnOnSpend,0.2)
  }
})

test('a billing-only snapshot from before availability reopens without rewriting its sources or masking cash',async t => {
  const {sql,db,person,save,page,post} = desk(t), ads = ['321','','none','455']
  const bareCsv = sales([],[],ads)+'\r\nC4,,,321,'+month.account+',2025-04-10,,,USD'
  const initial = await save(bareCsv)
  const reasons = 'Wait for the sales team to confirm the orders.'
  const original = await post('/app?id='+initial+'&action=decision',{choice0:'Retain',choice1:'Collect better data',reasons,revisit:month.asOf})
  // Earlier snapshots kept numeric defaults and generated reasons, with no column information.
  const stored = () => sql.prepare('SELECT snapshot,sources FROM trivet_decisions WHERE id=?').get(original)
  const old = JSON.parse(stored().snapshot)
  delete old.evidence.stages
  old.unmatchedSpend = old.history.spend
  for (const c of old.campaigns) c.qualified = c.won = c.booked = 0
  old.reasons = ['Qualified-lead coverage by count: 0 matched, 0 unresolved (coverage unavailable).',
    'Spend without a matched qualified lead: 725000000 of 725000000 USD micros imported.',
    'Booked value coverage in USD micros: 0 matched, 0 unresolved (coverage unavailable).',
    'Campaign 321 reports conversions at the ad network and has no matched qualified leads.']
  sql.prepare('UPDATE trivet_decisions SET snapshot=? WHERE id=?').run(JSON.stringify(old),original)
  const frozen = stored(), path = '/app?id='+original
  const salesPage = await page(path+'&step=3')
  assert.match(salesPage,/\$100\.00 net · — qualified · — won · — booked/)
  assert.match(salesPage,/Qualification unknown/)
  assert.match(salesPage,/Qualified-lead coverage is unavailable/)
  assert.doesNotMatch(salesPage+await page(path),/0 matched, 0 unresolved|has no matched qualified leads|0 won deals/)
  const exported = csvRows(await page(path+'&csv'))
  assert.equal(exported.find(row => row.field === 'review_reasons').value,reasons)
  assert.equal(exported.find(row => row.record_type === 'no_ad_outcomes').matched_won,'')
  const [bare] = (await lookBack(db,month.month,month.month)).months
  assert.equal(bare.qualified,null)
  for (const row of [bare.uncredited,bare.noAdBrought,...bare.campaigns]) assert.deepEqual(counts(row),[null,null])
  const {month:which,controlMicros,historyCsv,...period} = month
  const preview = async evidenceCsv => (await historyPreview.run({...period,evidenceCsv,source:'Billing',
    accountCsv:'Month,Cost\n'+which+','+controlMicros/1e6,historyCsv:historyCsv.split('\n').map((line,i) => (i ? which : 'Month')+','+line).join('\n')},{db,person})).result
  const current = await preview(bareCsv), next = await preview(sales(crm,reached,ads))
  assert.deepEqual([current.months[0].status,next.months[0].status],['already_saved','differs'])
  assert.deepEqual([...counts(current.totals),current.months[0].qualifiedWithCampaign],[null,null,null])
  assert.deepEqual([...counts(next.months[0].was),...counts(next.totals)],[null,null,4,4])
  const revised = await save(sales(crm,reached,ads),original)
  const {before,changes} = await revisitDetail(db,revised)
  assert.deepEqual([before.unresolved[0].qualified,before.cameWithoutAd[0].qualified,changes.unresolved[0].qualified,changes.unresolved[0].netMicros],
    [null,null,null,0])
  const paid = await save(bareCsv.replaceAll(',100,USD',',120,USD'),revised)
  const delta = (await revisitDetail(db,paid,original)).changes
  assert.deepEqual([delta.campaigns[0].qualified,delta.campaigns[0].matchedNetMicros,delta.unresolved[0].netMicros],[null,20000000,20000000])
  assert.deepEqual(stored(),frozen)
})

test('an earlier file with win dates and no payments still shows wins and no cash return',async t => {
  const {db,sql,person,save,page} = desk(t)
  const id = await save(writeRows([['Deal ID','Campaign ID','Account ID','Interaction date','Date entered "Closed Won"','Deal Amount','Currency'],
    ['D1','321',month.account,'2025-04-02','2025-04-03','200','USD']]))
  sql.prepare(`UPDATE trivet_decisions SET snapshot=json_remove(snapshot,'$.evidence.stages','$.evidence.noPayments') WHERE id=?`).run(id)
  const [saved] = (await lookBack(db,month.month,month.month)).months, [ad] = byAd([saved])[0].ads
  assert.deepEqual([saved.noPayments,...counts(ad),ad.receivedMicros,ad.returnOnSpend,ad.owedMicros],[true,null,1,null,null,null])
  assert.match(await page('/app?id='+id),/data-label="Booked">\$200\.00/)
  // The zeros of a file without payments are no measured starting point, in the export or beside the next file.
  const total = csvRows(await page('/app?id='+id+'&csv')).find(row => row.record_type === 'value_coverage')
  assert.deepEqual([total.matched_booked_micros,total.matched_net_micros,total.unresolved_net_micros],['200000000','',''])
  const {month:which,controlMicros,historyCsv,...period} = month
  const {months:[now]} = (await historyPreview.run({...period,evidenceCsv:sales(crm,reached),source:'Billing',
    accountCsv:'Month,Cost\n'+which+','+controlMicros/1e6,historyCsv:historyCsv.split('\n').map((line,i) => (i ? which : 'Month')+','+line).join('\n')},{db,person})).result
  assert.deepEqual([now.status,now.was.noPayments,now.noPayments,now.received[0].micros],['differs',true,undefined,100000000])
})

test('partial coverage follows each ad and stage, including orders named after an ad ended',async t => {
  const {db,save,page} = desk(t)
  const march = {...month,month:'2025-03',historyCsv:month.historyCsv+'\n789,Earlier,0,1,10,0'}
  await save(sales(crm,reached,['321','455','','none','789']).replaceAll('2025-04','2025-03'),undefined,march)
  await save(sales(crm.slice(1),reached.slice(1),['321','','none','789']))
  const {months} = await lookBack(db,'2025-03',month.month)
  const [{ads,nameNoAd,noAdBrought}] = byAd(months)
  const [later] = months[1].uncreditedByCampaign
  assert.deepEqual([later.campaign,...counts(later)],['789',null,1])
  for (const campaign of ['321','789']) {
    const mixed = ads.find(ad => ad.campaign === campaign)
    assert.deepEqual([...counts(mixed),mixed.receivedMicros,mixed.owedMicros],[null,2,200000000,100000000])
  }
  assert.deepEqual(counts(ads.find(ad => ad.campaign === '455')),[1,1])
  for (const row of [nameNoAd,noAdBrought]) assert.deepEqual(counts(row),[null,2])
  const html = await page('/app?ads')
  assert.match(html,/data-label="Qualified">—<\/td><td data-label="Won">2<\/td>/)
  assert.doesNotMatch(html,/>null</)
})
