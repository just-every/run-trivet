import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { campaignWorker } from './campaign-worker.mjs'
import { month } from './month.mjs'

test('upgrade populated 0.1.22, isolate the retained Worker, return without replay',async t=>{
  const server = process.env.TRIVET_PARENT_22
  assert.ok(server,'Set TRIVET_PARENT_22 to the retained 0.1.22 dist/server directory')
  const migrations = spec.migrations.slice(0,27)
  assert.equal(migrations.at(-1).name,'0027_campaigns.sql')
  const {policy,rpc,owner,database,restart,call} = await campaignWorker(t,undefined,undefined,false,{}, {server,migrations})
  await policy(false,heldPolicy())
  const record = key => rpc('decisions:write','tools/call',{name:'trivet.decision.record',arguments:{...month,idempotency_key:key}})
  const handle = async key => (await record(key))._meta['com.runeditrun/error'].approval.id
  const approve = async id => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await owner(path)).json()
    return (await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()).approval
  }
  const approved = await handle('approved')
  assert.equal((await approve(approved)).state,'executed')
  const waiting = await handle('waiting')
  const interrupted = await handle('interrupted')
  const snapshot = await rpc('decisions:read','tools/call',{name:'trivet.workspace.snapshot',arguments:{}})
  const review = snapshot._meta['com.runeditrun/review'].id
  const before = await database()
  const reviewRow = db => db.prepare('SELECT rowid,id,state,saved,marked_by,marked_at FROM agent_door_reviews WHERE id=?').bind(review).first()
  const unmarked = await reviewRow(before)
  // Synthetic crash boundary after claiming a hold and before storing its result.
  await before.prepare("UPDATE agent_door_approvals SET state='executing' WHERE id=?").bind(interrupted).run()
  const original = JSON.parse(await before.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(approved).first('result'))
  const deltas = spec.migrations.slice(27)
  assert.deepEqual(deltas.map(m=>m.name),['0028_agent_review_version.sql','0029_agent_saved_authority.sql','0030_google_pauses.sql','0031_campaign_decisions.sql','0032_agent_standing_approvals.sql','0033_orders.sql','0034_business_open.sql','0035_lost_purchases.sql','0036_staged_comparisons.sql','0037_erased_events.sql','0038_refund_revision.sql'])
  for (const {sql} of deltas) await before.batch(splitSqlStatements(sql).map(s=>before.prepare(s)))
  await restart()
  const db = await database()
  assert.deepEqual(await reviewRow(db),unmarked)
  assert.equal(await db.prepare('SELECT version FROM agent_door_reviews WHERE id=?').bind(review).first('version'),0)
  assert.equal((await approve(waiting)).code,'approval_unbound')
  assert.equal((await approve(interrupted)).state,'uncertain')
  const closed = await record('waiting')
  assert.equal(closed._meta['com.runeditrun/error'].code,'approval_unbound')
  assert.doesNotMatch(JSON.stringify(closed),/measure|7123456789|com.runeditrun\/receipt/)
  const collect = async () => {
    const result = await record('approved')
    assert.equal(result._meta['com.runeditrun/receipt'].id,original.receipt.id)
    // The door marks each answer it sends for outside words. The kept answer does not carry the mark.
    const {_notice:_,...said} = result.structuredContent
    assert.deepEqual(said,original.result)
  }
  await collect()
  const {events} = await call('events:read','events.list',{})
  const retained = events.filter(event=>event.type.startsWith('approval.'))
  assert.equal(retained.length,4)
  for (const event of retained) assert.deepEqual(event.classes,[{class:'sensitive'}])
  const mark = await owner('/agents/api/reviews/'+review+'/reviewed',{method:'POST',body:'{}'})
  assert.equal((await mark.json()).review.version,1)
  const bound = await handle('new')
  const keep = async () => {
    const db = await database()
    const tables = ['agent_door_reviews','agent_door_approvals','agent_door_usage','agent_door_calls','trivet_decisions','agent_door_access_revocations']
    return JSON.stringify(await Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)))
  }
  const baseline = await keep()
  // This fixture has no public listener. Only health reaches the old Worker.
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(await keep()===baseline)
  await restart()
  assert.ok(await keep()===baseline)
  await collect()
  assert.equal((await approve(waiting)).code,'approval_unbound')
  assert.equal((await approve(bound)).state,'executed')
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM trivet_decisions').first('n'),2)
})
