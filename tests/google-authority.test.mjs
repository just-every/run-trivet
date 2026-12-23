import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { Response } from './campaign-worker.mjs'
import { february, march, name, reporting } from './google-reporting.mjs'
import { splitHeld } from './paired.mjs'

test('sensitive review and approval run through the native door, stale evidence cannot renew',async t=>{
  const {read,policy,owner,checked,rpc,issued,queries,inspect,audit,clean} = await reporting(t)
  await policy(false,{...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]})
  assert.equal((await read()).code,'policy_blocked')
  await policy(false,heldPolicy())
  const held = await read()
  assert.equal(held.code,'approval_required')
  const path = 'approvals/'+held.approval.id
  const {approval} = await inspect(path)
  assert.deepEqual(approval.summary.arguments,february)
  const approve = (revision=approval.revision) => owner('/agents/api/'+path+'/approve',
    {method:'POST',body:JSON.stringify({revision,summary_sha256:approval.summary_sha256})})
  assert.equal((await approve(0)).status,409)
  assert.equal(issued.length,0)
  const accepted = await (await approve()).json()
  clean(accepted)
  assert.equal(accepted.approval.state,'executed')
  assert.deepEqual(await (await approve()).json(),accepted)
  assert.deepEqual([issued.length,queries.length],[1,3])
  await policy(false,{...autonomousPolicy(),reviewers:['sponsor'],rules:[
    ...autonomousPolicy().rules,{id:'reports',class:'sensitive',do:'review'}]})
  const reply = await rpc(checked,'tools/call',{name,arguments:march})
  assert.equal(reply.structuredContent.status,'complete')
  const review = reply._meta['com.runeditrun/review']
  const [saved] = (await inspect('reviews')).reviews
  assert.equal(saved.id,review.id)
  // The review of a read says who read and when, and not what was looked for.
  assert.deepEqual([saved.summary.arguments,saved.summary.withheld],[undefined,['arguments']])
  const rows = await audit()
  assert.ok(rows.some(row=>row.review?.id===review.id && row.decision==='review'))
  assert.ok(rows.some(row=>row.approval?.id===approval.id && row.outcome==='done'))
  assert.equal(issued.length,2)
})

test('a changed policy, local Pause or withdrawn consent during OAuth stops dispatch',async t=>{
  const {read,edge,policy,owner,queries,issued,audit,restart} = await reporting(t)
  const pause = async paused=>{
    const res = await owner('/agents/api/pause',{method:'POST',body:JSON.stringify({paused})})
    assert.equal(res.status,200)
  }
  edge.exchange = ()=>policy()
  assert.equal((await read()).code,'unauthenticated')
  edge.exchange = ()=>pause(true)
  assert.equal((await read()).code,'agents_paused')
  assert.equal((await read()).code,'agents_paused')
  await pause(false)
  const [{consent}] = await audit()
  assert.ok(consent)
  edge.exchange = ()=>policy(false,undefined,{agents:[],consents:[consent]})
  assert.equal((await read()).code,'consent_revoked')
  await restart()
  assert.equal((await read()).code,'unauthenticated')
  assert.deepEqual([issued.length,queries.length],[3,0])
})

test('elapsed lifetime renews within a report, withdrawal on a 401 stops another exchange',async t=>{
  const {read,edge,owner,issued,queries,restart,audit} = await reporting(t)
  edge.exchange=reply=>{ if (issued.length===1) reply.expires_in=1 }
  edge.search=async ()=>{ if (queries.length===1) await sleep(1100) }
  assert.equal((await read()).status,'complete')
  assert.deepEqual(queries.map(q=>q.index),[1,2,2])
  edge.search=async ()=>{
    const response=await owner('/agents/api/agents/planner/revoke',{method:'POST',body:'{}'})
    assert.equal(response.status,200)
    return new Response(null,{status:401})
  }
  assert.equal((await read()).code,'unauthenticated')
  await restart()
  assert.equal((await read()).code,'unauthenticated')
  assert.deepEqual([issued.length,queries.length],[3,4])
  await audit()
})

