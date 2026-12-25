// Deleting one customer takes everything of theirs and nothing of anybody else, however the sheet writes its numbers.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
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
