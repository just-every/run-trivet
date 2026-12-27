// Money that nobody can count yet, such as a refund that two rows give differently. No table may call an ad's return a floor when that
// money can lower it. The company and its files are invented, and everything runs on the built Worker.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, files, head, office, sales, showroom, tables, usd } from './office.mjs'

const last = month => new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
/** The tables ad costs $500 in each month and the showroom ad $100. */
const report = months => ({historyCsv:[head,...months.flatMap(month => [[tables,'Tables',500],[showroom,'Showroom',100]].map(([id,name,cost]) =>
  `${name},active,${id},,900,20,${cost}.00,${month}-01,${last(month)}`))].join('\n'),
accountCsv:['Account name,Account ID,Amount spent (USD),Reporting starts,Reporting ends',...months.map(month => `Tables,${account},600.00,${month}-01,${last(month)}`)].join('\n')})
/** One payment, or a refund if the amount is below zero, of a customer who ordered for 900. */
const paid = (month,customer,ad,receipt,amount,change = {}) => {
  const day = month+'-10', row = {contact:'C'+month+customer,deal:'O'+month+customer,receipt:receipt && month+receipt,ad,wrote:day,booked:'900',paid:month+'-20',currency:'USD',...change}
  return [row.contact,row.deal,row.receipt,'',row.ad,account,row.wrote,day,day,row.paid,row.booked,String(amount),row.currency]
}
const disputed = (month,customer,ad) => [paid(month,customer,ad,'R2',-900),paid(month,customer,ad,'R2',-800)]
const bounds = ad => [ad.receivedMicros,ad.returnOnSpend,ad.returnOncePaid,ad.returnAtLeast,ad.returnAtMost]
const named = ({byAd:[yard]}) => ({yard,on:yard.ads.find(ad => ad.name === 'Tables'),other:yard.ads.find(ad => ad.name === 'Showroom')})

test('a refund that two rows give differently is a range and never a floor, and the corrected month counts once',async t => {
  const {worker,write,list,page} = await office(t), month = '2032-02', settled = paid(month,2,showroom,'P2',150,{booked:'150'})
  const input = {...Object.fromEntries(['account','currency','timeZone','extracted','asOf','qualification','windowDays'].map(key => [key,files[key]])),
    month,controlMicros:usd(600),historyCsv:report([month]).historyCsv}
  const first = await write('decision.record',{...input,evidenceCsv:sales(paid(month,1,tables,'P1',900),...disputed(month,1,tables),settled)})
  assert.ok(first.id,JSON.stringify(first))
  // The month itself gives no return either.
  assert.equal(first.report.campaigns.find(({campaign}) => campaign === tables).returnOnSpend,null)

  const {yard,on,other} = named(await list(month))
  // $900 came in, and either refund leaves $0 or $100 of it.
  assert.deepEqual(bounds(on),[usd(900),null,null,0,0.2])
  assert.deepEqual([on.receivedAtLeastMicros,on.receivedAtMostMicros,on.nameNoAd.inDoubt],[0,usd(100),1])
  assert.doesNotMatch(on.says,/At least/)
  assert.match(on.says,/\$0\.00 and \$100\.00/)
  // The other ad is not touched by it, and pays back more whatever the refund was.
  assert.deepEqual(bounds(other),[usd(150),1.5,1.5,1.5,1.5])
  assert.equal(other.nameNoAd.inDoubt,0)
  assert.doesNotMatch(yard.says,/least it can be|brought more|do not show which/)
  assert.deepEqual(yard.ads.map(ad => ad.name),['Showroom','Tables'])
  const shown = await page('/app?ads')
  assert.match(shown,/\$500\.00 1 1 \$900\.00 [^×]*0\.00× to 0\.20×/)
  assert.doesNotMatch(shown,/1\.80×/)
  assert.match(shown,/\$150\.00 \$0\.00 1\.50×/)

  // Somebody finds the right refund. The new version takes the place of the first one, and nothing is in doubt any more.
  const second = await write('decision.record',{...input,evidenceCsv:sales(paid(month,1,tables,'P1',900),paid(month,1,tables,'R2',-800),settled),
    review:{supersedes:first.id,revisit:'2032-06-01',reasons:'The bank shows $800.',calls:[tables,showroom].map(campaign => ({campaign,choice:'Retain'}))}})
  assert.ok(second.id,JSON.stringify(second))
  const saved = await list(month), corrected = named(saved)
  assert.deepEqual([saved.months.map(({id}) => id),corrected.on.spendMicros,corrected.on.months],[[second.id],usd(500),[month]])
  assert.deepEqual(bounds(corrected.on),[usd(100),0.2,0.2,0.2,0.2])
  assert.equal(corrected.on.nameNoAd.inDoubt,0)
  assert.equal((await worker.call('decisions:read','decision.list',{cursor:'reviews',decisionId:second.id})).before.id,first.id)
})

