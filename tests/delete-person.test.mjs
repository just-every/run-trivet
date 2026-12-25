// Deleting one customer takes everything of theirs and nothing of anybody else, however the sheet writes its numbers.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import { account, february, files, office, sheet, tables, usd } from './office.mjs'

const wrote = (contact,deal,more = {}) => ({'Contact ID':contact,'Deal ID':deal,'Campaign ID':tables,'Account ID':account,'Interaction date':'2032-02-10','Qualified date':'2032-02-12','Won date':'2032-02-20',Booked:'100',Currency:'USD',...more})
const paid = (deal,receipt,amount,more = {}) => ({'Deal ID':deal,'Receipt ID':receipt,'Account ID':account,'Payment date':'2032-03-20',Amount:String(amount),Currency:'USD',...more})
const neighbour = [wrote('C3','O3'),paid('O3','R3',50)]

async function saved(t, rows, ...more) {
  const place = await office(t)
  assert.equal((await place.write('history.import',{...files,evidenceCsv:sheet(rows,...more)})).code,undefined)
  return {...place,received:async () => (await place.list('2032-02')).months[0].receivedMicros,
    async delete(...person) { const gone = await place.write('person.delete',{person}); assert.equal(gone.left?.none,true,JSON.stringify(gone)); return gone },
    named:async (rows,...more) => (await place.preview({evidenceCsv:sheet(rows,...more)})).deletedPeople?.rows}
}

test('the payments go with the customer when they are linked by another heading, a receipt or a contact in other letters',async t => {
  const other = await saved(t,[wrote('C1','',{'Associated Deal ID':'O1'}),paid('O1','R1',870),...neighbour],'Associated Deal ID')
  await other.delete('C1')
  assert.equal(await other.received(),usd(50))
  assert.deepEqual(await other.named([paid('','R9',5,{'Deal Record ID':'O1'}),...neighbour],'Deal Record ID'),[2])

  const chain = await saved(t,[wrote('C1','O1',{Name:'Anna Blum'}),paid('O1','R1',870),paid('','R1',870),wrote('c1','O2',{'Interaction date':'2032-03-02','Qualified date':'','Won date':''}),...neighbour],'Name')
  const gone = await chain.delete('Anna Blum')
  assert.equal(gone.deleted.comparisons.reduce((sum,row) => sum+row.salesRows,0),4)
  // The same person under a new contact ID, and a payment of the new job that has no name in it.
  assert.deepEqual(await chain.named([wrote('C77','O7',{Name:'Anna Blum'}),paid('O7','R8',5),...neighbour],'Name'),[2,3])
})

test('a number that means something else for another customer deletes nothing of theirs',async t => {
  const rows = [wrote('12','O1',{'Receipt ID':'1','Payment date':'2032-02-21',Amount:'100',Employees:'3'}),wrote('57','O3',{Employees:'12'}),paid('O3','1',50),paid('O3','2',60),
    // This payment names no contact, and the 12 beside it is not one.
    paid('O3','4',70,{Employees:'12'})]
  const place = await saved(t,rows,'Employees'), gone = await place.delete('12')
  assert.equal(gone.deleted.comparisons[0].salesRows,1)
  assert.equal(await place.received(),usd(180))
  assert.equal(await place.named(rows.slice(1),'Employees'),undefined)
})

test('a stored answer goes too when the contact has a number of two digits',async t => {
  const place = await office(t), {accountCsv:_control,source:_source,...month} = files
  await place.write('decision.record',{...month,historyCsv:february.historyCsv,evidenceCsv:sheet([wrote('12','O1'),paid('O1','R1',10),...neighbour]),month:'2032-02',controlMicros:usd(400)})
  const holds = async () => (await (await place.worker.database()).prepare("SELECT count(*) AS n FROM agent_door_calls WHERE instr(outcome,'\"12\"')>0").first()).n
  assert.equal(await holds(),1)
  const gone = await place.write('person.delete',{person:['12']})
  assert.deepEqual([gone.left?.none,gone.deleted.storedAnswers,await holds()],[true,1,0])
})

