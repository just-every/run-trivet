// Saved months, a deleted customer and a budget draft across the update from the published 0.1.40, the way back and the return, on one store.
//   TRIVET_PARENT_40=/path/to/0.1.40/dist/server node --experimental-strip-types --test tests/release-40-return.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import { writeRows } from '../src/trivet/csv.ts'
import { account, february, files, office, sheet, tables, usd } from './office.mjs'

const wrote = (contact,deal,campaign,booked) => ({'Contact ID':contact,'Deal ID':deal,'Campaign ID':campaign,'Account ID':account,'Interaction date':'2032-02-10','Qualified date':'2032-02-12','Won date':'2032-02-20',Booked:String(booked),Currency:'USD'})
const paid = (deal,receipt,amount) => ({'Deal ID':deal,'Receipt ID':receipt,'Account ID':account,'Payment date':'2032-03-20',Amount:String(amount),Currency:'USD'})
const buyer = [wrote('C1','O1',tables,1000),paid('O1','R1',400)], friend = ad => [wrote('C3','O3',ad,300),paid('O3','R3',300)]
const early = [wrote('C4','O4',tables,70),paid('O4','R4',70)], late = [wrote('C5','O5',tables,50),paid('O5','R5',50)]
const migrations = spec.migrations.slice(0,36), added = spec.migrations.slice(36)
async function migrate({database}) { const db = await database(); for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s))) }
/** Somebody who asked in two months. 0.1.40 counted no inquiry of theirs at all. */
const twice = ['2032-02-05','2032-03-05'].map(day => ({'Contact ID':'C6','Campaign ID':tables,'Account ID':account,'Interaction date':day,'Qualified date':day}))

test('a month that 0.1.40 saved with "none" is brought up to date, and one without payments never shows zero',async t => {
  const {write,list,worker} = await office(t,{server:process.env.TRIVET_PARENT_40,migrations})
  const evidenceCsv = sheet([...buyer,...friend('none')]), february = async () => (await list('2032-02')).months[0]
  assert.equal((await write('history.import',{...files,evidenceCsv})).saved,2)
  await migrate(worker)
  await worker.restart()
  assert.equal((await february()).noAdBrought,undefined)
  const db = await worker.database()
  const stored = async id=>(await db.prepare('SELECT snapshot FROM trivet_decisions WHERE id=?').bind(id).first()).snapshot
  const read = async month=>(await list(month)).months[0].id
  const march = await read('2032-03')
  const first = await stored(march)
  const updated = await write('history.import',{...files,evidenceCsv,update:true})
  const second = await stored(await read('2032-03'))
  // The unmatched March campaign now reports an unknown return. Keep the original and its measured spend.
  const campaign = raw => JSON.parse(raw).campaigns[0]
  assert.equal(campaign(first).returnOnSpend,0)
  assert.equal(campaign(second).returnOnSpend,null)
  for (const field of ['cost','net','qualified','won','booked']) assert.equal(campaign(second)[field],campaign(first)[field])
  assert.equal(updated.updated,2)
  assert.equal(first,await stored(march))
  assert.equal(updated.months.length,2)
  assert.ok(updated.months.every(row=>row.status==='updated'&&row.id!==row.supersedes&&row.supersedes))
  assert.notEqual(march,await read('2032-03'))
  assert.equal((await february()).noAdBrought.received[0].micros,usd(300))
  assert.equal((await write('history.import',{...files,evidenceCsv,update:true})).updated,0)

  const other = await office(t,{server:process.env.TRIVET_PARENT_40,migrations})
  const bare = writeRows([['Contact ID','Deal ID','Campaign ID','Account ID','Interaction date','Qualified date','Won date','Booked','Currency'],['C1','O1',tables,account,'2032-02-10','2032-02-12','2032-02-20','1000','USD']])
  assert.equal((await other.write('history.import',{...files,evidenceCsv:bare})).saved,2)
  await migrate(other.worker)
  await other.worker.restart()
  const {byAd:[yard],months:[saved]} = await other.list('2032-02')
  assert.deepEqual([saved.noPayments,...['won','receivedMicros','owedMicros','returnOnSpend'].map(key => yard.ads.find(ad => ad.name === 'Tables')[key])],[true,1,null,null,null])
  assert.match(await other.page('/app?id='+saved.id),/Matched net receipts —/)
})

