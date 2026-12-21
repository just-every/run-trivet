import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { Response } from './campaign-worker.mjs'
import { direct, selection, resourceName, write, read } from './google-pause.mjs'

const search = 'googleAds:search', mutate = 'campaigns:mutate'

test('exact Google pause, independent status, lost receipt and later reversal',async t=>{
  const {client,rpc,call,edge,pause,state,inspect,restart,bindings} = await direct(t)
  const names = async who=>(await rpc(who,'tools/list')).tools.map(tool=>tool.name).sort()
  assert.deepEqual(await names(client),['trivet.'+write,'trivet.'+read])
  const args = {...selection,idempotency_key:'pause'}
  for (const scope of ['campaigns:read','campaigns:write','google:inspect'])
    assert.equal((await call(scope,write,args)).code,'insufficient_scope')
  for (const campaignId of [71,'071','0','71 OR 1','9223372036854775808'])
    assert.equal((await call(client,write,{...args,campaignId})).code,'invalid_arguments')
  assert.equal((await call(client,write,{...args,account:'1234567891'})).code,'forbidden')
  assert.deepEqual(edge.calls,[])
  const initial = await state()
  assert.deepEqual([initial.accountStatus,initial.campaignStatus,initial.attempt],['ENABLED','ENABLED',null])
  const receipt = await pause()
  assert.deepEqual([receipt.state,receipt.before?.campaignStatus,receipt.after?.campaignStatus,receipt.providerWrites],
    ['paused','ENABLED','PAUSED',1])
  assert.deepEqual(edge.calls,[search,search,mutate,search])
  await restart()
  assert.deepEqual(await pause(),receipt)
  assert.equal(edge.calls.length,4)
  const verified = await state()
  assert.deepEqual([verified.attempt.request,verified.pending,verified.observedDelivery,verified.spendMicros],
    [receipt.request,false,null,null])
  assert.equal((await pause('again')).state,'unchanged')
  edge.status='ENABLED'
  assert.equal((await state()).reversed,true)
  assert.deepEqual(await pause(),receipt)
  assert.equal(edge.calls.filter(v=>v===mutate).length,1)
  assert.ok((await inspect('audit')).rows.some(row=>row.resource?.id===resourceName && row.outcome==='done'))
  delete bindings.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN
  await restart()
  assert.equal((await pause('disabled')).code,'network_not_connected')
})

test('no write on missing, ambiguous, throttled or mismatched status',async t=>{
  const {edge,pause} = await direct(t)
  for (const modify of [
    p=>{p.results=[]}, p=>{p.totalResultsCount='2'}, p=>{p.nextPageToken='more'},
    p=>{p.results.push(p.results[0])}, p=>{p.results[0].campaign.id='72'},
    p=>{p.results[0].customer.id='1234567891'}, p=>{p.results[0].campaign.resourceName+='0'},
    p=>{p.results[0].campaign.status='UNKNOWN'}, ()=>new Response(null,{status:429}),
  ]) {
    edge.search=modify
    assert.equal((await pause(crypto.randomUUID())).state,'read_failed')
  }
  edge.search=null
  for (const [account,status] of [['SUSPENDED','ENABLED'],['ENABLED','REMOVED'],['ENABLED','PAUSED']]) {
    Object.assign(edge,{account,status})
    assert.equal((await pause(crypto.randomUUID())).state,'unchanged')
  }
  assert.ok(edge.calls.every(v=>v===search))
})

test('lost mutation reply, delayed observation and competing requests survive restart',async t=>{
  const {edge,pause,state,restart} = await direct(t)
  edge.mutate=()=>new Response(null,{status:504})
  const receipt = await pause()
  assert.equal(receipt.state,'pending')
  assert.deepEqual(edge.calls,[search,mutate,search])
  await restart()
  assert.equal((await pause('competing')).providerWrites,0)
  assert.equal((await state()).pending,true)
  edge.status='PAUSED'
  const confirmed = await state()
  assert.equal(confirmed.pending,false)
  assert.ok(confirmed.attempt.confirmed)
  assert.deepEqual(await pause(),receipt)
  assert.equal(edge.calls.filter(v=>v===mutate).length,1)
})

