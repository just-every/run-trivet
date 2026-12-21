import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { Response } from './campaign-worker.mjs'
import { february, march, name, reporting } from './google-reporting.mjs'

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
  assert.deepEqual(saved.summary.arguments,march)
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
  assert.deepEqual((await read()).reasons,['authority_changed'])
  edge.exchange = ()=>pause(true)
  assert.deepEqual((await read()).reasons,['authority_changed'])
  assert.equal((await read()).code,'agents_paused')
  await pause(false)
  const [{consent}] = await audit()
  assert.ok(consent)
  edge.exchange = ()=>policy(false,undefined,{agents:[],consents:[consent]})
  assert.deepEqual((await read()).reasons,['authority_changed'])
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
  assert.deepEqual((await read()).reasons,['authority_changed'])
  await restart()
  assert.equal((await read()).code,'unauthenticated')
  assert.deepEqual([issued.length,queries.length],[3,4])
  await audit()
})

test('Business Stop during renewal leaves no spend or reusable access',async t=>{
  const {read,edge,issued,queries,stop,restart,audit} = await reporting(t)
  edge.exchange=stop
  const interrupted=await read()
  assert.deepEqual([interrupted.status,interrupted.reasons,interrupted.spendMicros],
    ['read_failed',['authority_changed'],undefined])
  await restart()
  assert.equal((await read()).code,'unauthenticated')
  assert.deepEqual([issued.length,queries.length],[1,0])
  await audit()
})

test('approved report collection returns fresh numbers with the original receipt only on success',async t=>{
  const {checked,edge,issued,queries,owner,policy,inspect,database,restart} = await reporting(t)
  await policy(false,heldPolicy())
  const read = async requestState => (await checked('tools/call',{name,arguments:february,requestState})).json()
  const hidden = (response,code) => {
    assert.equal(response.result._meta['com.runeditrun/error'].code,code)
    assert.equal(response.result.structuredContent,undefined)
    assert.doesNotMatch(JSON.stringify(response),/7200000|9123456|Garden|spendMicros|costMicros|measure|com.runeditrun\/receipt/)
  }
  const waiting = await read()
  hidden(waiting,'approval_required')
  const {requestState} = waiting.result
  const id = waiting.result._meta['com.runeditrun/error'].approval.id
  await restart()
  hidden(await read(requestState),'approval_required')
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
  hidden(failed,'read_failed')
  assert.deepEqual(failed.result._meta['com.runeditrun/error'].reasons,['refresh_denied'])
  assert.deepEqual([issued.length,queries.length],[3,6])
  assert.deepEqual(await retained(),original)
})
