import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inventory, name } from './google-inventory.mjs'
import { proposal } from './paired.mjs'

test('retained .24, upgrade, isolated reversal and return on unchanged storage',async t=>{
  const server=process.env.TRIVET_PARENT_24
  assert.ok(server,'Set TRIVET_PARENT_24 to the retained .24 dist/server directory')
  const {client,rpc,call,database,owner,read,local,restart,edge,inspect}=await inventory(t,{server})
  const listed=async ()=>(await rpc(client,'tools/list')).tools.map(tool=>tool.name)
  assert.deepEqual(await listed(),[])
  const prior=await call('budgets:write','budget.save',{proposal,idempotency_key:'prior'})
  assert.equal(prior.revision,1)
  await local(true)
  await restart()
  assert.equal((await read()).code,'agents_paused')
  await local(false)
  assert.deepEqual(await listed(),[name])
  assert.equal((await read()).campaigns[0].interval.costMicros,'7200003')
  await local(true)
  async function snapshot() {
    const db=await database()
    const tables=['agent_door_audit','agent_door_approvals','agent_door_reviews','agent_door_usage',
      'agent_door_calls','agent_door_state','trivet_google_pauses','trivet_budget_drafts']
    return JSON.stringify(await Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)))
  }
  const retained=await snapshot()
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(await snapshot()===retained)
  await restart()
  assert.ok(await snapshot()===retained)
  assert.equal((await read()).code,'agents_paused')
  await local(false)
  assert.ok((await inspect('audit')).rows.some(row=>row.tool===name && row.outcome==='done'))
  assert.deepEqual((await call('budgets:read','budget.read',{id:prior.id})).proposal,proposal)
  edge.first=99n
  assert.equal((await read()).campaigns[0].interval.costMicros,'101')
  assert.equal(edge.calls.length,10)
})