test('approval binds exact target, rechecks access, then recovers the original receipt',async t=>{
  const {edge,pause,approval,approve,policy,inspect,restart} = await direct(t)
  await policy(false,heldPolicy())
  const held = await approval('held')
  assert.equal(held.summary.nativeTarget.id,resourceName)
  assert.deepEqual(edge.calls,[])
  assert.equal((await approve(held)).state,'executed')
  assert.deepEqual(edge.calls,[search,mutate,search])
  await restart()
  assert.equal((await pause('held')).state,'paused')
  assert.equal(edge.calls.length,3)
  assert.ok((await inspect('audit')).rows.some(row=>row.approval?.id===held.id && row.outcome==='done'))
  await policy(false,{...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]})
  assert.equal((await pause('held')).code,'policy_blocked')
  assert.equal(edge.calls.length,3)
})

for (const action of ['local','policy','global','withdraw','retire','stop']) {
  test(action+' during preflight stops mutation',async t=>{
    const {edge,policy,local,pause,client,stop} = await direct(t)
    edge.search=async ()=>{
      if (action==='local') await local(true)
      if (action==='policy') await policy()
      if (action==='global') await policy(true)
      if (action==='withdraw') await policy(false,undefined,{agents:['planner'],consents:[]})
      if (action==='retire') await client.retire()
      if (action==='stop') await stop()
    }
    assert.equal((await pause()).code,'authority_changed')
    assert.deepEqual(edge.calls,[search])
  })
}

test('provider rejects a throttled mutation, new authority must identify the attempt',async t=>{
  const {pause,edge,state,client,call} = await direct(t)
  edge.mutate=()=>new Response(null,{status:429})
  const rejected = await pause()
  assert.deepEqual([rejected.state,rejected.response],['rejected','rate_limited'])
  assert.deepEqual(edge.calls,[search,mutate])
  assert.equal((await state()).pending,false)
  edge.mutate=null
  assert.equal((await pause('blind')).state,'prior_attempt_changed')
  const renew = (afterRequest,idempotency_key)=>call(client,write,{...selection,afterRequest,idempotency_key})
  const retry = await renew(rejected.request,'new')
  assert.equal(retry.state,'paused')
  edge.status='ENABLED'
  assert.equal((await renew(rejected.request,'stale')).state,'prior_attempt_changed')
  assert.equal((await renew(retry.request,'reconsidered')).state,'paused')
  assert.equal(edge.calls.filter(v=>v===mutate).length,3)
})

test('untrusted mutation identity never confirms state, incomplete readback needs a fresh read',async t=>{
  const {edge,pause,state} = await direct(t)
  edge.mutate=()=>{
    edge.status='PAUSED'
    edge.search=page=>{page.nextPageToken='next'}
    return Response.json({results:[{resourceName:resourceName+'0'}]})
  }
  const lost = await pause()
  assert.deepEqual([lost.state,lost.response,lost.reason],['pending','mutation_unconfirmed','incomplete_selection'])
  edge.search=null
  const observed = await state()
  assert.deepEqual([observed.campaignStatus,observed.pending],['PAUSED',false])
  assert.deepEqual(edge.calls,[search,mutate,search,search])
})

test('competing keyed calls with the same enabled preflight can dispatch only once',async t=>{
  const {edge,pause} = await direct(t)
  let release,started
  const waiting = new Promise(resolve=>{release=resolve})
  const first = new Promise(resolve=>{started=resolve})
  edge.search=async ()=>{edge.search=null;started();await waiting}
  const a = pause('first')
  await first
  const b = await pause('second').finally(release)
  assert.equal(b.state,'paused')
  assert.equal((await a).code,'conflict')
  assert.equal(edge.calls.filter(v=>v===mutate).length,1)
})

