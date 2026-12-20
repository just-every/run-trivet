import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retiredDigest } from '../src/modules/agent-door/retired-refs.ts'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { reporting, march } from './google-reporting.mjs'

const parent = process.env.TRIVET_PARENT_21
assert.ok(parent,'Set TRIVET_PARENT_21 to the retained 0.1.21 dist/server directory')

test('v0.1.21 reversal and return retain the comparison, identity, Pause, held work and audit',async t=>{
  const {call,rpc,policy,owner,read,restart,database,settings,fixed,renewable,inspect,audit,issued,queries,clean} = await reporting(t)
  const pause = async paused=>{
    const response = await owner('/agents/api/pause',{method:'POST',body:JSON.stringify({paused})})
    assert.equal(response.status,200)
  }
  settings.bindings=fixed
  await restart(parent)
  assert.equal((await read()).spendMicros,'7200000')
  await pause(true)
  await restart()
  assert.equal((await read()).code,'agents_paused')
  await pause(false)
  assert.equal((await read()).spendMicros,'7200000')
  assert.equal(issued.length,0)

  settings.bindings=renewable
  await restart()
  const {comparison} = await read()
  const input = {...comparison,asOf:comparison.extracted,qualification:'Accepted v1',windowDays:90,
    evidenceCsv:`Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
A,D,P,G,71,1234567890,2024-02-01,2024-02-02,2024-02-03,2024-02-04,30,30,USD`}
  const {report} = await call('decisions:read','decision.compare',input)
  assert.deepEqual([report.history.spend,report.campaigns[0].net],[7200000,30000000])
  const recordKey = crypto.randomUUID()
  const review = {calls:[{campaign:'71',choice:'Retain'}],reasons:'USD 30 matched on USD 7.20 spend.',revisit:input.asOf}
  // Lose the decision receipt. No repeat save across either build.
  await call('decisions:write','decision.record',{...input,review,idempotency_key:recordKey})
  // Retained store fixture for a former reviewer. Signed policy still refers
  // to the erased member. The dashboard must keep reporting the retirement.
  const ref = 'person:former-reviewer'
  await (await database()).prepare('INSERT INTO agent_door_retired_refs(digest,marker) VALUES(?,?)')
    .bind(await retiredDigest(ref),'person:erased:'+crypto.randomUUID()).run()
  await policy(false,{...heldPolicy(),reviewers:['sponsor',ref]})
  const hold = await read(march)
  const path = 'approvals/'+hold.approval.id
  const {approval} = await inspect(path)
  assert.equal(approval.state,'pending')
  const before = await audit()
  await pause(true)
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await read()).code,'agents_paused')
    assert.deepEqual((await inspect(path)).approval,approval)
    assert.equal((await inspect('state')).policy.pending_retirement,1)
    assert.deepEqual((await audit()).slice(0,before.length),before)
  }
  assert.deepEqual([issued.length,queries.length],[1,9])

  // Isolated compatibility probe with no paid network. The older binary has
  // no authority to derive an access token from the retained OAuth fields.
  await policy()
  let original
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await read()).code,'agents_paused')
    await pause(false)
    const saved = await call('decisions:read','decision.list',{recordKey})
    assert.ok(saved.committed && saved.id)
    original ??= saved.id
    assert.equal(saved.id,original)
    assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,1)
    const resource = await rpc('decisions:read','resources/read',{uri:'trivet://decision/'+original})
    clean(resource)
    assert.equal(JSON.parse(resource.contents[0].text).report.history.spend,7200000)
    const result = await read(march)
    if (server) {
      assert.equal(result.status,'no_source')
      assert.deepEqual([issued.length,queries.length],[1,9])
    } else assert.equal(result.spendMicros,'5300000')
    await pause(true)
  }
  assert.deepEqual([issued.length,queries.length],[2,12])
  await audit()
})

test('native withdrawal and Business Stop survive both builds on retained stores',async t=>{
  const {owner,read,stop,credential,call,issued,queries,restart,audit} = await reporting(t)
  assert.equal((await read()).status,'complete')
  const response=await owner('/agents/api/agents/planner/revoke',{method:'POST',body:'{}'})
  assert.equal(response.status,200)
  const other = await credential('campaigns:read',undefined,'other')
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await read()).code,'unauthenticated')
  }
  assert.equal((await call(other,'campaign.read',march)).status,'complete')
  await stop()
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await call(other,'campaign.read',march)).code,'unauthenticated')
    assert.equal((await read()).code,'unauthenticated')
  }
  assert.deepEqual([issued.length,queries.length],[2,6])
  await audit()
})
