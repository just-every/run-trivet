// What the door hands out when an approved report is collected again: every row with its present figures, or a refusal.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { namedAnswer } from '../src/modules/agent-door/fixed-read.ts'
import { heldReport } from '../src/trivet/held-read.ts'

const ctx = {approvers:['owner']}, tool = {outputSchema:{type:'object'}}
async function collect(approved,now) {
  const [then,fresh] = [await heldReport(ctx,'report',approved),await heldReport(ctx,'report',now)]
  return namedAnswer(tool,{result:fresh},{result:then})
}
const row = (source,campaign,visits,amount) => ({source,campaign,visits,spent:amount ? [{currency:'USD',amount}] : null})
const week = (from,to,micros) => ({from,to,money:[{currency:'USD',spendMicros:micros}]})
const plain = value => JSON.parse(JSON.stringify(value,(key,item) => key === 'id' || key === 'approvedRows' ? undefined : item))
async function whole(approved,now) {
  const {result,notice} = await collect(approved,now)
  assert.deepEqual(plain(result.result),now)
  assert.equal(notice,undefined)
}
const refused = (approved,now) => assert.rejects(collect(approved,now),{code:'approval_evidence_changed'})

test('new figures and another order of the rows are the same report',async () => {
  await whole({asOf:'1',lines:[row('m','a',9,'1.00'),row('m','b',8,'2.00')]},{asOf:'2',lines:[row('m','b',12,'2.50'),row('m','a',9,'1.00')]})
  await whole({asOf:'1',weeks:[week('2027-03-01','2027-03-08',1)]},{asOf:'2',weeks:[week('2027-03-01','2027-03-08',2)]})
})

test('labels that read the same when joined stay two rows',async () => {
  const lines = [row('a','b/c',9,'1.00'),row('a/b','c',8,null)]
  await whole({asOf:'1',lines},{asOf:'2',lines})
})

test('a row that is added, gone or under another row, and a figure where there was none, need a new yes',async () => {
  const [a,b] = [row('m','a',9,'1.00'),row('m','b',8,'2.00')]
  await refused({lines:[a]},{lines:[a,b]})
  await refused({lines:[a,b]},{lines:[a]})
  await refused({lines:[{...a,weeks:[week('1','2',1)]},{...b,weeks:[week('2','3',1)]}]},{lines:[{...a,weeks:[week('2','3',1)]},{...b,weeks:[week('1','2',1)]}]})
  await refused({lines:[row('m','a',9,null)]},{lines:[a]})
  await refused({gaps:['one']},{gaps:['two']})
})
