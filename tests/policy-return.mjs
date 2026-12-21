import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inventory } from './google-inventory.mjs'
import { policySnapshot } from './campaign-worker.mjs'
import { proposal } from './paired.mjs'

test('retain the exact parent head, draft, withdrawal and Pause across isolated undo and return',async t=>{
  const server = process.env.TRIVET_PARENT_27
  assert.ok(server,'Set TRIVET_PARENT_27 to the parent dist/server directory')
  const {owner,read,client,call,local,deliverSource,edge,database,restart} = await inventory(t,{server,
    async beforePolicy(agent,db) {
      assert.equal((await agent.wrongBusiness()).status,409)
      assert.equal(await db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'),null)
    },
  })
  const prior = await call('budgets:write','budget.save',{proposal,idempotency_key:'prior'})
  assert.equal(prior.revision,1)
  assert.equal((await read()).status,'complete')
  const source = JSON.stringify({schema:'rer-agent-policy/1',catalogue:'rer-agent-classes/1',spend:{none:true},
    rules:[{id:'money',class:'money',seed:'trivet',do:'blocked',max_per_day:{amount:8589934592,currency:'USD'}},
      {id:'reads',class:'sensitive',do:'autonomous'},{id:'other',class:'*',do:'blocked'}]})
  const {response,digest} = await deliverSource(source)
  assert.equal(response.status,200)
  const head = async () => (await (await owner('/agents/api/policy/head')).json()).head
  assert.equal((await head()).policy_sha256,digest)
  await client.retire()
  await local(true)
  const count = edge.calls.length
  const before = await policySnapshot(database)
  await restart()
  assert.ok(before===await policySnapshot(database))
  const bad = () => deliverSource(source.replace('8589934592','8589934591.9999999'))
  assert.equal((await bad()).response.status,400)
  assert.ok(before===await policySnapshot(database))
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(before===await policySnapshot(database))
  await restart()
  assert.ok(before===await policySnapshot(database))
  assert.equal((await bad()).response.status,400)
  assert.equal((await head()).policy_sha256,digest)
  assert.equal((await read('google:inventory')).code,'agents_paused')
  await local(false)
  assert.equal((await read()).code,'unauthenticated')
  assert.equal(edge.calls.length,count)
  assert.deepEqual((await call('budgets:read','budget.read',{id:prior.id})).proposal,proposal)
  edge.first=99n
  assert.equal((await read('google:inventory')).campaigns[0].interval.costMicros,'101')
})
