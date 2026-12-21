import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inventory, scope } from './google-inventory.mjs'
import { read, write, selection } from './google-pause.mjs'

test('matching settings first, retained mismatch, isolated signed undo and matched return',async t=>{
  const server=process.env.TRIVET_PARENT_26
  assert.ok(server,'Set TRIVET_PARENT_26 to the retained 0.1.26 dist/server directory')
  const {credential,read:discover,call,rpc,local,bind,policy,mismatchedSettings,owner,database,restart,edge}=await inventory(t,{
    async beforePolicy(agent,db) {
      assert.equal((await agent.wrongBusiness()).status,409)
      assert.equal(await db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'),null)
    },
  },false,false)
  const reader=await credential(scope)
  const writer=await credential('google:pause')
  const pause=()=>rpc(writer,'tools/call',{name:'trivet.'+write,arguments:{...selection,idempotency_key:'once'}})
  assert.equal((await discover(reader)).status,'complete')
  assert.equal((await call(reader,write,{...selection,idempotency_key:'denied'})).code,'insufficient_scope')
  const first=await pause()
  assert.equal(first.structuredContent.state,'paused')
  const count=edge.calls.length
  await mismatchedSettings()
  assert.equal((await discover(reader)).code,'unauthenticated')
  assert.equal((await rpc(reader,'tools/list')).status,401)
  assert.equal((await pause()).code,'unauthenticated')
  await local(true)
  await local(false)
  assert.equal((await discover(reader)).code,'unauthenticated')
  assert.equal(edge.calls.length,count)
  await local(true)
  await bind()
  await policy()
  assert.equal((await discover(reader)).code,'agents_paused')
  await reader.retire()
  async function snapshot() {
    const db=await database()
    const tables=['agent_door_state','agent_door_calls','agent_door_usage','agent_door_audit',
      'agent_door_reviews','agent_door_approvals','agent_door_access_revocations','trivet_google_pauses','bs_settings']
    return JSON.stringify(await Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)))
  }
  const before=await snapshot()
  await restart(server)
  assert.equal((await owner('/health')).status,200)
  assert.ok(before===await snapshot())
  await restart()
  assert.ok(before===await snapshot())
  assert.equal((await discover()).code,'agents_paused')
  await local(false)
  assert.equal((await discover(reader)).code,'unauthenticated')
  assert.equal(edge.calls.length,count)
  const collected=await pause()
  assert.deepEqual(collected.structuredContent,first.structuredContent)
  assert.equal(edge.calls.length,count)
  assert.equal((await call('google:inspect',read,selection)).campaignStatus,'PAUSED')
  assert.equal((await discover()).status,'complete')
  assert.equal(edge.calls.filter(step=>step==='mutate').length,1)
})