test('each ad says what it can have brought at least and at most, and no unknown amount is taken for a payment or a refund',async t => {
  const {write,list,page} = await office(t)
  const rows = {
    // The disputed refund and its payment name no ad. Together they are $0 or $100 for whichever ad it was.
    '2031-02':[paid('2031-02',1,tables,'P1',300,{booked:'300'}),paid('2031-02',2,'','P2',900),...disputed('2031-02',2,'')],
    // A payment that two rows give differently came in all the same, so the ad brought more than what is counted.
    '2031-03':[paid('2031-03',1,tables,'P1',400,{booked:'400'}),paid('2031-03',2,tables,'P3',450),paid('2031-03',2,tables,'P3',500)],
    // Two rows disagree on what was ordered. The money is known, and what is still to come is not.
    '2031-05':[paid('2031-05',1,tables,'P1',600),paid('2031-05',1,tables,'P1',600,{booked:'1200'})],
    // Nobody can read the amount, so it can be either.
    '2031-04':[paid('2031-04',1,tables,'P1',900),paid('2031-04',1,tables,'X','n/a'),paid('2031-04',2,showroom,'P2',150,{booked:'150'})],
    // A payment that names no ad can only add to one.
    '2031-06':[paid('2031-06',1,tables,'P1',600),paid('2031-06',2,'','P2',400,{booked:'400'})],
    // A payment without its number is a copy of another one, or comes on top.
    '2031-08':[paid('2031-08',1,tables,'P1',200),paid('2031-08',2,tables,'',300)],
    // A refund that names no ad and no order can be of any customer. What the ad took in is no floor then.
    '2031-10':[paid('2031-10',1,tables,'P1',900),paid('2031-10',9,'','R9',-100,{deal:'',booked:''}),paid('2031-10',2,'','P2',250,{booked:'250'})],
    // One of the two rows is in another currency, and nobody knows the exchange rate.
    '2031-12':[paid('2031-12',1,tables,'P1',900),paid('2031-12',1,tables,'X',-50),paid('2031-12',1,tables,'X',-50,{currency:'CAD'})],
  }
  const saved = await write('history.import',{...files,...report(Object.keys(rows)),evidenceCsv:sales(...Object.values(rows).flat())})
  assert.equal(saved.saved,8,JSON.stringify(saved))
  const of = async month => named(await list(month))

  const nameless = await of('2031-02')
  assert.deepEqual(bounds(nameless.on),[usd(300),0.6,0.6,0.6,0.8])
  assert.match(nameless.on.says,/^At least\./)
  assert.deepEqual([nameless.other.receivedMicros,nameless.other.returnAtMost],[null,1])
  assert.match(nameless.yard.says,/do not show which ad paid back most/)

  const more = await of('2031-03')
  assert.deepEqual(bounds(more.on),[usd(400),0.8,null,1.7,1.8])
  const ordered = await of('2031-05')
  assert.deepEqual([...bounds(ordered.on),ordered.on.owedInDoubt],[usd(600),1.2,null,1.2,1.2,true])

  const unread = await of('2031-04')
  assert.deepEqual(bounds(unread.on),[usd(900),null,null,null,null])
  assert.doesNotMatch(unread.on.says,/At least/)
  assert.deepEqual(bounds(unread.other),[usd(150),1.5,1.5,1.5,1.5])
  assert.match(unread.yard.says,/do not show which ad paid back most/)
  assert.doesNotMatch(await page('/app?ads&from=2031-04&to=2031-04'),/1\.80×/)

  const credit = await of('2031-06')
  assert.deepEqual(bounds(credit.on),[usd(600),1.2,1.8,1.2,2])
  assert.match(credit.on.says,/^At least\. .*\$400\.00/)

  const copy = await of('2031-08')
  assert.deepEqual([copy.on.returnOnSpend,copy.on.returnAtLeast,copy.on.returnAtMost],[0.4,0.4,1])
  assert.match(copy.on.says,/^At least\./)

  const loose = await of('2031-10')
  assert.deepEqual(bounds(loose.on),[usd(900),null,null,1.6,2.3])
  assert.doesNotMatch(loose.on.says,/At least/)
  assert.doesNotMatch(loose.yard.says,/least it can be/)

  assert.deepEqual(bounds((await of('2031-12')).on),[usd(900),null,null,null,1.8])
  // Over all months one unreadable amount leaves the sum of its ad open, and the other ad keeps its bounds.
  const all = named(await list('2031-02','2031-12'))
  assert.deepEqual([all.on.returnAtLeast,all.on.returnAtMost,all.other.returnOnSpend],[null,null,null])
  assert.deepEqual([all.other.receivedAtLeastMicros,all.other.receivedAtMostMicros],[usd(50),usd(150+100+400+250)])
})

test('a payment that can belong to two months is one payment',async t => {
  const {write,list} = await office(t), months = ['2031-05','2031-06']
  // The customer wrote twice, and the row of the payment does not say which inquiry it belongs to.
  const wrote = month => ['C7','','','',tables,account,month+'-03','','','','','','USD']
  const evidenceCsv = sales(paid('2031-05',1,tables,'P1',500),paid('2031-06',2,tables,'P2',500),...months.map(wrote),['C7','','P7','','',account,'','','','2031-06-20','','700','USD'])
  assert.equal((await write('history.import',{...files,...report(months),evidenceCsv})).saved,2)
  const saved = await list(...months), {on,other} = named(saved)
  assert.deepEqual(saved.months.map(month => month.withheld),[1,1])
  assert.deepEqual([on.receivedMicros,on.returnOnSpend,on.returnAtLeast,on.returnAtMost,on.nameNoAd.inDoubt],[usd(1000),1,1,1.7,1])
  assert.equal(other.returnAtMost,0)
})
