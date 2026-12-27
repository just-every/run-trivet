// What a person saves in the browser and what an agent sends each week meet in one month. It has one version that counts.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { campaignWorker } from './campaign-worker.mjs'
import { month } from './month.mjs'
import { balance, columns, controls, deposit, february, files, history, lost, office, pays, sales, showroom, tables, usd } from './office.mjs'
import { writeRows } from '../src/trivet/csv.ts'

const other = sales(pays('O1-deposit','2032-02-21',500),balance,lost)
const calls = {choice0:'Retain',choice1:'Pause',reasons:'Tables sells.',revisit:'2032-05-01'}

async function post(client,path,fields) {
  const form = new FormData()
  for (const [name,value] of Object.entries(fields)) form.set(name,value)
  const body = new Response(form)
  return client(path,{method:'POST',type:body.headers.get('content-type'),body:await body.text()})
}

async function save(client,path,fields) {
  const response = await post(client,path,fields)
  assert.equal(response.status,303)
  const id = new URL(response.headers.get('location'),'https://trivet.invalid').searchParams.get('id')
  assert.ok(id)
  return id
}

test('a returning reviewer cannot undo a refund correction by saving an old decision',async t => {
  // Even the save times tie. Both offers cost $20. Correcting the refund changes which one kept more.
  const {owner,operator,database,call,restart} = await campaignWorker(t,undefined,'2026-01-02T04:00:00Z')
  await (await database()).prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('second','second@example.invalid','Second','admin','active',1)").run()
  const second = await operator('second')
  const offers = {...month,controlMicros:usd(40),
    historyCsv:[month.historyCsv.split('\n')[0],'321,Willow,20,10,100,1','455,Linden,20,10,100,1'].join('\n'),
    evidenceCsv:sales(
      ['C1','D1','P1','G1','321',month.account,'2025-04-02','2025-04-06','2025-04-10','2025-04-11','70','70','USD'],
      ['C1','D1','R1','G1','321',month.account,'2025-04-02','2025-04-06','2025-04-10','2025-05-05','70','-20','USD'],
      ['C2','D2','P2','G2','455',month.account,'2025-04-12','2025-04-16','2025-04-20','2025-04-21','40','40','USD'])}
  const {controlMicros,historyCsv,evidenceCsv,...period} = offers
  const form = {...period,control:controlMicros/1e6,historyCsvText:historyCsv,evidenceCsvText:evidenceCsv}
  const path = id => '/app?id='+id
  const list = args => call('decisions:read','decision.list',args)
  const detail = decisionId => list({cursor:'reviews',decisionId})
  const counted = async (id,willow,best) => {
    const {months,byAd} = await list({from:period.month,to:period.month})
    const here = months.filter(row => row.account===period.account)
    assert.deepEqual(here.map(row => [row.id,row.asOf,...row.campaigns.map(c => c.receivedMicros)]),[[id,period.asOf,usd(willow),usd(40)]])
    const {ads} = byAd.find(row => row.account===period.account)
    assert.deepEqual([ads[0].name,ads[0].returnOnSpend,ads[0].spendMicros+ads[1].spendMicros],[best,Math.max(willow,40)/20,usd(40)])
  }
  const first = await save(owner,'/app',form)
  const old = {choice0:'Retain',choice1:'Pause',reasons:'Willow kept $50.',revisit:'2025-09-01'}
  assert.match(await (await owner(path(first)+'&edit')).text(),/\$50\.00/)
  assert.match(await (await second(path(first)+'&revise')).text(),/70,-20,USD/)
  await counted(first,50,'Willow')
  const originalCsv = await (await owner(path(first)+'&csv')).text()
  const corrected = await save(second,path(first)+'&revise',{...form,evidenceCsvText:evidenceCsv.replace('70,-20','70,-35')})
  await counted(corrected,35,'Linden')

  // More recent work on another account or month must neither divert the reader nor block a current edit.
  const elsewhere = await save(second,'/app',{...form,account:'1234567890',evidenceCsvText:evidenceCsv.replaceAll(period.account,'1234567890')})
  const march = await save(second,'/app',{...form,month:'2025-03',evidenceCsvText:evidenceCsv.replaceAll('2025-04-','2025-03-')})
  const events = async () => (await database()).prepare("SELECT count(*) FROM agent_door_events WHERE id LIKE 'trivet-record-%'").first('count(*)')
  const before = await list({}), recorded = await events()
  assert.equal(recorded,4)
  assert.equal(before.decisions.find(d => d.account===period.account && d.month===period.month && !d.replaced).id,corrected)
  for (const id of [elsewhere,march]) {
    const response = await post(owner,path(id)+'&revise',form)
    assert.equal(response.status,422)
    assert.match(await response.text(),/Choose New comparison/)
  }
  for (const [action,fields] of [['action=decision',old],['action=remove',{row:3}],['revise',form]]) {
    const response = await post(owner,path(first)+'&'+action,fields)
    assert.equal(response.status,409,action)
    const html = await response.text()
    assert.match(html,/Nothing was saved/)
    assert.ok(html.includes('href="'+path(corrected)+'"'))
  }
  const review = {calls:[{campaign:'321',choice:'Retain'},{campaign:'455',choice:'Pause'}],reasons:old.reasons,revisit:old.revisit,supersedes:first}
  const stale = await call('decisions:write','decision.record',{...offers,review,idempotency_key:'old-review'})
  assert.equal(stale.code,'revision_conflict')
  assert.deepEqual(await list({recordKey:'old-review'}),{committed:false})
  await restart()
  assert.deepEqual(await list({}),before)
  assert.equal(await events(),recorded)
  await counted(corrected,35,'Linden')
  const change = await detail(corrected)
  assert.deepEqual([change.before.id,change.before.supersededBy,change.changes.campaigns[0].matchedNetMicros],[first,corrected,usd(-15)])
  for (const route of ['&edit','&revise','&step=3&row=3']) {
    const page = await (await owner(path(first)+route)).text()
    assert.ok(page.includes('href="'+path(corrected)+'">Open current comparison'))
    assert.doesNotMatch(page,/Save decision|Reconcile and save|Edit sales evidence|Remove from new revision/)
    assert.match(page,/Restore this revision/)
  }
  const current = await (await owner(path(corrected)+'&edit')).text()
  assert.match(current,/<h1>[^<]*Linden/)
  assert.match(current,/\$35\.00/)
  const fresh = {choice0:'Pause',choice1:'Retain',reasons:'Linden kept $40 against $35 for Willow.',revisit:old.revisit}
  const decided = await save(owner,path(corrected)+'&action=decision',fresh)
  assert.equal((await detail(decided)).before.id,corrected)
  await counted(decided,35,'Linden')
  const back = await save(owner,path(first)+'&action=restore',{})
  assert.notEqual(back,first)
  assert.equal((await detail(back)).before.id,decided)
  await counted(back,50,'Willow')
  const again = await save(owner,path(decided)+'&action=restore',{})
  await restart()
  await counted(again,35,'Linden')
  assert.deepEqual((await detail(again)).after.campaigns.map(c => c.choice),['Pause','Retain'])
  assert.equal(await (await owner(path(first)+'&csv')).text(),originalCsv)
  for (const id of [elsewhere,march]) assert.equal((await detail(id)).after.supersededBy,null)

  // An unchanged review can be saved. Even with identical figures a second submission cannot silently replace it.
  const two = await Promise.all([owner,second].map(reader => post(reader,path(again)+'&action=decision',fresh)))
  assert.deepEqual(two.map(r => r.status).sort(),[303,409])
  const last = (await detail(again)).after.supersededBy
  await counted(last,35,'Linden')
  assert.equal(await events(),recorded+4)
})