test('a withheld booking in a 0.1.40 upload cannot make the first known receipt a cash increase',async t => {
  const server = process.env.TRIVET_PARENT_40
  assert.ok(server,'Set TRIVET_PARENT_40 to the built dist/server of 0.1.40')
  const {write,worker,list} = await office(t,{server,migrations})
  const input = {...files,...february,windowDays:30}
  const sale = {...wrote('C1','O1',tables,120),'Won date':''}
  const evidenceCsv = writeRows([Object.keys(sale),Object.values(sale)])
  const first = await write('history.import',{...input,evidenceCsv})
  assert.equal(first.saved,1)
  const uri = 'trivet://decision/'+first.months[0].id
  const reopen = async () => JSON.parse((await worker.rpc('decisions:read','resources/read',{uri})).contents[0].text).report
  const original = await reopen()
  assert.equal(original.evidence.noPayments,undefined)
  await migrate(worker)
  await worker.restart()
  const [saved] = (await list('2032-02')).months
  const next = await write('history.import',{...input,update:true,evidenceCsv:sheet([sale,paid('O1','R1',120)])})
  assert.equal(next.updated,1)
  const {before,after,changes} = await worker.call('decisions:read','decision.list',{cursor:'reviews',decisionId:next.months[0].id})
  const ad = result => result.campaigns.find(row => row.campaign === tables)
  assert.deepEqual([before.id,after.supersedes,before.supersededBy],[first.months[0].id,saved.id,after.id])
  assert.deepEqual([ad(before).matchedNetMicros,ad(after).matchedNetMicros,ad(changes).matchedNetMicros],[null,usd(120),null])
  assert.deepEqual([saved.noPayments,before.noPayments,before.completeCash,after.completeCash],[true,true,false,true])
  assert.deepEqual([before.exceptions,after.exceptions,ad(changes).qualified,ad(changes).spendMicros],[1,1,0,0])
  await worker.restart(server)
  assert.deepEqual(await reopen(),original)
})

