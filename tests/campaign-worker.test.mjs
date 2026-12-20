import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CATALOGUE } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import network from './ad-network.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'
import { month } from './month.mjs'
import { proposal } from './paired.mjs'

const campaign = {
  key:'spring',name:'Spring service visits',currency:'USD',dailyBudgetMicros:20000000,capMicros:300000000,
  audience:{locations:['US']},creative:{headline:'Boiler service',body:'Book a visit.',destination:'https://example.com/book'},
}
const held = {schema:'rer-agent-policy/1',catalogue:CATALOGUE,spend:{none:true},rules:[
  {id:'all',class:'*',do:'autonomous'},{id:'money',class:'money',do:'approval',approver:['sponsor'],wait:'PT1H'}]}

test('agent follows an interrupted buy, pages spend and changes a connected campaign under current policy',async t=>{
  let revoke = false, missing = false, duplicate = false, stale = false
  const writes = []
  const {call,policy,owner,restart,rpc} = await campaignWorker(t,async req=>{
    if (req.method !== 'GET') writes.push(req.method)
    if (missing && new URL(req.url).searchParams.has('requestId')) return Response.json({})
    const answer = await network.fetch(req)
    if (duplicate && new URL(req.url).pathname === '/spend') {
      const report = await answer.json()
      return Response.json({...report,days:[...report.days,...report.days]})
    }
    if (stale && req.method === 'PATCH') {
      const {campaign} = await answer.json()
      return Response.json({campaign:{...campaign,version:'1'}})
    }
    if (revoke && req.method === 'GET') await policy(false,undefined,{agents:['planner'],consents:[]})
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true)
  const read = args=>call('campaigns:read','campaign.read',args)
  const apply = args=>call('campaigns:write','campaign.apply',{idempotency_key:crypto.randomUUID(),...args})
  const tools = (await rpc('campaigns:read','tools/list')).tools
  assert.ok(tools.find(t=>t.name==='trivet.campaign.read').inputSchema.properties.cursor)
  const preview = await call('planning:read','operations.plan',{job:'budget',input:JSON.stringify({op:'propose',proposal})})
  const draft = await call('budgets:write','budget.save',{proposal:preview.output.proposal,idempotency_key:crypto.randomUUID()})
  assert.deepEqual((await call('budgets:read','budget.read',{id:draft.id})).proposal,proposal)
  assert.deepEqual(writes,[])

  const create = {op:'create',campaign,idempotency_key:'spring-create'}
  network.failNext('create')
  const lost = await apply(create)
  assert.equal(lost.state,'unknown')
  await restart()
  const {id} = (await read({createKey:create.idempotency_key})).campaign
  missing = true
  assert.equal((await read({id})).read,'read_failed')
  missing = false
  const recovered = await read({id})
  assert.equal(recovered.resolved,'create')
  assert.deepEqual(await apply(create),lost)
  assert.deepEqual(writes,['POST'])
  const {networkId} = recovered.campaign
  network.deliver(networkId,'2027-03-01',{spendMicros:123})
  network.setClock('2027-04-01T00:00:00Z','2027-03-31')
  const other = await apply({op:'create',campaign:{...campaign,key:'summer'}})
  const page = await read({pageSize:1})
  assert.equal(page.nextCursor,other.campaign.id)
  assert.equal((await read({cursor:page.nextCursor})).campaigns[0].id,id)
  const window = {from:'2027-03-01',to:'2027-03-02',pageSize:1}
  const first = await read(window)
  network.deliver(other.campaign.networkId,window.from,{spendMicros:7})
  const last = await read({...window,cursor:first.nextCursor})
  for (const part of [first,last]) {
    assert.equal(part.status,'partial',part.code)
    assert.deepEqual(part.reasons,['campaign_page'])
    assert.equal(part.historyCsv,undefined)
  }
  assert.deepEqual([first.totals[0].spendMicros,last.totals[0].spendMicros,last.nextCursor],[0,123,null])
  // Page one changed during the traversal. A fresh single selection replaces the mixed subtotal.
  const all = await read({from:window.from,to:window.to})
  assert.deepEqual([all.status,all.totals[0].spendMicros],['complete',130])
  assert.equal((await read({...window,id})).code,'invalid_arguments')

  duplicate = true
  const corrupted = await read({from:window.from,to:window.to,id})
  assert.deepEqual([corrupted.status,corrupted.reasons,corrupted.totals],['read_failed',['invalid_spend_row'],[]])
  duplicate = false
  const reduce = {op:'change',id,revision:1,set:{capMicros:250000000}}
  stale = true
  const changed = await apply(reduce)
  assert.equal(changed.state,'unknown')
  assert.equal(changed.campaign.headroomMicros,null)
  stale = false
  const confirmed = await read({id})
  assert.deepEqual([confirmed.resolved,confirmed.campaign.revision],['change',2])
  const restore = {...reduce,revision:2,set:{capMicros:campaign.capMicros},idempotency_key:'restore'}
  await policy(false,{...held,rules:[held.rules[0],{id:'money',class:'money',do:'blocked'}]})
  assert.equal((await apply({...restore,idempotency_key:'blocked'})).code,'policy_blocked')
  await policy(false,held)
  const waiting = await apply(restore)
  assert.equal(waiting.code,'approval_required')
  assert.deepEqual(writes,['POST','POST','PATCH'])
  const path = '/agents/api/approvals/'+waiting.approval.id
  const {approval} = await (await owner(path)).json()
  assert.deepEqual(approval.summary.amount,{currency:'USD',value:50})
  const approved = await owner(path+'/approve',{method:'POST',body:JSON.stringify({
    revision:approval.revision,summary_sha256:approval.summary_sha256})})
  assert.equal(approved.status,200)
  assert.equal((await apply(restore)).state,'applied')
  assert.equal((await read({id})).campaign.capMicros,campaign.capMicros)
  assert.deepEqual(writes,['POST','POST','PATCH','PATCH'])
  await policy(true)
  assert.equal((await apply({op:'pause',id})).code,'agents_paused')
  await policy(false,{...held,reviewers:['sponsor'],rules:[held.rules[0],{id:'std',class:'standard',do:'review'}]})
  const paused = await rpc('campaigns:write','tools/call',{name:'trivet.campaign.apply',
    arguments:{op:'pause',id,idempotency_key:'reviewed-pause'}})
  assert.equal(paused.structuredContent.campaign.status,'paused')
  assert.ok(paused._meta['com.runeditrun/review'].id)
  await policy()
  revoke = true
  assert.equal((await apply({...reduce,revision:4})).code,'authority_changed')
  assert.equal((await read({id})).code,'unauthenticated')
  assert.deepEqual(writes,['POST','POST','PATCH','PATCH','POST'])
})

test('broker corrections survive restart, reject contradictory evidence and settle a lost reduction once',async t=>{
  const writes = [], snapshots = []
  const {call,restart,policy} = await campaignWorker(t,async req=>{
    if (req.method !== 'GET') writes.push(req.method)
    else if (snapshots.length) return Response.json({campaign:snapshots.shift()})
    const r = await network.fetch(req)
    return new Response(await r.text(),{status:r.status})
  },undefined,true)
  const read = args=>call('campaigns:read','campaign.read',args)
  const apply = args=>call('campaigns:write','campaign.apply',{idempotency_key:crypto.randomUUID(),...args})
  const capMicros = 60000000, day = '2027-03-01'
  const buy = async key=>{
    const create = {op:'create',idempotency_key:key,campaign:{...campaign,key,capMicros:100000000}}
    const receipt = await apply(create)
    const {id,networkId} = receipt.campaign
    network.deliver(networkId,day,{spendMicros:5000000})
    const c = (await read({id})).campaign
    assert.deepEqual([c.network_state.version,c.network_state.spentMicros,c.headroomMicros],['1',5000000,95000000])
    assert.deepEqual(await apply(create),receipt)
    return {id,networkId}
  }
  const {id,networkId} = await buy('drift')
  const old = network.campaign(networkId)
  network.revise(networkId,{capMicros})
  network.deliver(networkId,day,{spendMicros:4000000})
  const corrected = await read({id}), c = corrected.campaign
  assert.deepEqual([corrected.read,c.revision,c.capMicros,c.network_state.version,c.network_state.spentMicros,c.drift],
    ['complete',1,100000000,'2',4000000,['capMicros']])
  assert.deepEqual([c.effectiveCapMicros,c.effectiveHeadroomMicros,c.headroomMicros,c.capReached],[capMicros,56000000,null,false])
  await restart()
  assert.deepEqual((await read({createKey:'drift'})).campaign,c)
  network.setClock('2027-03-03T00:00:00Z','2027-03-02')
  assert.equal((await read({id,from:day,to:'2027-03-02'})).totals[0].spendMicros,4000000)
  snapshots.push(old,old,old)
  assert.deepEqual((await read({id})).reasons,['stale_version'])
  assert.equal((await apply({op:'resume',id})).code,'campaign_unconfirmed')
  const change = {op:'change',id,revision:1,set:{capMicros:80000000}}
  assert.equal((await apply(change)).code,'campaign_unconfirmed')
  assert.equal((await apply(change)).code,'revision_conflict')
  network.deliver(networkId,'2027-03-02',{spendMicros:56000000})
  const full = (await read({id})).campaign
  assert.deepEqual([full.capReached,full.effectiveHeadroomMicros],[true,0])
  assert.equal((await apply({op:'resume',id})).code,'cap_reached')

  const second = await buy('lost')
  const down = {...change,id:second.id,set:{capMicros},idempotency_key:'reduce'}
  network.failNext('change')
  const unknown = await apply(down)
  assert.deepEqual([unknown.state,unknown.campaign.pendingChange],['unknown',{expectedVersion:'1',set:down.set}])
  network.deliver(second.networkId,day,{spendMicros:4000000})
  const after = network.campaign(second.networkId)
  for (const [version,reason] of [['0','stale_version'],['opaque','unordered_version'],['1','version_conflict']]) {
    snapshots.push({...after,version})
    const r = await read({id:second.id})
    assert.deepEqual([r.read,r.reasons,r.resolved,r.campaign.pending,r.campaign.effectiveHeadroomMicros],
      ['read_failed',[reason],null,'change',null])
  }
  await restart()
  const pending = (await read({createKey:'lost'})).campaign
  assert.deepEqual([pending.uncertainty,pending.network_state.version,pending.network_state.spentMicros],['version_conflict','1',5000000])
  const settled = await read({id:second.id}), s = settled.campaign
  assert.deepEqual([settled.read,settled.resolved,s.pending,s.revision,s.network_state.version,s.network_state.spentMicros,
    s.effectiveCapMicros,s.headroomMicros,s.uncertainty,s.drift],['complete','change',null,2,'2',4000000,capMicros,56000000,null,[]])
  await restart()
  assert.deepEqual((await read({createKey:'lost'})).campaign,s)
  assert.equal((await read({id:second.id})).resolved,null)
  assert.deepEqual(await apply(down),unknown)
  assert.equal((await apply({...down,set:change.set})).code,'idempotency_conflict')
  await policy(false,held)
  assert.equal((await apply({...change,id:second.id,revision:2})).code,'approval_required')
  assert.deepEqual(writes,['POST','POST','PATCH'])
})

test('decision pages recover earlier evidence after restart and a newer record',async t=>{
  const {call,restart} = await campaignWorker(t,()=>assert.fail('no provider request'))
  const record = () => call('decisions:write','decision.record',{...month,idempotency_key:crypto.randomUUID()})
  const list = args => call('decisions:read','decision.list',args)
  const oldest = await record()
  for (let i=0;i<50;i++) assert.ok((await record()).id)
  const first = await list({})
  assert.equal(first.decisions.length,50)
  await restart()
  await record()
  const last = await list({cursor:first.nextCursor})
  assert.deepEqual(last.decisions.map(d=>d.id),[oldest.id])
  assert.equal(last.nextCursor,null)
})