test('Business Stop during renewal leaves no spend or reusable access',async t=>{
  const {read,edge,issued,queries,stop,restart,audit} = await reporting(t)
  edge.exchange=stop
  const interrupted=await read()
  assert.deepEqual([interrupted.code,interrupted.status,interrupted.spendMicros],
    ['sponsor_unavailable',undefined,undefined])
  await restart()
  assert.equal((await read()).code,'unauthenticated')
  assert.deepEqual([issued.length,queries.length],[1,0])
  await audit()
})

test('approved report collection returns fresh numbers with the original receipt only on success',async t=>{
  const {checked,edge,issued,queries,owner,policy,inspect,database,restart,credential,freshConsent} = await reporting(t)
  await policy(false,heldPolicy())
  const read = async requestState => (await checked('tools/call',{name,arguments:february,requestState})).json()
  const waiting = await read()
  withheld(waiting,'approval_required')
  const {requestState} = waiting.result
  const id = waiting.result._meta['com.runeditrun/error'].approval.id
  await restart()
  withheld(await read(requestState),'approval_required')
  assert.equal(issued.length,0)
  const {approval:{revision,summary_sha256}} = await inspect('approvals/'+id)
  const response = await owner('/agents/api/approvals/'+id+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})
  assert.equal((await response.json()).approval.state,'executed')
  const db = await database()
  const retained = async () => JSON.parse(await db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(id).first('result'))
  const original = await retained()
  assert.equal(original.result.spendMicros,'7200000')
  edge.search = page=>{ page.results[0].metrics.costMicros='9123456' }
  const fresh = (await read(requestState)).result
  assert.equal(fresh.structuredContent.spendMicros,'9123456')
  const receipt = fresh._meta['com.runeditrun/receipt']
  assert.equal(receipt.id,original.receipt.id)
  assert.equal(receipt.decision_id,original.receipt.decision_id)
  assert.equal(receipt.approval_id,id)
  assert.deepEqual(queries.map(q=>q.index),[1,1,1,2,2,2])
  edge.exchange = ()=>new Response(null,{status:403})
  const failed = await read(requestState)
  withheld(failed,'read_failed')
  assert.deepEqual(failed.result._meta['com.runeditrun/error'].reasons,['refresh_denied'])
  assert.deepEqual([issued.length,queries.length],[3,6])
  assert.deepEqual(await retained(),original)

  // A person can answer after the asking bearer is gone, so a later one with its own consent collects the report.
  edge.exchange = edge.search = null
  freshConsent()
  const later = await credential('campaigns:read')
  const collect = async () => (await later('tools/call',{name,arguments:february,requestState})).json()
  const collected = (await collect()).result
  assert.equal(collected.structuredContent.spendMicros,'7200000')
  assert.deepEqual(collected._meta['com.runeditrun/receipt'],receipt)
  const asked = queries.length
  await policy(false,heldPolicy(),{agents:[],consents:[later.consent]})
  withheld(await collect(),'unauthenticated')
  assert.equal(queries.length,asked)
})

async function approveReport(pending,inspect,owner) {
  const path='approvals/'+pending.result._meta['com.runeditrun/error'].approval.id
  const {approval:{revision,summary_sha256}}=await inspect(path)
  const response=await owner('/agents/api/'+path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})
  assert.equal((await response.json()).approval.state,'executed')
}

function withheld(answer,code) {
  assert.equal(answer.result?._meta?.['com.runeditrun/error']?.code ?? answer.error?.data.code,code)
  assert.equal(answer.result?.structuredContent,undefined)
  assert.ok(!answer.result?.content?.some(item=>item.type==='resource_link'))
  assert.equal(answer.result?._meta?.['com.runeditrun/receipt'],undefined)
  const {rest,request = ''} = splitHeld(answer)
  for (const part of [JSON.stringify(rest),request])
    assert.doesNotMatch(part,/Garden|7200000|9123456|historyCsv|spendMicros|costMicros|measure|com.runeditrun\/receipt/)
}

