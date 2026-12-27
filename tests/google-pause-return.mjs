import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { proposal } from './paired.mjs'
import { direct } from './google-pause.mjs'

test('upgrade 0.1.23, retain the old Worker in isolation and return to the same evidence',async t=>{
  const server = process.env.TRIVET_PARENT_23
  assert.ok(server,'Set TRIVET_PARENT_23 to the retained 0.1.23 dist/server directory')
  const migrations = spec.migrations.slice(0,29)
  const {database,owner,restart,local,pause,state,call,edge,client,rpc} = await direct(t,{server,migrations})
  const draft = await call('budgets:write','budget.save',{proposal,idempotency_key:'prior'})
  assert.equal(draft.revision,1)
  assert.deepEqual((await rpc(client,'tools/list')).tools,[])
  await local(true)
  const db = await database()
  const delta = spec.migrations.slice(29)
  assert.deepEqual(delta.map(d=>d.name),['0030_google_pauses.sql','0031_campaign_decisions.sql','0032_agent_standing_approvals.sql','0033_orders.sql','0034_business_open.sql','0035_lost_purchases.sql','0036_staged_comparisons.sql','0037_erased_events.sql','0038_refund_revision.sql'])
  for (const {sql} of delta) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
  await restart()
  assert.equal((await pause()).code,'agents_paused')
  await local(false)
  const original = await pause()
  assert.equal(original.state,'paused')
  await local(true)
  const keep = async ()=>{
    const db = await database()
    const tables = ['trivet_google_pauses','agent_door_audit','agent_door_usage','agent_door_calls','trivet_budget_drafts']
    return JSON.stringify(await Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)))
  }
  const snapshot = await keep()
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(snapshot===await keep())
  await restart()
  assert.ok(snapshot===await keep())
  assert.equal((await state()).code,'agents_paused')
  await local(false)
  assert.deepEqual(await pause(),original)
  assert.equal((await state()).attempt.request,original.request)
  assert.deepEqual((await call('budgets:read','budget.read',{id:draft.id})).proposal,proposal)
  assert.deepEqual(edge.calls,['googleAds:search','campaigns:mutate','googleAds:search','googleAds:search'])
})