test('a new independent comparison changes which save the browser can edit',async t => {
  const {owner,call} = await campaignWorker(t)
  const record = (evidenceCsv,idempotency_key) => call('decisions:write','decision.record',{...month,evidenceCsv,idempotency_key})
  const first = await record(month.evidenceCsv,'first')
  const edit = '/app?id='+first.id+'&action=decision'
  assert.match(await (await owner('/app?id='+first.id+'&edit')).text(),/Save decision/)
  const latest = await record(month.evidenceCsv.replace('620,-20','620,-35'),'independent')
  const conflict = await post(owner,edit,{...calls,reasons:'The original comparison shows $800.'})
  assert.equal(conflict.status,409)
  assert.ok((await conflict.text()).includes('href="/app?id='+latest.id+'"'))
  const list = await call('decisions:read','decision.list',{})
  assert.deepEqual(list.decisions.filter(d => !d.replaced).map(d => d.id),[latest.id,first.id])
  const {byAd} = await call('decisions:read','decision.list',{from:month.month,to:month.month})
  assert.equal(byAd[0].ads.find(ad => ad.campaign==='321').receivedMicros,usd(785))
})

test('a decision, a restored version and a new upload in the browser take the place of the month they were made from',async t => {
  const {worker,write,preview,list,send} = await office(t), counted = async () => (await list('2032-02')).months.map(month => [month.id,month.receivedMicros])
  const first = await write('history.import',{...files,...february}), imported = first.months[0].id
  const decided = await send(`/app?id=${imported}&action=decision`,calls)
  assert.deepEqual(await counted(),[[decided,usd(580)]])
  const {byAd} = await list('2032-02')
  assert.equal(byAd[0].ads.reduce((sum,ad) => sum+ad.spendMicros,0),usd(400))
  const out = await worker.call('decisions:read','history.export',{from:'2032-02',to:'2032-02'})
  assert.deepEqual([out.files.length,out.decisions.length],[1,1])
  assert.deepEqual((await worker.call('decisions:read','decision.list',{cursor:'reviews',asOf:'2032-04-14',status:'imported'})).decisions,[])

  // An earlier Trivet saved such a decision without naming what it replaces. The month still counts once.
  const db = await worker.database()
  await db.prepare("UPDATE trivet_decisions SET snapshot=json_remove(snapshot,'$.revision') WHERE id=?").bind(decided).run()
  assert.deepEqual(await counted(),[[decided,usd(580)]])
  assert.equal((await post(worker.owner,`/app?id=${imported}&action=decision`,calls)).status,409)
  const {accountCsv:_control,source:_source,...input} = {...files,...february}
  const review = {supersedes:imported,reasons:calls.reasons,revisit:calls.revisit,calls:[tables,showroom].map(campaign => ({campaign,choice:'Retain'}))}
  assert.equal((await write('decision.record',{...input,month:'2032-02',controlMicros:usd(400),review})).code,'revision_conflict')
  // A double click saves twice at once.
  const twice = await Promise.all([1,2].map(() => send(`/app?id=${decided}&action=restore`,{})))
  const [[last,received],...more] = await counted()
  assert.deepEqual([twice.includes(last),twice.every(Boolean),received,more],[true,true,usd(580),[]])

  // The owner can go back to a version from before an ad was added.
  const tablesOnly = {accountCsv:february.accountCsv.replace('400.00','310.25'),historyCsv:history.slice(0,2).join('\n')}
  const place = await office(t), small = await place.write('history.import',{...files,...tablesOnly}), larger = await place.write('history.import',{...files,...february,update:true})
  assert.equal(larger.updated,1,JSON.stringify(larger))
  const back = await place.send(`/app?id=${small.months[0].id}&action=restore`,{})
  assert.deepEqual((await place.list('2032-02')).months.map(month => [month.id,month.spendMicros]),[[back,usd(310.25)]])
  assert.equal((await preview({...february})).months[0].status,'already_saved')
})

