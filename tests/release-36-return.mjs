// The update from the published 0.1.36 to this version, the way back and the return, on one store. Only the ad network is simulated.
//   TRIVET_PARENT_36=/path/to/0.1.36/dist/server node --experimental-strip-types --test tests/release-36-return.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import network from './ad-network.mjs'
import { campaignWorker, Request } from './campaign-worker.mjs'
import { month } from './month.mjs'

const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const ad = key => ({key,name:'Garden '+key,currency:'USD',dailyBudgetMicros:20_000_000,capMicros:100_000_000,startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})
const proposal = {month:day(40).slice(0,7),newSpendMicros:0,rationale:'Nothing new to buy next month.',revisit:day(30)}

test('0.1.36 people, access and requests survive the update, the way back and the return',async t => {
  const server = process.env.TRIVET_PARENT_36
  assert.ok(server,'Set TRIVET_PARENT_36 to the built dist/server of 0.1.36')
  const migrations = spec.migrations.slice(0,32), added = spec.migrations.slice(32)
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0032_agent_standing_approvals.sql',['0033_orders.sql','0034_business_open.sql','0035_lost_purchases.sql','0036_staged_comparisons.sql','0037_erased_events.sql','0038_refund_revision.sql']])
  let bought = 0
  const {call,policy,owner,database,restart,claimed,operator,send,origin} = await campaignWorker(t,async request => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/campaigns') bought++
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true,{}, {server,migrations})
  const ok = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  const decide = async (person,id) => {
    const path = '/agents/api/approvals/'+id, {approval:{revision,summary_sha256}} = await (await person(path)).json()
    const answer = await (await person(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    return answer.approval?.state ?? answer.code
  }
  const {controlMicros,month:first,...shared} = month
  const files = {...shared,source:'Old tool',accountCsv:`Month,Cost\n${first},725`,
    historyCsv:month.historyCsv.split('\n').map((line,i) => line+(i ? ','+first : ',Month')).join('\n')}
  const holds = async key => {
    const asked = {
      buy:['campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad(key),idempotency_key:key+'-buy'}],
      budget:['budgets:write','budget.save',{proposal:{...proposal,rationale:key},idempotency_key:key+'-budget'}],
      forget:['decisions:write','person.delete',{person:[key+'@customer.example'],idempotency_key:key+'-forget'}],
    }
    const waiting = {}
    for (const [name,args] of Object.entries(asked)) {
      const answer = await call(...args)
      assert.equal(answer.code,'approval_required',name+JSON.stringify(answer))
      waiting[name] = {id:answer.approval.id,again:() => call(...args)}
    }
    return waiting
  }
  const answers = async waiting => {
    const said = {}
    for (const [name,{id}] of Object.entries(waiting)) said[name] = await decide(owner,id)
    return said
  }
  // The strict policy also holds every read, so the reads in between run under an open one.
  const openly = async run => { await policy(false,autonomousPolicy()); await run(); await policy(false,heldPolicy()) }
  const active = async () => assert.equal((await ok('campaigns:read','campaign.read',{id:campaign.id})).campaign.network_state.status,'active')
  // The page of a purchase says more in this version. A yes to one that the other version asked for closes it, and nothing is bought.
  const yes = {buy:'executed',budget:'executed',forget:'executed'}, crossed = {...yes,buy:'refused'}
  /** A call with an own key, which no Business signed. */
  const mcp = async (token,name,args) => {
    const response = await send(new Request(origin+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'trivet.'+name,arguments:args}})}))
    const {result} = await response.json()
    return {status:response.status,...result?._meta?.['com.runeditrun/error'],result:result?.structuredContent}
  }
  // What the updated store has to keep, whichever version runs.
  const people = async () => (await (await database()).prepare('SELECT id,email,display_name,role,status,version FROM oa_operators ORDER BY id').all()).results
  const staff = {admin:crypto.randomUUID(),gone:crypto.randomUUID()}

  // 0.1.36 with an owner, an administrator, somebody who left, a paired agent, a month, a campaign and requests that wait.
  {
    const db = await database()
    for (const [name,id] of Object.entries(staff))
      await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'admin',?,?)")
        .bind(id,name+'@example.com',name,name === 'gone' ? 'inactive' : 'active',Date.now()).run()
  }
  const team = await people()
  assert.deepEqual(team.map(row => row.role).sort(),['admin','admin','owner'])
  assert.equal((await ok('decisions:write','history.import',{...files,idempotency_key:'first'})).saved,1)
  const {campaign} = await ok('campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad('before'),idempotency_key:'before'})
  // An answer that is kept for the agent and names a customer.
  await ok('budgets:write','budget.save',{proposal:{...proposal,rationale:'Ann Leeward ordered twice.'},idempotency_key:'named'})
  await ok('budgets:write','budget.save',{proposal:{...proposal,rationale:'Bo Winder ordered twice.'},idempotency_key:'named-too'})
  assert.equal((await owner('/agents/keys')).status,404)
  await policy(false,heldPolicy())
  const old = await holds('old'), untouched = await holds('untouched')

  // The update.
  const db = await database()
  for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s)))
  await restart()
  assert.deepEqual(await people(),team)
  // The session of before still reads. The first yes asks the owner to open Trivet from the Business once.
  assert.equal((await claimed('/agents')).status,200)
  assert.equal(await decide(claimed,old.buy.id),'person_proof_required')
  assert.deepEqual(await answers(old),crossed)
  assert.equal(bought,1)
  // The paired agent goes on with the access its Business gave it.
  await openly(active)
  const admin = await operator(staff.admin)
  assert.equal((await admin('/agents')).status,200)
  assert.equal((await admin('/agents/keys')).status,403)
  const make = async (access,name) => {
    const response = await owner('/agents/api/keys',{method:'POST',body:JSON.stringify({name,access,days:30})})
    assert.equal(response.status,201)
    return (await response.json()).key
  }
  const look = await make('look','Reader'), work = await make('work','Buyer')
  const reads = async () => assert.equal((await mcp(look.token,'campaign.read',{})).result.campaigns.length,bought)
  await openly(reads)
  const request = {op:'create',launch:true,campaign:ad('own'),idempotency_key:'own'}
  const asked = await mcp(work.token,'campaign.apply',request)
  assert.equal(asked.code,'approval_required')
  const waiting = await holds('new'), kept = await holds('kept')

  // The way back, with the added tables still there.
  await restart(server)
  assert.deepEqual(await people(),team)
  assert.equal((await owner('/agents')).status,200)
  assert.equal((await owner('/agents/keys')).status,404)
  for (const {token} of [look,work]) assert.equal((await mcp(token,'campaign.read',{})).status,401)
  await openly(active)
  assert.deepEqual(await answers(waiting),crossed)
  assert.equal(bought,1)
  await policy(false,autonomousPolicy())
  // It deletes a customer, also one whom an answer it keeps for the agent names.
  const ann = {person:['Ann Leeward']}
  assert.equal((await ok('decisions:read','person.find',ann)).found,true)
  assert.equal((await ok('decisions:write','person.delete',{...ann,idempotency_key:'forget-ann'})).left.none,true)
  assert.equal((await ok('decisions:read','person.find',ann)).found,false)
  await policy(false,heldPolicy())

  // The return. The keys work again until their day, and what nobody answered meanwhile runs once.
  await restart()
  assert.deepEqual(await people(),team)
  await openly(reads)
  assert.deepEqual(await answers(kept),yes)
  assert.deepEqual(await answers(untouched),crossed)
  assert.equal(await decide(owner,asked.approval.id),'executed')
  assert.equal((await mcp(work.token,'campaign.apply',request)).result.state,'applied')
  assert.equal(bought,3)
  await policy(false,autonomousPolicy())
  const bo = {person:['Bo Winder']}
  assert.equal((await ok('decisions:write','person.delete',{...bo,idempotency_key:'forget-bo'})).left.none,true)
  assert.equal((await ok('decisions:read','person.find',{person:[...ann.person,...bo.person]})).found,false)
  // A change of the owner's access ends every key they made.
  await (await database()).prepare("UPDATE oa_operators SET version=version+1 WHERE role='owner'").run()
  assert.equal((await mcp(look.token,'campaign.read',{})).status,401)
})
