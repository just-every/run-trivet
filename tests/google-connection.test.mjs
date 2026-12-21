import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { Response } from './campaign-worker.mjs'
import { inventory, args, scope } from './google-inventory.mjs'
import { read, write, selection, resourceName } from './google-pause.mjs'

const month={account:args.account,month:'2025-05'}
const pause={...selection,idempotency_key:'decision'}

test('manager follows dated evidence through separate monthly, inspection and approved pause grants',async t=>{
  const {client,edge,call,read:discover,policy,owner,inspect,clean,restart,credential}=await inventory(t,undefined,true,false)
  const report=await discover()
  assert.equal(report.status,'complete')
  const [candidate]=report.campaigns.filter(c=>c.campaignStatus==='ENABLED' && !c.statusChanged &&
    c.interval.costMicros==='7200003' && !c.unobservedDays)
  const pair={account:report.account,campaignId:candidate.campaignId}
  assert.deepEqual(pair,selection)
  assert.equal((await call(client,'campaign.read',month)).code,'insufficient_scope')
  const state=()=>call('google:inspect',read,pair)
  assert.equal((await state()).campaignStatus,'ENABLED')
  const closed=await call('campaigns:read','campaign.read',month)
  clean(closed)
  assert.deepEqual([closed.status,closed.controlMicros,closed.spendMicros,closed.campaigns[0].id],
    ['complete','7200020','7200020',pair.campaignId])
  for (const reader of [scope,'campaigns:read','campaigns:write','google:inspect'])
    assert.equal((await call(reader,write,pause)).code,'insufficient_scope')
  const writer=await credential('google:pause')
  assert.equal((await call(writer,read,pair)).code,'insufficient_scope')
  assert.equal((await call(writer,write,{...pause,account:'1112223333'})).code,'forbidden')
  const apply=()=>call(writer,write,{...pair,idempotency_key:pause.idempotency_key})
  await policy(false,{...autonomousPolicy(),rules:[...autonomousPolicy().rules,{id:'block',seed:'trivet',agent:'planner',class:'live',do:'blocked'}]})
  assert.equal((await apply()).code,'policy_blocked')
  await policy(false,heldPolicy())
  const held=await apply()
  assert.equal(held.code,'approval_required')
  const path='approvals/'+held.approval.id
  const {approval}=await inspect(path)
  assert.equal(approval.summary.nativeTarget.id,resourceName)
  const {revision,summary_sha256}=approval
  assert.deepEqual(edge.calls,['exchange','metadata','inventory','inventory2','daily','daily2','inspect',
    'exchange','monthMetadata','control','campaigns'])
  const result=await (await owner('/agents/api/'+path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
  clean(result)
  assert.equal(result.approval.state,'executed')
  await restart()
  const receipt=await apply()
  clean(receipt)
  assert.deepEqual([receipt.state,receipt.providerWrites,receipt.before.campaignStatus,receipt.after.campaignStatus],
    ['paused',1,'ENABLED','PAUSED'])
  await policy()
  const observed=await state()
  assert.deepEqual([observed.campaignStatus,observed.pending,observed.attempt.request],['PAUSED',false,receipt.request])
  assert.deepEqual(edge.calls.slice(11),['inspect','mutate','inspect','inspect'])
  assert.ok((await inspect('audit')).rows.some(row=>row.approval?.id===approval.id && row.outcome==='done'))
})

test('stale or mismatched evidence cannot dispatch or settle an uncertain mutation',async t=>{
  const {edge,call,restart}=await inventory(t,undefined,false,false)
  const apply=key=>call('google:pause',write,{...pause,idempotency_key:key})
  const stale=(_,page)=>Response.json(page,{headers:{age:'120'}})
  edge.hook=stale
  assert.equal((await apply('stale')).reason,'stale_response')
  assert.deepEqual((await call('campaigns:read','campaign.read',month)).reasons,['stale_response'])
  edge.hook=(_,page)=>{page.results[0].customer.id='1112223333'}
  assert.equal((await apply('wrong')).reason,'identity_mismatch')
  assert.deepEqual(edge.calls,['inspect','monthMetadata','inspect'])
  edge.hook=phase=>phase==='mutate'?new Response(null,{status:504}):undefined
  const lost=await apply('lost')
  assert.equal(lost.state,'pending')
  await restart()
  assert.deepEqual(await apply('lost'),lost)
  assert.equal((await apply('competing')).providerWrites,0)
  edge.status='PAUSED'
  edge.hook=stale
  const state=()=>call('google:inspect',read,selection)
  assert.equal((await state()).reason,'stale_response')
  edge.hook=null
  edge.status='ENABLED'
  assert.equal((await state()).pending,true)
  edge.status='PAUSED'
  assert.equal((await state()).pending,false)
  assert.equal(edge.calls.filter(c=>c==='mutate').length,1)
})

test('dedicated bearer and client opt-in remain mandatory without the legacy header',async t=>{
  const {edge,bindings,call,restart}=await inventory(t,undefined,false,false)
  const dedicated=bindings.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN
  delete bindings.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN
  for (const change of [{},{TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN:edge.access},
    {TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN:dedicated,TRIVET_GOOGLE_LOGIN_CUSTOMER_ID:'invalid'}]) {
    Object.assign(bindings,change)
    await restart()
    assert.equal((await call('google:pause',write,pause)).code,'network_not_connected')
    assert.equal((await call('google:inspect',read,selection)).code,'network_not_connected')
  }
  delete bindings.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID
  bindings.TRIVET_GOOGLE_PAUSE_CUSTOMER_ID='1234567891'
  await restart()
  assert.equal((await call('google:pause',write,pause)).code,'forbidden')
  assert.deepEqual(edge.calls,[])
})

test('retirement during monthly OAuth prevents Search',async t=>{
  const {edge,credential,call}=await inventory(t,undefined,true,false)
  const reader=await credential('campaigns:read')
  edge.hook=()=>reader.retire()
  assert.deepEqual((await call(reader,'campaign.read',month)).reasons,['authority_changed'])
  assert.deepEqual(edge.calls,['exchange'])
})

test('the broker selector permits explicit inventory but never switches monthly reporting to Google',async t=>{
  const {bindings,read:discover,call,edge,restart}=await inventory(t,undefined,false,false)
  bindings.TRIVET_AD_NETWORK='http'
  await restart()
  assert.equal((await call('campaigns:read','campaign.read',month)).status,'no_source')
  assert.deepEqual(edge.calls,[])
  assert.equal((await discover()).status,'complete')
  assert.equal((await call('google:inspect',read,selection)).state,'observed')
  assert.deepEqual(edge.calls,['metadata','inventory','inventory2','daily','daily2','inspect'])
})

test('OAuth renewal cannot promote a dedicated pause bearer to monthly reporting',async t=>{
  const {bindings,edge,restart,call}=await inventory(t,undefined,true,false)
  bindings.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN=edge.access
  await restart()
  assert.deepEqual((await call('campaigns:read','campaign.read',month)).reasons,['access_denied'])
  assert.deepEqual(edge.calls,['exchange'])
  bindings.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN=bindings.TRIVET_GOOGLE_REFRESH_TOKEN
  await restart()
  assert.equal((await call('google:pause',write,pause)).code,'network_not_connected')
  assert.deepEqual(edge.calls,['exchange'])
})

test('even a dedicated credential cannot override a Google project or account denial',async t=>{
  const {edge,call}=await inventory(t,undefined,false,false)
  edge.hook=phase=>phase==='mutate'?new Response(null,{status:403}):undefined
  const receipt=await call('google:pause',write,pause)
  assert.deepEqual([receipt.state,receipt.response],['rejected','access_denied'])
  assert.deepEqual(await call('google:pause',write,pause),receipt)
  edge.hook=()=>new Response(null,{status:403})
  assert.deepEqual((await call('campaigns:read','campaign.read',month)).reasons,['access_denied'])
  assert.equal((await call('google:inspect',read,selection)).reason,'access_denied')
  assert.deepEqual(edge.calls,['inspect','mutate','monthMetadata','inspect'])
})
