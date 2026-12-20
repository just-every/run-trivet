import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { create, desk, held } from './campaign-review.mjs'

test('0.1.19 holds, usage and an unknown receipt survive upgrade, reversal and return',async t=>{
  const parent = process.env.TRIVET_PARENT_19
  assert.ok(parent,'Set TRIVET_PARENT_19 to the retained 0.1.19 dist/server directory')
  const {restart,apply,read,raw,policy,request,get,decide,owner,database,writes} = await desk(t)
  const page = async id=>(await owner(id ? '/agents/approvals/'+id : '/agents')).text()
  const pause = async paused=>{
    const response = await owner('/agents/api/pause',{method:'POST',body:JSON.stringify({paused})})
    assert.equal((await response.json()).paused.local,paused)
  }
  await restart(parent)
  const stopped = (await apply(create('stop'))).campaign.id
  assert.equal((await apply({op:'stop',id:stopped,idempotency_key:'final'})).campaign.status,'stopped')
  await policy(false,held)
  const buy = create('spring-create')
  const proposal = await request(buy)
  assert.match(await page(proposal.id),/moving money \(2,501 USD/)
  assert.equal((await apply(buy)).approval.id,proposal.id)
  assert.match(await page(),/Result sent to the agent/)

  // The candidate must recognise the original digest and execute the exact old summary.
  await restart()
  assert.deepEqual(await get(proposal.id),proposal)
  assert.equal((await apply(buy)).approval.id,proposal.id)
  assert.match(await page(),/Repeated request/)
  network.failNext('create')
  const approved = await decide(proposal)
  assert.equal(approved.state,'executed')
  const {id} = (await read({createKey:buy.idempotency_key})).campaign
  assert.equal((await read({id})).resolved,'create')
  assert.equal((await read({id})).resolved,null)
  const original = await raw(buy)
  assert.equal(original.structuredContent.state,'unknown')
  assert.equal(original._meta['com.runeditrun/receipt'].approval_id,proposal.id)
  const hold = await request(create('untouched','A separate proposal.'))
  const evidence = async ()=>{
    const db = await database()
    const calls = await db.prepare("SELECT agent,key,digest,decision_id,state,outcome FROM agent_door_calls ORDER BY key").all()
    const usage = await db.prepare("SELECT * FROM agent_door_usage WHERE json_extract(classes,'$[0].class')='money' ORDER BY decision_id").all()
    return JSON.stringify([calls.results,usage.results])
  }
  const retained = await evidence()
  for (const server of [parent,undefined]) {
    await pause(true)
    await restart(server)
    assert.equal((await apply(buy)).code,'agents_paused')
    assert.deepEqual(await get(proposal.id),approved)
    assert.deepEqual(await get(hold.id),hold)
    assert.match(await page(hold.id),server ? /moving money \(2,501 USD/ : /Policy amount USD\s25\.01 \(2,501 minor units\)/)
    assert.match(await page(proposal.id),server ? /Approved and done/ : /Approved\. Tool returned a result/)
    await pause(false)
    assert.equal((await read({createKey:buy.idempotency_key})).campaign.id,id)
    const current = await read({id})
    assert.deepEqual([current.read,current.resolved,current.campaign.network_state.status,current.brokerConfiguration.differences],
      ['complete',null,'paused',[]])
    assert.equal((await read({id:stopped})).campaign.network_state.status,'stopped')
    const collected = await raw(buy)
    assert.deepEqual(collected.structuredContent,original.structuredContent)
    assert.deepEqual(collected._meta['com.runeditrun/receipt'],original._meta['com.runeditrun/receipt'])
    assert.ok(await evidence()===retained,'Original calls, digests, results and money usage must be unchanged')
  }
  assert.deepEqual(writes.map(w=>w.status),['paused','stopped','paused'])
})