test('collection needs the saved scopes and both live bearers through the last Search',async t=>{
  const {policy,credential,owner,inspect,edge,queries,restart,clean}=await reporting(t)
  await policy(false,heldPolicy())
  const issue=()=>credential('campaigns:read budgets:read')
  const original=await issue()
  const read=async (who,requestState)=>{
    const answer=await (await who('tools/call',{name,arguments:february,requestState})).json()
    clean(answer)
    return answer
  }
  const pending=await read(original)
  withheld(pending,'approval_required')
  const {requestState}=pending.result
  await approveReport(pending,inspect,owner)
  await restart()
  const collect=who=>read(who,requestState)
  withheld(await collect(await credential('campaigns:read')),'insufficient_scope')
  assert.equal(queries.length,3)
  const polling=await issue()
  const first=(await collect(polling)).result
  assert.equal(first.structuredContent.spendMicros,'7200000')
  const receipt=first._meta['com.runeditrun/receipt']
  assert.ok(receipt.id)
  let retire=polling.retire
  edge.search=async page=>{
    page.results[0].metrics.costMicros='9123456'
    if (page.results[0].campaign && retire) await retire()
  }
  withheld(await collect(polling),'unauthenticated')
  assert.equal(queries.length,9)
  retire=null
  const sibling=await issue()
  const fresh=(await collect(sibling)).result
  assert.equal(fresh.structuredContent.spendMicros,'9123456')
  assert.deepEqual(fresh._meta['com.runeditrun/receipt'],receipt)
  retire=original.retire
  withheld(await collect(sibling),'approval_authority_lost')
  await restart()
  withheld(await collect(await issue()),'approval_authority_lost')
  assert.equal(queries.length,15)
})

test('withdrawal on the final page withholds the report and fresh consent allows a new read',async t=>{
  const {checked,credential,edge,queries,policy,audit,freshConsent,restart}=await reporting(t)
  const read=async who=>(await who('tools/call',{name,arguments:february})).json()
  assert.equal((await read(checked)).result.structuredContent.spendMicros,'7200000')
  const [{consent}]=await audit()
  assert.ok(consent)
  edge.search=async page=>{
    if (page.results[0].campaign) await policy(false,undefined,{agents:[],consents:[consent]})
  }
  withheld(await read(checked),'consent_revoked')
  await restart()
  edge.search=null
  withheld(await read(await credential('campaigns:read')),'unauthenticated')
  assert.equal(queries.length,6)
  freshConsent()
  assert.equal((await read(await credential('campaigns:read'))).result.structuredContent.spendMicros,'7200000')
  withheld(await read(checked),'unauthenticated')
  assert.equal(queries.length,9)
})

test('local Pause during collection closes the approved read even after resume',async t=>{
  const {checked,policy,owner,inspect,edge,queries,restart}=await reporting(t)
  await policy(false,heldPolicy())
  const read=async requestState=>(await checked('tools/call',{name,arguments:february,requestState})).json()
  const pending=await read()
  withheld(pending,'approval_required')
  const {requestState}=pending.result
  await approveReport(pending,inspect,owner)
  const pause=async paused=>assert.equal((await owner('/agents/api/pause',
    {method:'POST',body:JSON.stringify({paused})})).status,200)
  edge.search=async page=>{ if (page.results[0].campaign) await pause(true) }
  withheld(await read(requestState),'approval_authority_lost')
  assert.equal(queries.length,6)
  await restart()
  await pause(false)
  withheld(await read(requestState),'approval_authority_lost')
  withheld(await read(),'approval_required')
  assert.equal(queries.length,6)
})
