import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heldPolicy, autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { campaignWorker } from './campaign-worker.mjs'
import { proposal, splitHeld } from './paired.mjs'
import { month } from './month.mjs'

const decision = 'com.runeditrun/decision'
const receipt = 'com.runeditrun/receipt'
const failure = 'com.runeditrun/error'
const privateValues = /7123456789|725000000|Payroll integrations|Free templates|discovery|historyCsv":|evidenceCsv":|"measure"|com.runeditrun\/receipt/
const blocked = {...autonomousPolicy(),rules:[{id:'stop',class:'*',do:'blocked'}]}

function withheld(response,code) {
  const body = response.error?.data ?? response.result
  assert.equal(body.code ?? body._meta?.[failure]?.code,code)
  assert.equal(body.structuredContent,undefined)
  const {rest,request = ''} = splitHeld(response)
  assert.doesNotMatch(JSON.stringify(rest),privateValues)
  assert.doesNotMatch(request,privateValues)
  for (const item of body._meta?.[decision]?.classes ?? []) assert.deepEqual(item.facts,{})
  return body.approval ?? body._meta?.[failure]?.approval
}

async function review(owner,id,action) {
  const path = '/agents/api/approvals/'+id
  const {approval} = await (await owner(path)).json()
  if (!action) return approval
  const {revision,summary_sha256} = approval
  const response = await owner(path+'/'+action,{method:'POST',body:JSON.stringify({revision,summary_sha256})})
  assert.equal(response.status,200)
  return (await response.json()).approval
}

test('only a successful collection returns the original monthly receipt and evidence',async t=>{
  const {credential,owner,database,policy,restart,call,stop} = await campaignWorker(t)
  let client = await credential('decisions:write')
  const record = async args => (await client('tools/call',{name:'trivet.decision.record',arguments:args})).json()
  const malformed = await record({...month,idempotency_key:'malformed',historyCsv:month.historyCsv+'\n"private'})
  withheld(malformed,'invalid_arguments')
  assert.doesNotMatch(JSON.stringify(malformed),/private|incomplete|quoted CSV/)
  const a = {...month,idempotency_key:'accepted'}
  const b = {...month,idempotency_key:'declined',evidenceCsv:month.evidenceCsv.split('\n').slice(0,3).join('\n')}
  await policy(false,heldPolicy())
  const first = withheld(await record(a),'approval_required')
  const second = withheld(await record(b),'approval_required')
  const original = await review(owner,first.id)
  const measure = row => row.classes[0].facts.measure
  assert.notEqual(measure(original),measure(await review(owner,second.id)))
  assert.match(original.summary.target.name,/7123456789/)
  await restart()
  assert.deepEqual(await review(owner,first.id),original)
  assert.equal(withheld(await record(a),'approval_required').id,first.id)
  assert.equal((await review(owner,second.id,'reject')).state,'rejected')
  withheld(await record(b),'approval_rejected')
  assert.equal((await review(owner,first.id,'approve')).state,'executed')
  const db = await database()
  const evidence = async () => (await db.prepare(`SELECT result,saved,
    (SELECT json_group_array(classes) FROM agent_door_usage WHERE json_extract(classes,'$[0].class')='sensitive') AS usage,
    (SELECT count(*) FROM trivet_decisions) AS decisions FROM agent_door_approvals WHERE id=?`).bind(first.id).first())
  const prior = await evidence()
  assert.equal(prior.decisions,1)
  assert.equal(JSON.parse(prior.saved).nativeCommitted,1)
  assert.deepEqual(JSON.parse(prior.usage).map(row=>JSON.parse(row)[0].facts.measure),[measure(original)])
  const saved = JSON.parse(prior.result)
  const {result} = await record(a)
  // The door adds its line about outside words to the answer and not to the stored result.
  const answered = ({structuredContent:{_notice,...rest}}) => { assert.match(_notice,/words from people outside the company/); return rest }
  assert.deepEqual(answered(result),saved.result)
  assert.equal(result._meta[receipt].id,saved.receipt.id)
  assert.equal(result._meta[receipt].decision_id,original.decision_id)
  assert.equal(result._meta[receipt].decision.classes[0].facts.measure,measure(original))
  assert.notEqual(result._meta[decision].id,original.decision_id)
  const {events} = await call('events:read','events.list',{})
  const approvals = events.filter(e=>e.type.startsWith('approval.'))
  assert.equal(approvals.length,4)
  assert.doesNotMatch(JSON.stringify(events),privateValues)
  for (const event of approvals) assert.deepEqual(event.classes,[{class:'sensitive'}])
  await client.retire()
  withheld(await record(a),'unauthenticated')
  client = await credential('decisions:write')
  const collected = (await record(a)).result
  assert.deepEqual(answered(collected),saved.result)
  assert.deepEqual(collected._meta[receipt],result._meta[receipt])
  assert.deepEqual(await evidence(),prior)
  await policy(false,blocked)
  withheld(await record(a),'policy_blocked')
  await policy(true)
  withheld(await record(a),'agents_paused')
  await stop()
  withheld(await record(a),'unauthenticated')
  assert.deepEqual(await evidence(),prior)
})