test('an import that was replaced before the decision is news again when it comes back',async t => {
  const {write} = await office(t), {accountCsv:_control,source:_source,...month} = {...files,...february,evidenceCsv:other}
  await write('history.import',{...files,...february})
  const second = await write('history.import',{...files,...february,evidenceCsv:other,update:true})
  const review = {supersedes:second.months[0].id,revisit:'2032-05-03',reasons:'Tables sells.',calls:[tables,showroom].map(campaign => ({campaign,choice:'Retain'}))}
  assert.ok((await write('decision.record',{...month,month:'2032-02',controlMicros:usd(400),review})).id)
  const same = await write('history.import',{...files,...february,evidenceCsv:other,update:true})
  assert.equal(same.months[0].status,'already_saved')
  const first = await write('history.import',{...files,...february,update:true})
  assert.deepEqual([first.months[0].status,first.months[0].was.received[0].micros,first.months[0].received[0].micros,first.decidedMonths.months],['differs',usd(500),usd(580),['2032-02']])
})

test('only what changes a figure or a row makes a new version, and older files never replace newer ones',async t => {
  const {write,preview,day} = await office(t), status = async change => (await preview(change)).months.map(month => month.status)
  await write('history.import',files)
  const decimals = sales(pays('O1-deposit','2032-02-21','580.00'),balance,lost), named = decimals.replaceAll('1048837261940277','act_1048837261940277')
  for (const evidenceCsv of [decimals,named]) assert.deepEqual(await status({evidenceCsv}),['already_saved','already_saved'])
  // Trivet keeps the columns it does not read, so what stands in them is news too.
  const noted = [[...columns,'Came in by'],...[deposit,balance,lost].map(row => [...row,'phone'])]
  assert.deepEqual(await status({evidenceCsv:writeRows(noted)}),['differs','already_saved'])

  // A payment without a receipt number falls due. It cannot be counted, and the month says so.
  const nameless = {...files,evidenceCsv:sales(deposit,pays('','2032-04-20',870),lost),update:true}
  await write('history.import',nameless)
  await day('2032-04-28')
  const due = await write('history.import',{...nameless,extracted:'2032-04-28',asOf:'2032-04-28'})
  assert.deepEqual([due.updated,due.months[0].withheld.map(item => item.rows)],[1,[[3]]])
  const older = await write('history.import',{...files,accountCsv:controls.join('\n'),evidenceCsv:other,update:true})
  assert.deepEqual([older.updated,older.months[0].status,older.months[0].savedAsOf,older.newerMonths.months],[0,'differs','2032-04-28',['2032-02']])
})