test('an installation that deleted somebody earlier learns the job numbers from a copy that still holds them',async t => {
  const rows = [wrote('C1','O1'),paid('O1','R1',870),...neighbour], place = await saved(t,rows), {deletions} = await place.delete('C1')
  // What an earlier version kept of this deletion: the contact ID and nothing of the job.
  const db = await place.worker.database(), contact = createHash('sha256').update('trivet.person\0c1').digest('hex'), only = deletions.find(entry => entry.startsWith(contact))
  await db.prepare("DELETE FROM rer_erasure_operations WHERE entity='trivet.person' AND subject IS NOT NULL AND subject<>?").bind(contact).run()
  const payment = [paid('O1','R1',870),...neighbour]
  assert.equal(await place.named(payment),undefined)
  const older = await saved(t,rows), learned = await older.write('person.delete',{deletions:[only]})
  assert.equal(learned.left?.none,true)
  assert.equal((await place.write('person.delete',{deletions:learned.deletions})).left?.none,true)
  assert.deepEqual(await place.named(payment),[2])
})

test('after a deletion the agent still reads its events, its work and its approvals, also where an earlier version deleted somebody',async t => {
  const {write,worker} = await office(t), db = await worker.database(), rows = async sql => (await db.prepare(sql).all()).results
  await worker.policy(false,heldPolicy())
  const listed = after => worker.call('events:read','events.list',{limit:200,...(after ? {after} : {})})
  const about = approval => rows(`SELECT id,event FROM agent_door_events WHERE event LIKE '%/approvals/${approval}%' ORDER BY sequence`)
  const page = async path => { const answer = await worker.owner(path); return {status:answer.status,text:(await answer.text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')} }
  const approved = async call => {
    const {approval} = await call, path = '/agents/api/approvals/'+approval.id, {approval:{revision,summary_sha256}} = await (await worker.owner(path)).json()
    const answer = await (await worker.owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    assert.equal(answer.approval.state,'executed',JSON.stringify(answer))
    return approval.id
  }
  const month = {...files,evidenceCsv:sheet([wrote('C1','O1'),paid('O1','R1',870),...neighbour])}
  const forget = {person:['C1'],idempotency_key:'forget'}
  const imported = await approved(write('history.import',month))
  const budget = await approved(worker.call('budgets:write','budget.save',{idempotency_key:'may',proposal:{month:'2032-05',newSpendMicros:0,currency:'USD',rationale:'As in April.'}}))
  const theirs = await about(imported), living = await about(budget), before = await listed()
  assert.deepEqual([theirs.length,living.length],[2,2])
  const deletion = await approved(worker.call('decisions:write','person.delete',forget)), own = await about(deletion)

  const check = async () => {
    const {events} = await listed(), gone = new Set(theirs.map(row => row.id))
    assert.deepEqual(events?.map(event => event.id),[...before.events.map(event => event.id).filter(id => !gone.has(id)),...own.map(row => row.id)])
    // An agent goes on from the last event it knew, also if that one is gone.
    assert.deepEqual((await listed(theirs[1].id)).events.map(event => event.id),[...living,...own].map(row => row.id))
    assert.deepEqual(await about(budget),living)
  }
  await check()
  const agents = await page('/agents')
  assert.equal(agents.status,200)
  assert.match(agents.text,/Import past months from another tool Erased record/)
  assert.match((await page('/agents/approvals/'+imported)).text,/Record erased/)
  const {rows:audit} = await (await worker.owner('/agents/api/audit')).json(), work = audit.filter(row => row.tool === 'trivet.history.import')
  assert.deepEqual(work.map(row => [row.outcome,!!row.tombstone]),[['held',true],['executed',true]])
  for (const {approval} of audit) if (approval) assert.ok(approval.by.length && approval.by.every(Boolean))
  // The same deletion sent again only answers.
  const again = await worker.call('decisions:write','person.delete',forget)
  assert.deepEqual([again.left?.none,again.deleted.storedAnswers],[true,1])

  // What an earlier version left: the approval is erased and its events stand as they were. The migration writes what a deletion writes.
  const erased = await rows('SELECT * FROM agent_door_events ORDER BY sequence'), migrate = async () => {
    for (const statement of splitSqlStatements(await readFile('migrations/core/0037_erased_events.sql','utf8'))) await db.prepare(statement).run()
  }
  for (const {id,event} of theirs) await db.prepare('UPDATE agent_door_events SET uri=?,event=? WHERE id=?').bind(JSON.parse(event).uri,event,id).run()
  assert.equal((await listed()).code,'execution_failed')
  for (let time = 0; time < 2; time++) {
    await migrate()
    assert.deepEqual(await rows('SELECT * FROM agent_door_events ORDER BY sequence'),erased)
  }
  await check()
})