test('wrong site and scoped block refuse before dispatch, review and audit survive restart',async t=>{
  const {credential,pause,edge,policy,inspect,restart} = await direct(t)
  const wrong = await credential('google:pause',undefined,undefined,300,'https://other.invalid')
  assert.equal((await pause('site',wrong)).code,'unauthenticated')
  const rule = {id:'pause',seed:'trivet',agent:'planner',class:'live',do:'blocked'}
  const scoped = rule=>policy(false,{...autonomousPolicy(),reviewers:['sponsor'],rules:[...autonomousPolicy().rules,rule]})
  await scoped(rule)
  assert.equal((await pause('denied')).code,'policy_blocked')
  assert.deepEqual(edge.calls,[])
  await scoped({...rule,do:'review'})
  assert.equal((await pause()).state,'paused')
  await restart()
  const [review] = (await inspect('reviews')).reviews
  assert.equal(review.summary.nativeTarget.id,resourceName)
  const rows = (await inspect('audit')).rows
  assert.ok(rows.some(row=>row.review?.id===review.id && row.decision==='review' && row.agent.id==='planner'))
})

test('retiring a held bearer blocks approval without contacting Google',async t=>{
  const {client,edge,approval,approve,policy} = await direct(t)
  await policy(false,heldPolicy())
  const held = await approval('withdraw')
  await client.retire()
  assert.equal((await approve(held)).state,'refused')
  assert.deepEqual(edge.calls,[])
})

test('authority lost after dispatch suppresses further calls and leaves an observable attempt',async t=>{
  const {edge,pause,state,local,restart} = await direct(t)
  edge.mutate=async ()=>{
    edge.status='PAUSED'
    await local(true)
    return Response.json({results:[{resourceName}]})
  }
  assert.equal((await pause()).code,'authority_changed')
  assert.deepEqual(edge.calls,[search,mutate])
  await restart()
  await local(false)
  const observed = await state()
  assert.deepEqual([observed.campaignStatus,observed.pending],['PAUSED',false])
  assert.equal(observed.attempt.response,'acknowledged')
})

test('approved inspection rereads Google and withholds a failed collection',async t=>{
  const {client,policy,inspect,approve,edge} = await direct(t)
  await policy(false,heldPolicy())
  const run = async requestState=>(await client('tools/call',{name:'trivet.'+read,arguments:selection,requestState})).json()
  const waiting = await run()
  const id = waiting.result._meta['com.runeditrun/error'].approval.id
  const held = (await inspect('approvals/'+id)).approval
  assert.equal((await approve(held)).state,'executed')
  edge.status='PAUSED'
  const {requestState} = waiting.result
  assert.equal((await run(requestState)).result.structuredContent.campaignStatus,'PAUSED')
  edge.search=()=>new Response(null,{status:429})
  const failed = await run(requestState)
  assert.equal(failed.result._meta['com.runeditrun/error'].code,'read_failed')
  assert.doesNotMatch(JSON.stringify(failed),/PAUSED|ENABLED|com.runeditrun\/receipt/)
  assert.deepEqual(edge.calls,[search,search,search])
})

test('a retained audit tombstone closes the in-flight operation before dispatch',async t=>{
  const {edge,pause,database} = await direct(t)
  // Simulate the storage boundary of concurrent erasure on this synthetic audit.
  edge.search=async ()=>{
    const db = await database()
    const result = await db.prepare(`UPDATE agent_door_audit SET row=json_object('tombstone',json_object('erasure_id','removed'))
      WHERE json_extract(row,'$.tool')=? AND json_extract(row,'$.outcome')='running'`).bind('trivet.'+write).run()
    assert.equal(result.meta.changes,1)
  }
  assert.equal((await pause()).code,'authority_changed')
  assert.deepEqual(edge.calls,[search])
  const db = await database()
  assert.equal(await db.prepare("SELECT count(*) AS n FROM agent_door_audit WHERE json_extract(row,'$.tombstone.erasure_id')='removed'").first('n'),1)
})

test('Google applies the pause but misses the response deadline, Search observes it once',async t=>{
  const {edge,pause,state} = await direct(t)
  edge.mutate=async ()=>{
    edge.status='PAUSED'
    await new Promise(resolve=>setTimeout(resolve,16000))
    return Response.json({results:[{resourceName}]})
  }
  const result = await pause()
  assert.equal(result.response,'provider_unavailable')
  assert.equal(result.state,'paused')
  assert.equal(result.after.campaignStatus,'PAUSED')
  assert.equal((await state()).pending,false)
  assert.deepEqual(edge.calls,[search,mutate,search,search])
})
