// Money that nobody can count yet, such as a refund that two rows give differently. No table may call an ad's return a floor when that
// money can lower it. The company and its files are invented, and everything runs on the built Worker.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCsv } from '../src/trivet/csv.ts'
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

async function exported(worker,id) {
  const response = await worker.owner('/app?id='+id+'&csv')
  assert.equal(response.status,200)
  const [head,...records] = parseCsv(await response.text())
  const rows = records.map(cells => Object.fromEntries(head.map((name,i) => [name,cells[i]])))
  const campaign = id => {
    const row = rows.find(row => row.record_type === 'campaign' && row.campaign_id === id)
    return [row.matched_net_micros,row.matched_return_on_spend]
  }
  const value = rows.find(row => row.record_type === 'value_coverage' && row.currency === 'USD')
  return {on:campaign(tables),other:campaign(showroom),matched:value.matched_net_micros,coverage:value.net_coverage,
    withheld:rows.filter(row => row.record_type === 'withheld_value').map(row => [row.campaign_id,row.evidence_rows,row.unresolved_net_micros])}
}

// With TRIVET_PARENT_48 set to the original dist/server, start on that build and switch back and forth on one store.
const parent = process.env.TRIVET_PARENT_48 ? {server:process.env.TRIVET_PARENT_48} : undefined
test('a receipt ID alone leaves the return open on reopen, until that same ID has a dated amount',async t => {
  const {worker,write,list,page,preview} = await office(t,parent)
  const month = '2031-02', sale = paid(month,1,tables,'P1','',{paid:''}), settled = paid(month,2,showroom,'P2',150,{booked:'150'})
  const sheet = (...rows) => ({...files,...report([month]),evidenceCsv:sales(sale,settled,...rows)})
  const old = {on:['0','0'],other:['150000000','1.5'],matched:'150000000',coverage:'1',withheld:[]}
  const incomplete = {...old,on:['',''],coverage:'',withheld:[[tables,'2','']]}
  const complete = {...old,on:['750000000','1.5'],matched:'900000000'}
  const first = await write('history.import',sheet())
  assert.equal(first.saved,1)
  const id = first.months[0].id, path = '/app?id='+id
  const saved = async () => (await worker.database()).prepare('SELECT snapshot,sources FROM trivet_decisions WHERE id=?').bind(id).first()
  const original = await saved()
  if (parent) {
    assert.deepEqual(bounds(named(await list(month)).on),[0,0,1.8,0,0])
    assert.deepEqual(await exported(worker,id),old)
  }
  await worker.restart()
  const result = await list(month), {on,other,yard} = named(result)
  assert.deepEqual(bounds(on),[null,null,null,null,null])
  assert.deepEqual([on.receivedAtLeastMicros,on.receivedAtMostMicros,on.owedMicros,on.owedInDoubt],[null,null,null,true])
  assert.deepEqual(bounds(other),[usd(150),1.5,1.5,1.5,1.5])
  assert.deepEqual([result.months[0].id,result.months[0].campaigns[0].receivedMicros,result.months[0].receivedMicros],[id,null,usd(150)])
  assert.deepEqual([result.months[0].withheld,on.nameNoAd.inDoubt,other.nameNoAd.inDoubt],[1,1,0])
  assert.match(yard.says,/do not show which ad paid back most/)
  assert.deepEqual(await exported(worker,id),incomplete)
  const html = await page(path+'&step=4')
  assert.match(html,/Tables \$500\.00 — 1 \$500\.00 1 \$900\.00 — —/)
  assert.match(html,/Showroom .*\$150\.00 \$150\.00 1\.50×/)
  assert.match(html,/Net coverage unavailable/)
  assert.match(html,/Check row 2/)
  assert.doesNotMatch(html,/\$900\.00 still owed|0\.00×/)
  assert.match(await page(path+'&step=3&row=2'),/P1 · —/)
  assert.match(await page('/app?ads'),/\$500\.00 1 1 — — — in doubt/)
  const again = await preview(sheet())
  assert.deepEqual([again.months[0].status,again.totals.receivedMicros,again.totals.pendingReceipts],['already_saved',usd(150),true])
  assert.deepEqual(again.months[0].withheld.map(item => [item.kind,item.rows]),[['net',[2]]])
  const reopened = async id => JSON.parse((await worker.rpc('decisions:read','resources/read',{uri:'trivet://decision/'+id})).contents[0].text).report
  const before = await reopened(id)
  assert.deepEqual(before.campaigns.map(c => [c.net,c.returnOnSpend]),[[null,null],[usd(150),1.5]])
  assert.doesNotMatch([before.recommendation,...before.reasons].join(' '),/for a future test|returned .*× spend/)

  // The link still has no details. Billing supplies them on a separate row of P1.
  const payment = ['','O'+month+'1',month+'P1','','',account,'','','',month+'-22','','750','USD']
  const corrected = await preview(sheet(payment))
  assert.deepEqual([corrected.months[0].status,corrected.months[0].was.pendingReceipts,corrected.totals.pendingReceipts],['differs',true,undefined])
  const correction = await write('history.import',{...sheet(payment),update:true})
  assert.equal(correction.updated,1)
  const now = correction.months[0].id
  assert.notEqual(now,id)
  await worker.restart()
  const revised = await list(month)
  assert.deepEqual(revised.months.map(row => row.id),[now])
  assert.deepEqual(bounds(named(revised).on),[usd(750),1.5,1.8,1.5,1.5])
  assert.deepEqual(await exported(worker,now),complete)
  const pair = await worker.call('decisions:read','decision.list',{cursor:'reviews',decisionId:now,compareTo:id})
  assert.deepEqual([pair.before.completeCash,pair.after.completeCash,...pair.changes.campaigns.map(c => c.matchedNetMicros)],[false,true,null,0])
  assert.deepEqual(await exported(worker,id),incomplete)
  if (parent) {
    // The older reader again shows its old zero. Return on the very same store.
    await worker.restart(parent.server)
    assert.deepEqual(await exported(worker,id),old)
    assert.deepEqual(await exported(worker,now),complete)
    await worker.restart()
    assert.deepEqual(await reopened(id),before)
    assert.deepEqual(await list(month),revised)
  }
  assert.deepEqual(await saved(),original)
})

