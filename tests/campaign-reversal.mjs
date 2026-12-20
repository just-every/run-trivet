import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { campaign, create, desk, held } from './campaign-review.mjs'
import network from './ad-network.mjs'

const parent = process.env.TRIVET_PARENT_17

test('retained 0.1.17 and candidate cannot execute each other’s pending evidence',async t=>{
  assert.ok(parent,'Set TRIVET_PARENT_17 to the retained 0.1.17 dist/server directory')
  const {restart,policy,request,decide,get,writes,read,raw,owner} = await desk(t)
  await restart(parent)
  await policy(false,{...autonomousPolicy(),reviewers:['sponsor'],rules:[...autonomousPolicy().rules,
    {id:'public',class:'external',do:'review'}]})
  const original = await raw(create('original'))
  const {id} = original.structuredContent.campaign
  const reviews = async ()=>(await (await owner('/agents/api/reviews')).json()).reviews
  const historical = await reviews()
  assert.equal(historical[0].id,original._meta['com.runeditrun/review'].id)
  await policy(false,held)
  const edit = {op:'change',id,revision:1,idempotency_key:'replace',set:{creative:{...campaign.creative,body:'Autumn preview'}}}
  const old = await request(create('old'))
  const oldEdit = await request(edit)
  assert.ok(!JSON.stringify(old.summary).includes(campaign.creative.body))
  assert.ok(!JSON.stringify(oldEdit.summary).includes('Autumn preview'))
  await restart()
  for (const row of [old,oldEdit]) {
    assert.deepEqual(await get(row.id),row)
    const denied = await decide(row)
    assert.deepEqual([denied.state,denied.code],['refused','approval_evidence_changed'])
  }
  assert.deepEqual(await read({createKey:'old'}),{found:false})
  assert.equal((await read({id})).campaign.revision,1)
  const fresh = await request(create('fresh'))
  const untouched = await request({...edit,idempotency_key:'retained'})
  assert.ok(JSON.stringify(fresh.summary).includes(campaign.creative.body))
  // Isolated compatibility probe, same policy revision and no live network.
  await restart(parent)
  const denied = await decide(fresh)
  assert.deepEqual([denied.state,denied.code],['refused','approval_evidence_changed'])
  assert.deepEqual(await get(untouched.id),untouched)
  await restart()
  assert.deepEqual(await get(untouched.id),untouched)
  assert.deepEqual(await reviews(),historical)
  assert.equal(writes.length,1)
})

test('return to the candidate keeps Pause, Stop, holds and a recovered paused buy on the same stores',async t=>{
  assert.ok(parent,'Set TRIVET_PARENT_17 to the retained 0.1.17 dist/server directory')
  const {restart,policy,request,decide,get,writes,read,apply} = await desk(t)
  const original = await apply(create('stopped'))
  const stop = {op:'stop',id:original.campaign.id,idempotency_key:'final'}
  assert.equal((await apply(stop)).campaign.network_state.status,'stopped')
  await policy(false,held)
  const lost = create('lost')
  const buy = await request(lost)
  network.failNext('create')
  assert.equal((await decide(buy)).state,'executed')
  const pending = await request(create('untouched'))
  const {id} = (await read({createKey:'lost'})).campaign
  const recovered = await read({id})
  assert.deepEqual([recovered.resolved,recovered.campaign.network_state.status],['create','paused'])
  for (const server of [parent,undefined]) {
    await policy(true,held)
    await restart(server)
    assert.equal((await apply(lost)).code,'agents_paused')
    assert.deepEqual(await get(pending.id),pending)
    await policy(false,{...held,rules:[...held.rules.filter(rule=>rule.class==='*'),
      {id:'deny',class:'money',do:'blocked'}]})
    assert.equal((await apply(lost)).code,'policy_blocked')
    assert.equal((await read({createKey:'lost'})).campaign.id,id)
    const check = await read({id})
    assert.deepEqual([check.resolved,check.campaign.network_state.status,check.campaign.headroomMicros],[null,'paused',campaign.capMicros])
    assert.equal((await read({id:stop.id})).campaign.status,'stopped')
    assert.equal((await apply({...stop,op:'resume',idempotency_key:'resume'})).code,'campaign_stopped')
  }
  assert.deepEqual(writes.map(w=>w.status),['paused','stopped','paused'])
})
