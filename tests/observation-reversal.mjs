import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { create, desk, held } from './campaign-review.mjs'

test('reverse to 0.1.18 and return with the same broker, stores, holds and receipts',async t=>{
  const parent = process.env.TRIVET_PARENT_18
  assert.ok(parent,'Set TRIVET_PARENT_18 to the retained 0.1.18 dist/server directory')
  const {restart,apply,read,policy,request,get,writes} = await desk(t)
  await restart(parent)
  const stopped = (await apply(create('stop'))).campaign.id
  assert.equal((await apply({op:'stop',id:stopped,idempotency_key:'final'})).campaign.status,'stopped')
  const buy = create('lost')
  network.failNext('create')
  const receipt = await apply(buy)
  assert.equal(receipt.state,'unknown')
  await restart()
  const {id} = (await read({createKey:'lost'})).campaign
  const recovered = await read({id})
  assert.equal(recovered.resolved,'create')
  const {networkId,creative} = recovered.campaign
  network.revise(networkId,{creative:{...creative,body:'Broker revision'}})
  const observed = await read({id})
  assert.deepEqual(observed.brokerConfiguration.differences,['creative.body'])
  await policy(false,held)
  const pending = await request(create('held'))
  for (const server of [parent,undefined]) {
    await policy(true,held)
    await restart(server)
    assert.equal((await read({id})).code,'agents_paused')
    assert.deepEqual(await get(pending.id),pending)
    await policy(false,held)
    assert.equal((await read({createKey:'lost'})).campaign.id,id)
    const check = await read({id})
    assert.deepEqual([check.read,check.resolved,check.campaign.creative,check.campaign.revision,check.campaign.drift],
      ['complete',null,creative,1,['creative']])
    assert.deepEqual(check.campaign.network_state,{...observed.campaign.network_state,as_of:check.campaign.network_state.as_of})
    assert.equal(check.campaign.network_state.status,'paused')
    if (server) assert.equal(check.brokerConfiguration,undefined)
    else assert.deepEqual(check.brokerConfiguration,{...observed.brokerConfiguration,as_of:check.campaign.network_state.as_of})
    assert.equal((await read({id:stopped})).campaign.network_state.status,'stopped')
    assert.equal((await apply({op:'resume',id:stopped,idempotency_key:'resume'})).code,'campaign_stopped')
  }
  await policy()
  assert.deepEqual(await apply(buy),receipt)
  await policy(false,undefined,{agents:['planner'],consents:[]})
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await read({id})).code,'unauthenticated')
  }
  assert.deepEqual(writes.map(w=>w.status),['paused','stopped','paused'])
})

test('Business Stop blocks an otherwise authorised reader on both builds',async t=>{
  const parent = process.env.TRIVET_PARENT_18
  assert.ok(parent,'Set TRIVET_PARENT_18 to the retained 0.1.18 dist/server directory')
  const {restart,apply,read,database,reads} = await desk(t)
  const {id} = (await apply(create('business-stop'))).campaign
  assert.equal((await read({id})).read,'complete')
  await (await database()).prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
  for (const server of [parent,undefined]) {
    await restart(server)
    assert.equal((await read({id})).code,'unauthenticated')
  }
  assert.equal(reads.length,1)
})