test('pending receipts keep signed cash visible, follow their ad across months and never turn a recorded zero into a gap',async t => {
  const {write,list,page,worker,preview} = await office(t,parent)
  const gap = (month,campaign) => paid(month,1,campaign,'P1','',{paid:''})
  const rows = {
    '2031-02':[gap('2031-02',tables),paid('2031-02',1,tables,'R2','-25.000001'),paid('2031-02',2,showroom,'P2',0)],
    '2031-03':[paid('2031-03',3,tables,'P3','500'),paid('2031-03',4,showroom,'P4',150)],
    '2031-04':[gap('2031-04',''),paid('2031-04',2,showroom,'P2',150)],
    '2031-05':[gap('2031-05','none'),paid('2031-05',2,showroom,'P2',150)],
    '2031-06':[gap('2031-06',tables)],
    '2031-07':[gap('2031-07',tables),paid('2031-07',2,tables,'P2',0)],
    '2031-08':[gap('2031-08',tables),paid('2031-08',2,tables,'P2',20),paid('2031-08',2,tables,'R2',-20)],
    '2031-09':[gap('2031-09',tables),paid('2031-09',2,tables,'P2',300,{currency:'CAD'})],
    '2031-10':[gap('2031-10',''),paid('2031-10',2,'','P2',0),paid('2031-10',3,showroom,'P3',0)],
    '2031-11':[gap('2031-11',tables),paid('2031-11',2,tables,'P2',0),paid('2031-11',3,tables,'P3',10,{currency:'CAD'})],
    '2031-12':[gap('2031-12',tables)],
    '2032-01':[paid('2032-01',1,tables,'','',{paid:''})],
    '2032-02':[paid('2032-02',1,tables,'P2',0)],
    '2032-03':[paid('2032-03',1,tables,'P2',0),paid('2032-03',2,tables,'P3',300,{currency:'CAD'})],
  }
  const input = {...files,...report(Object.keys(rows)),evidenceCsv:sales(...Object.values(rows).flat())}
  const saved = await write('history.import',input)
  assert.equal(saved.saved,14)
  await worker.restart()
  const again = await preview(input)
  assert.ok(again.months.every(row => row.status === 'already_saved'))
  assert.deepEqual([again.totals.pendingReceipts,again.totals.receivedMicros],[true,924999999])
  const feb = named(await list('2031-02'))
  assert.deepEqual(bounds(feb.on),[-25000001,null,null,null,null])
  assert.deepEqual(bounds(feb.other),[0,0,9,0,0])
  assert.match(await page('/app?ads&from=2031-02&to=2031-02'),/-\$25\.00 counted so far/)
  const all = named(await list('2031-02','2031-03'))
  assert.deepEqual(bounds(all.on),[474999999,null,null,null,null])
  assert.deepEqual(bounds(all.other),[usd(150),0.75,9,0.75,0.75])
  const unnamed = named(await list('2031-04'))
  assert.equal(unnamed.yard.nameNoAd.receivedMicros,null)
  assert.deepEqual(bounds(unnamed.other),[usd(150),null,null,null,null])
  assert.deepEqual(bounds(unnamed.on),[null,null,null,null,null])
  const referral = named(await list('2031-05'))
  assert.equal(referral.yard.noAdBrought.receivedMicros,null)
  assert.deepEqual(bounds(referral.other),[usd(150),1.5,9,1.5,1.5])
  const june = await preview({...report(['2031-06']),evidenceCsv:sales(...rows['2031-06'])})
  assert.deepEqual([june.totals.pendingReceipts,june.totals.receivedMicros,june.months[0].received[0].withCampaignMicros],[true,null,null])
  assert.equal((await list('2031-06')).months[0].receivedMicros,null)
  // A month with no sales rows of its own cannot supply the missing zero.
  const empty = await preview({...report(['2031-06','2031-07']),evidenceCsv:sales(...rows['2031-06'])})
  assert.deepEqual([empty.totals.pendingReceipts,empty.totals.receivedMicros],[true,null])
  const cells = async month => {
    const {on,matched,coverage} = await exported(worker,saved.months.find(m => m.month === month).id)
    return [on,matched,coverage]
  }
  assert.deepEqual(await cells('2031-02'),[['-25000001',''],'-25000001',''])
  assert.deepEqual(await cells('2031-06'),[['',''],'',''])
  for (const month of ['2031-07','2031-08']) {
    const record = await list(month)
    assert.deepEqual(bounds(named(record).on),[0,null,null,null,null])
    assert.equal(record.months[0].receivedMicros,0)
    assert.deepEqual(await cells(month),[['0',''],'0',''])
  }
  const cad = named(await list('2031-09')).on
  assert.deepEqual(bounds(cad),[null,null,null,null,null])
  assert.deepEqual(cad.otherReceived,[{currency:'CAD',micros:usd(300)}])
  const zeros = named(await list('2031-10'))
  assert.equal(zeros.yard.nameNoAd.receivedMicros,0)
  assert.deepEqual(bounds(zeros.other),[0,null,null,null,null])
  const mixed = named(await list('2031-11')).on
  assert.deepEqual(bounds(mixed),[0,null,null,null,null])
  assert.deepEqual(mixed.otherReceived,[{currency:'CAD',micros:usd(10)}])
  assert.deepEqual(await cells('2031-11'),[['0',''],'0',''])
  // The same zero without a gap stays counted, but it is no return while the customers paid in another currency.
  const elsewhere = named(await list('2032-03')).on
  assert.deepEqual(bounds(elsewhere),[0,null,null,0,null])
  assert.deepEqual((await cells('2032-03'))[0],['0',''])
  assert.match(await page('/app?id='+saved.months.find(m => m.month === '2032-03').id+'&step=4'),/Tables \$500\.00 — 2 \$250\.00 2 \$900\.00 \$0\.00 — /)
  // A separate unpaid order establishes a balance, but only an actual receipt establishes a counted zero.
  const order = named(await list('2031-12','2032-01')).on
  assert.deepEqual(bounds(order),[null,null,null,null,null])
  assert.deepEqual([order.owedMicros,order.owedInDoubt],[usd(900),true])
  assert.deepEqual(bounds(named(await list('2031-12','2032-02')).on),[0,null,null,null,null])
})

test('a later inquiry names the ad that ended, and two links to its missing receipt leave one figure open',async t => {
  const {write,list} = await office(t)
  const march = '2032-03', missing = paid(march,1,showroom,'P1','',{paid:''})
  const secondLink = ['','O'+march+'1',march+'P1','','',account,'','','','','','','USD']
  const elsewhere = paid(march,3,tables,'P3','',{paid:''}).toSpliced(5,1,'1234567890')
  const input = {...files,evidenceCsv:sales(missing,secondLink,paid(march,2,tables,'P2',630.25),elsewhere)}
  assert.equal((await write('history.import',input)).saved,2)
  const result = await list('2032-02',march), {on,other} = named(result)
  assert.equal(result.months[1].withheld,1)
  assert.deepEqual([other.months,other.won,other.nameNoAd.inDoubt],[['2032-02'],1,1])
  assert.deepEqual(bounds(other),[null,null,null,null,null])
  assert.deepEqual([on.receivedMicros,on.returnAtLeast,on.returnAtMost,on.nameNoAd.inDoubt],[usd(630.25),1,1,0])
})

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