test('0.1.40 goes on with what this version saved, and this version with what 0.1.40 saved',async t => {
  const server = process.env.TRIVET_PARENT_40
  assert.ok(server,'Set TRIVET_PARENT_40 to the built dist/server of 0.1.40')
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0036_staged_comparisons.sql',['0037_erased_events.sql','0038_refund_revision.sql']])
  const {worker,write,preview,list,page} = await office(t,{server,migrations})
  const february = async () => (await list('2032-02')).months[0], budgets = async () => (await worker.call('budgets:read','budget.list',{}))
  const named = async rows => (await preview({evidenceCsv:sheet(rows)})).deletedPeople?.rows
  const update = async rows => { const answer = await write('history.import',{...files,evidenceCsv:sheet(rows),update:true}); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }

  // 0.1.40 brings the months in, deletes one customer and saves the limit for April.
  assert.equal((await write('history.import',{...files,evidenceCsv:sheet([...buyer,...friend(''),...early,...late,...twice])})).saved,2)
  assert.equal((await write('person.delete',{person:['C4']})).left?.none,true)
  const outside = {source:'Meta, 13 April',through:'2032-04-13',spentMicros:usd(120),promisedMicros:usd(200),limitMicros:usd(400)}
  assert.equal((await worker.call('budgets:write','budget.save',{idempotency_key:'april',proposal:{month:'2032-04',newSpendMicros:0,currency:'USD',rationale:'As in March.',outside}})).code,undefined)
  const before = await february()
  assert.equal(before.receivedMicros,usd(750))
  // Three requests wait for a yes across the update: to delete a customer, to update months and to save a budget that buys nothing.
  await worker.policy(false,heldPolicy())
  const waits = async call => { const answer = await call; assert.equal(answer.code,'approval_required',JSON.stringify(answer)); return answer.approval.id }
  const waiting = {forget:await waits(write('person.delete',{person:['C3']})),
    update:await waits(write('history.import',{...files,evidenceCsv:sheet([...buyer,paid('O1','R9',5),...friend(''),...late,...twice]),update:true})),
    budget:await waits(worker.call('budgets:write','budget.save',{idempotency_key:'may',proposal:{month:'2032-05',newSpendMicros:0,currency:'USD',rationale:'As in April.',outside:{...outside,through:'2032-04-14',spentMicros:0}}}))}

  // The update. The pages of these requests read differently now, so a yes to the old page closes them, nothing runs and the agent asks again.
  await migrate(worker)
  await worker.restart()
  const answers = {}
  for (const [name,id] of Object.entries(waiting)) {
    const path = '/agents/api/approvals/'+id, {approval:{revision,summary_sha256}} = await (await worker.owner(path)).json()
    const answer = await (await worker.owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    answers[name] = answer.approval.code
  }
  assert.deepEqual(answers,Object.fromEntries(Object.keys(waiting).map(name => [name,'approval_evidence_changed'])))
  await worker.policy()
  const drafts = JSON.stringify(await budgets())
  // Every figure stands as it did, and the new table reads the months that 0.1.40 saved.
  const after = await february()
  assert.deepEqual([after.id,after.receivedMicros,after.qualified,after.spendMicros],[before.id,before.receivedMicros,before.qualified,before.spendMicros])
  assert.match(await page('/app?ads'),/Tables 2 months\. At least\. 1 order and \$300\.00 in its months names? no ad/)
  assert.deepEqual(await named([...buyer,...early]),[4,5])
  // The same files bring a month up to date once if this version reads it otherwise, and never again.
  assert.equal((await update([...buyer,...friend(''),...late,...twice])).updated,2)
  assert.deepEqual([(await february()).qualified,(await february()).receivedMicros],[before.qualified+1,before.receivedMicros])
  assert.equal((await update([...buyer,...friend(''),...late,...twice])).updated,0)
  await update([...buyer,...friend('none'),...late])
  assert.match(await page('/app?ads'),/Came without an ad [^$]+ — 1 1 \$300\.00/)
  const gone = await write('person.delete',{person:['C5']})
  assert.equal(gone.left?.none,true)
  assert.deepEqual(await named([...buyer,paid('O5','R5',50)]),[4])
  const saved = await february()
  assert.equal(saved.receivedMicros,usd(700))

  // The way back. 0.1.40 reads the same months and knows both deleted customers. It calls the friend's money unmatched.
  await worker.restart(server)
  const back = await february()
  assert.deepEqual([back.id,back.receivedMicros,back.qualified],[saved.id,saved.receivedMicros,saved.qualified])
  assert.match(await page('/app?id='+back.id),/February 2032/)
  assert.equal(JSON.stringify(await budgets()),drafts)
  // As before the update, it does not see that a payment line with nothing but a job number is theirs.
  assert.deepEqual(await named([...buyer,...early,...late]),[4,6])
  // It does not know what "none" means, so the cell stays blank there.
  await update([...buyer,paid('O1','R2',600),...friend('')])
  assert.equal((await february()).receivedMicros,usd(1300))

  // The return. The next weekly update says "none" again.
  await worker.restart()
  assert.equal((await february()).receivedMicros,usd(1300))
  await update([...buyer,paid('O1','R2',600),...friend('none')])
  const last = await february()
  assert.deepEqual([last.receivedMicros,last.noAdBrought?.received[0].micros,last.uncredited.won],[usd(1300),usd(300),0])
  assert.deepEqual(await named([...buyer,...early,...late]),[4,5,6,7])
})