test('resource approval rechecks current access and withholds classification on refusal',async t=>{
  const {credential,owner,policy,call} = await campaignWorker(t)
  const {id} = await call('decisions:write','decision.record',{...month,idempotency_key:'resource'})
  const client = await credential('decisions:read')
  const read = async requestState => (await client('resources/read',{uri:'trivet://decision/'+id,requestState})).json()
  await policy(false,heldPolicy())
  const pending = await read()
  const approval = withheld(pending,'approval_required')
  const {requestState} = pending.error.data
  assert.ok(requestState)
  assert.equal((await review(owner,approval.id,'approve')).state,'executed')
  const collected = await read(requestState)
  assert.match(collected.result.contents[0].text,/Payroll integrations/)
  assert.ok(collected.result._meta[decision].classes[0].facts.measure>1)
  await policy(false,blocked)
  withheld(await read(),'policy_blocked')
  // The approved read is decided again under the policy in force, which now forbids it.
  withheld(await read(requestState),'policy_blocked')
})

test('retiring the original bearer closes modern read and write holds across restart',async t=>{
  const {credential,owner,policy,restart,database} = await campaignWorker(t)
  await policy(false,heldPolicy())
  const issue = () => credential('decisions:read decisions:write')
  const client = await issue()
  const version = '2026-07-28'
  const modern = async (send,name,args,requestState) => (await send('tools/call',{
    name,arguments:args,requestState,_meta:{'io.modelcontextprotocol/protocolVersion':version},
  },{'mcp-method':'tools/call','mcp-name':name,'mcp-protocol-version':version})).json()
  const read = send => state => modern(send,'trivet.decision.compare',month,state)
  const write = send => modern(send,'trivet.decision.record',{...month,idempotency_key:'retired'})
  const held = await read(client)()
  const pending = await write(client)
  for (const reply of [held,pending]) {
    assert.equal(reply.result.resultType,'input_required')
    const {rest,request} = splitHeld(reply)
    for (const part of [JSON.stringify(rest),request]) assert.doesNotMatch(part,privateValues)
  }
  const handle = reply => reply.result._meta['com.runeditrun/approval'].id
  assert.equal((await review(owner,handle(held),'approve')).state,'executed')
  const fresh = await issue()
  const retry = () => read(fresh)(held.result.requestState)
  const success = (await retry()).result
  assert.equal(success._meta[receipt].approval_id,handle(held))
  assert.match(JSON.stringify(success.structuredContent),/Payroll integrations/)
  await client.retire()
  await restart()
  withheld(await write(client),'unauthenticated')
  withheld(await retry(),'approval_authority_lost')
  withheld(await write(fresh),'approval_authority_lost')
  assert.equal((await review(owner,handle(pending),'approve')).code,'approval_authority_lost')
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM trivet_decisions').first('n'),0)
})

test('a stale approved budget revision rolls back the marker and dependent event',async t=>{
  const {call,owner,database,policy} = await campaignWorker(t)
  const save = args => call('budgets:write','budget.save',args)
  const {id:previousId} = await save({proposal,idempotency_key:'base'})
  await policy(false,heldPolicy())
  const held = key => save({proposal,previousId,idempotency_key:key})
  const first = await held('first'), second = await held('second')
  assert.equal((await review(owner,first.approval.id,'approve')).state,'executed')
  const refused = await review(owner,second.approval.id,'approve')
  assert.deepEqual([refused.state,refused.code],['refused','conflict'])
  assert.equal((await held('second')).code,'conflict')
  const db = await database()
  assert.deepEqual(await db.prepare(`SELECT
    (SELECT count(*) FROM trivet_budget_drafts) AS drafts,
    (SELECT count(*) FROM agent_door_events WHERE json_extract(event,'$.type')='budget.saved') AS events,
    json_extract(saved,'$.nativeCommitted') AS committed,
    json_extract(result,'$.receipt') AS receipt FROM agent_door_approvals WHERE id=?`)
    .bind(second.approval.id).first(),{drafts:2,events:2,committed:null,receipt:null})
})
