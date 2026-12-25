// Orders that no single month can credit to their ad: the ad had ended, the money came in another currency, or nobody asked.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, columns, files, head, office, sales, showroom, tables, usd } from './office.mjs'

// The showroom ad ends with January. The tables ad goes on.
const last = {'2032-01':'31','2032-02':'29','2032-03':'31'}, ran = {...files,
  historyCsv:[head,`Showroom,not_delivering,${showroom},,900,20,300.00,2032-01-01,2032-01-31`,...Object.entries(last).map(([month,day]) => `Tables,active,${tables},,900,20,200.00,${month}-01,${month}-${day}`)].join('\n'),
  accountCsv:['Account name,Account ID,Amount spent (USD),Reporting starts,Reporting ends',...Object.entries(last).map(([month,day]) => `Tables,${account},${month === '2032-01' ? 500 : 200}.00,${month}-01,${month}-${day}`)].join('\n')}
const order = (n,ad,day,booked,paid,currency = 'USD') => ['C'+n,'O'+n,'P'+n,'',ad,account,day,day,day,day,String(booked),String(paid),currency]
const rows = [order(1,showroom,'2032-02-10',900,600),order(2,tables,'2032-03-10',5000,5000,'CAD'),order(3,'NONE','2032-01-12',100,100),
  // One row says that no ad brought this customer and another names one, so nobody knows.
  order(4,'none','2032-03-12',300,300),['C4','','','',tables,account,'2032-03-12','','','','','','']]

test('an order goes to its ad after the ad has ended, and money in another currency is named and not lost',async t => {
  const {worker,write,list,page} = await office(t)
  assert.equal((await write('history.import',{...ran,evidenceCsv:sales(...rows),notes:'First files.'})).saved,3)
  const {byAd:[yard],months:[january,february]} = await list('2032-01','2032-03'), [old,on] = ['Showroom','Tables'].map(name => yard.ads.find(ad => ad.name === name))
  assert.deepEqual([old.months,old.won,old.receivedMicros,old.owedMicros,old.returnOnSpend,old.returnOncePaid],[['2032-01'],1,usd(600),usd(300),2,3])
  assert.deepEqual([on.won,on.receivedMicros,on.returnOnSpend,on.returnAtMost,on.otherReceived],[1,null,null,null,[{currency:'CAD',micros:usd(5000)}]])
  assert.match(on.says,/^At least\. .*also paid CA\$5,000\.00, which is not in the return/)
  assert.deepEqual([yard.noAdBrought.receivedMicros,yard.nameNoAd.won,yard.nameNoAd.receivedMicros],[usd(100),1,usd(300)])
  assert.match(yard.says,/^1 order and \$300\.00 name no ad\. .*do not show which ad paid back most.*another currency/)
  assert.match(await page('/app?ads'),/Tables 3 months\.[^×]+ — and CA\$5,000\.00 — —/)
  // The month itself has no row for the ad. Asked for that month alone, the answer names the ad instead of calling the order nameless.
  assert.equal(february.uncreditedByCampaign[0].campaign,showroom)
  assert.match((await list('2032-02')).byAd[0].says,new RegExp(`names ${showroom}, which has no spend here`))
  // Nothing in January is unresolved, on the page and in the file.
  assert.match(await page('/app?id='+january.id+'&step=3'),/No unresolved totals[^$]+\$100\.00 net · 1 qualified · 1 won · \$100\.00 booked\. These customers came without an ad/)
  const file = await (await worker.owner('/app?id='+january.id+'&csv')).text()
  assert.match(file,/"no_ad_outcomes".*,1,,,1,100000000,,,100000000/)
  assert.doesNotMatch(file,/Resolving campaign links/)

  // Notes are those of the newest import, also after somebody decided on a month of the first one.
  const later = [...rows,order(5,tables,'2032-03-20',400,400)]
  assert.equal((await write('history.import',{...ran,evidenceCsv:sales(...later),notes:'Second files.',update:true})).updated,1)
  const decided = await write('decision.record',{...Object.fromEntries(['account','currency','timeZone','extracted','asOf','qualification','windowDays'].map(key => [key,files[key]])),month:'2032-01',controlMicros:usd(500),
    historyCsv:ran.historyCsv.split('\n').slice(0,3).join('\n'),evidenceCsv:sales(rows[2]),review:{calls:[showroom,tables].map(campaign => ({campaign,choice:'Retain'})),reasons:'As agreed.',revisit:'2032-05-01',supersedes:january.id}})
  assert.equal(decided.code,undefined,JSON.stringify(decided))
  assert.match(await page('/app?ads'),/Noted with the files: Second files\./)
  assert.match((await write('history.import',{...ran,evidenceCsv:sales(...later),notes:'Third files.',update:true})).notesNotSaved,/not saved/)

  // A sheet without a column for money received cannot say what came in or what is still owed.
  const cut = columns.flatMap((name,i) => ['Receipt ID','Payment date','Amount'].includes(name) ? [] : [i])
  const bare = sales(...later).split('\r\n').map(line => { const cells = line.split(','); return cells.length > 1 ? cut.map(i => cells[i]).join(',') : line }).join('\r\n')
  assert.equal((await write('history.import',{...ran,evidenceCsv:bare,update:true})).code,undefined)
  const unpaid = (await list('2032-02','2032-03')).byAd[0]
  assert.deepEqual(unpaid.ads.map(ad => [ad.won,ad.receivedMicros,ad.owedMicros,ad.returnOnSpend,ad.returnAtMost]),[[2,null,null,null,null]])
  assert.match(unpaid.says,/without payments cannot show what an ad paid back/)
})
