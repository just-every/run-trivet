// Four months of three ads. The one that earned most has orders that name no ad, so no table may make it look worthless.
// The company and its files are invented, and everything runs on the built Worker.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { writeRows } from '../src/trivet/csv.ts'
import { campaignWorker } from './campaign-worker.mjs'

const RealDate = Date, shift = RealDate.parse('2032-05-03T14:00:00Z')-RealDate.now()
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
  static now() { return RealDate.now()+shift }
}
after(() => { globalThis.Date = RealDate })

const usd = amount => Math.round(amount*1e6), account = '1048837261940277'
const [fences,gates,decks] = ['120210337745120417','120208450017730551','120209911200450733'], months = ['2032-01','2032-02','2032-03','2032-04']
const last = month => new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
const spend = [[fences,'Fences',200],[gates,'Gates',300],[decks,'Decks',100]]
const historyCsv = ['Campaign name,Campaign ID,Results,Impressions,Link clicks,Amount spent (USD),Reporting starts,Reporting ends',
  ...months.flatMap(month => spend.map(([id,name,cost]) => `${name},${id},,1000,50,${cost}.00,${month}-01,${last(month)}`))].join('\n')
const accountCsv = ['Account name,Account ID,Amount spent (USD),Reporting starts,Reporting ends',...months.map(month => `Yard,${account},${month === '2032-02' ? 612.5 : 600},${month}-01,${last(month)}`)].join('\n')
const head = ['Contact ID','Deal ID','Receipt ID','Click ID','Campaign ID','Account ID','Interaction date','Qualified date','Won date','Payment date','Booked','Amount','Currency']
const order = (n,ad,day,booked,paid) => ['C'+n,'O'+n,'P'+n,'',ad,account,day,day,day,day,String(booked),String(paid),'USD']
const sales = [head,
  order(1,gates,'2032-01-10',900,900),order(2,'','2032-01-12',4000,4000),
  // Half of this one is paid.
  order(3,gates,'2032-02-10',1000,400),order(4,'','2032-02-12',3500,3500),
  order(5,fences,'2032-03-10',500,500),order(6,'','2032-03-15',2500,2500),
  // Nothing is still to come on an order that was given back.
  order(7,gates,'2032-04-10',800,800),['C7','O7','R7','',gates,account,'2032-04-10','','','2032-04-20','','-800','USD'],
], evidenceCsv = writeRows(sales)

test('all months stand in one table by ad, and an ad says what can still be its own',async t => {
  const worker = await campaignWorker(t,undefined,() => shift)
  const files = {account:'act_'+account,currency:'USD',timeZone:'America/Detroit',extracted:'2032-05-03',asOf:'2032-05-03',qualification:'v1',windowDays:30,source:'Meta Ads Manager',accountCsv,historyCsv,evidenceCsv}
  assert.equal((await worker.call('decisions:write','history.import',{...files,idempotency_key:'four'})).saved,4)
  const page = async path => (await (await worker.owner(path)).text()).replace(/<aside>[^]*/,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')

  const {byAd:[yard],url} = await worker.call('decisions:read','decision.list',{from:'2032-01',to:'2032-04'})
  assert.deepEqual(yard.ads.map(ad => [ad.name,ad.months.length,ad.spendMicros,ad.won,ad.receivedMicros,ad.owedMicros]),
    [['Gates',4,usd(1200),3,usd(1300),usd(600)],['Fences',4,usd(800),1,usd(500),0],['Decks',4,usd(400),null,null,null]],JSON.stringify(yard))
  assert.deepEqual([yard.nameNoAd.won,yard.nameNoAd.receivedMicros],[3,usd(10000)])
  assert.match(yard.says,/^3 orders and \$10,000\.00 name no ad\..*do not show which ad paid back most/)
  const [,own,none] = yard.ads
  assert.match(own.says,/^At least\. 3 orders and \$10,000\.00 in its months name no ad and can be its own\./)
  assert.match(none.says,/^Nobody knows: no sales row names it\. 3 orders/)
  assert.equal(none.returnAtMost,25)
  assert.match(url,/\/app\?ads&from=2032-01&to=2032-04$/)

  const all = await page('/app?ads')
  assert.match(all,/January 2032 to April 2032, 4 saved months/)
  assert.match(all,/Gates 4 months\. At least\. 3 orders and \$10,000\.00 [^$]+ \$1,200\.00 3 3 \$1,300\.00 \$600\.00 1\.08× 1\.58× once all is paid up to 9\.42×/)
  assert.match(all,/No ad named [^.]+\. — 3 3 \$10,000\.00 \$0\.00/)

  // One month shows what is still owed, and an imported one states its finding with the amount instead of giving an order.
  const {months:saved} = await worker.call('decisions:read','decision.list',{from:'2032-02',to:'2032-02'}), february = await page('/app?id='+saved[0].id)
  assert.match(february,/The campaigns cost \$600\.00, \$12\.50 less than the account total\./)
  assert.match(february,/1\.33× \$600\.00 still owed/)
  assert.doesNotMatch(february,/Add no spend/)

  // The list of drafts shows what is left, and the export carries the drafts of its months for whoever may read them.
  const outside = {source:'Meta, 2 May',through:'2032-04-30',spentMicros:usd(600),promisedMicros:0,limitMicros:usd(750)}
  await worker.call('budgets:write','budget.save',{idempotency_key:'april',proposal:{month:'2032-04',newSpendMicros:0,currency:'USD',rationale:'As in March.',outside}})
  assert.match(await page('/app?budgets'),/limit for the month is \$750\.00\. \$150\.00 of it is neither spent nor promised/)
  const out = await worker.call('decisions:read budgets:read','history.export',{from:'2032-04',to:'2032-04'})
  assert.deepEqual(out.budgets.map(draft => [draft.month,draft.outside]),[['2032-04',outside]])
  const without = await worker.call('decisions:read','history.export',{from:'2032-04',to:'2032-04'})
  assert.deepEqual([without.budgets,/no budgets:read/.test(without.budgetsLeftOut)],[undefined,true])

  // Somebody asked two of the three customers: one was recommended and one came from the decks ad. Only the third keeps the question open.
  const found = {C2:'none',C4:decks}, asked = writeRows(sales.map(row => row.with(4,found[row[0]] ?? row[4])))
  await worker.call('decisions:write','history.import',{...files,evidenceCsv:asked,notes:'One customer rang line 44.',update:true,idempotency_key:'asked'})
  const {byAd:[later],months:[january,,march]} = await worker.call('decisions:read','decision.list',{from:'2032-01',to:'2032-04'})
  assert.deepEqual([later.noAdBrought,later.nameNoAd.won,later.nameNoAd.receivedMicros],[{qualified:1,won:1,receivedMicros:usd(4000),owedMicros:0},1,usd(2500)])
  assert.deepEqual([january.receivedMicros,january.uncredited],[usd(4900),{qualified:0,won:0,owedMicros:0,received:[]}])
  assert.equal(later.ads.find(ad => ad.name === 'Decks').receivedMicros,usd(3500))
  const answered = await page('/app?ads')
  assert.match(answered,/Came without an ad [^$]+ — 1 1 \$4,000\.00 \$0\.00/)
  assert.match(answered,/Noted with the files: One customer rang line 44\./)
  // Nothing is left to find out in January. In March one customer is still open.
  assert.doesNotMatch(await page('/app?id='+january.id),/unmatched row/)
  assert.match(await page('/app?id='+march.id),/Step 3 has 1 unmatched row · \$2,500\.00 unresolved net/)
})
