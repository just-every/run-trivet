import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { inventory, args, scope } from './google-inventory.mjs'
import { read, write, selection } from './google-pause.mjs'

test('retained .25, upgrade without a developer header, isolated reversal and return',async t=>{
  const server=process.env.TRIVET_PARENT_25
  assert.ok(server,'Set TRIVET_PARENT_25 to the retained .25 dist/server directory')
  const {edge,read:discover,call,database,credential,local,restart,owner,inspect,policy}=await inventory(t,{server},false,false)
  const state=()=>call('google:inspect',read,selection)
  const report=()=>call('campaigns:read','campaign.read',{account:args.account,month:'2025-05'})
  const pause=()=>call('google:pause',write,{...selection,idempotency_key:'retained'})
  assert.equal((await discover()).status,'complete')
  assert.equal((await report()).status,'no_source')
  assert.equal((await state()).code,'network_not_connected')
  assert.equal((await pause()).code,'network_not_connected')
  assert.equal(edge.calls.length,5)
  await local(true)
  await restart()
  assert.equal((await state()).code,'agents_paused')
  await local(false)
  assert.equal((await report()).spendMicros,'7200020')
  assert.equal((await state()).campaignStatus,'ENABLED')
  const receipt=await pause()
  assert.equal(receipt.state,'paused')
  assert.equal((await state()).attempt.request,receipt.request)
  const retired=await credential(scope)
  await retired.retire()
  await policy(false,heldPolicy())
  const held=await report()
  assert.equal(held.code,'approval_required')
  await local(true)
  async function snapshot() {
    const db=await database()
    const tables=['agent_door_audit','agent_door_approvals','agent_door_reviews','agent_door_usage',
      'agent_door_calls','agent_door_state','trivet_google_pauses','agent_door_agents']
    return JSON.stringify(await Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)))
  }
  const before=await snapshot()
  const count=edge.calls.length
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(before===await snapshot())
  await restart()
  assert.ok(before===await snapshot())
  assert.equal((await state()).code,'agents_paused')
  await local(false)
  assert.equal((await discover(retired)).code,'unauthenticated')
  assert.equal((await inspect('approvals/'+held.approval.id)).approval.id,held.approval.id)
  assert.equal(edge.calls.length,count)
  await policy()
  assert.deepEqual(await pause(),receipt)
  assert.equal((await state()).campaignStatus,'PAUSED')
  assert.equal((await report()).status,'complete')
  assert.equal(edge.calls.filter(v=>v==='mutate').length,1)
})
