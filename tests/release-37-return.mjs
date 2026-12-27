// The update from the published 0.1.37 to this version, the way back and the return, on one store. Only the ad network is simulated.
//   TRIVET_PARENT_37=/path/to/0.1.37/dist/server node --experimental-strip-types --test tests/release-37-return.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import network from './ad-network.mjs'
import { campaignWorker, Request } from './campaign-worker.mjs'
import { month } from './month.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const ad = key => ({key,name:'Garden '+key,currency:'USD',dailyBudgetMicros:usd(20),capMicros:usd(100),startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})
const nothing = {month:day(40).slice(0,7),newSpendMicros:0,rationale:'Nothing new to buy next month.',revisit:day(30)}
const outside = {source:'Old agency',through:day(0),spentMicros:usd(300),promisedMicros:usd(200),limitMicros:usd(900)}

// What a yes does to a request that the other version opened. The words of an ad request and of every amount are new
// here, so in either direction such a request closes, nothing is bought or saved and the agent asks again.
const crossed = {buy:'refused',change:'refused',lost:'refused',outside:'refused',import:'refused',record:'refused',budget:'executed',forget:'executed'}
const all = Object.fromEntries(Object.keys(crossed).map(name => [name,'executed']))

test('0.1.37 purchases, keys and requests survive the update, the way back and the return',async t => {
  const server = process.env.TRIVET_PARENT_37
  assert.ok(server,'Set TRIVET_PARENT_37 to the built dist/server of 0.1.37')
  const migrations = spec.migrations.slice(0,35), added = spec.migrations.slice(35)
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0035_lost_purchases.sql',['0036_staged_comparisons.sql','0037_erased_events.sql','0038_refund_revision.sql']])
  const hidden = new Set(), {controlMicros:_,month:past,...shared} = month
  const files = {...shared,source:'Old tool',accountCsv:`Month,Cost\n${past},725`,
    historyCsv:month.historyCsv.split('\n').map((line,i) => line+(i ? ','+past : ',Month')).join('\n')}
  let bought = 0, sheets = 0
  const {call,policy,owner,database,restart,signIn,send,origin} = await campaignWorker(t,async request => {
    const url = new URL(request.url), asked = url.searchParams.get('requestId')
    if (request.method === 'POST' && url.pathname === '/campaigns') bought++
    if (asked && hidden.has(asked)) return Response.json({campaigns:[]})
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true,{},{server,migrations})
  await signIn()
  const ok = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  const apply = (key,args) => call('campaigns:write','campaign.apply',{...args,idempotency_key:key})
  const buy = (key,launch = true) => apply(key,{op:'create',launch,campaign:ad(key)})
  const decide = async id => {
    const path = '/agents/api/approvals/'+id, {approval:{revision,summary_sha256}} = await (await owner(path)).json()
    const answer = await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    return answer.approval?.state ?? answer.code
  }
  const {reviewers:_reviewers,...strict} = heldPolicy(), every = {...strict,rules:strict.rules.filter(rule => rule.do === 'approval')}
  const openly = async run => { await policy(false,autonomousPolicy()); const result = await run(); await policy(false,every); return result }
  /** An order whose answer was lost, last looked for two days ago and not known to the network. */
  const lose = async key => {
    network.failNext('create')
    const {state,campaign:{id}} = await buy(key)
    assert.equal(state,'unknown')
    hidden.add(id)
    await (await database()).prepare('INSERT INTO trivet_lost_purchases(campaign,first_empty,last_empty,lookups) VALUES(?,?,?,48)')
      .bind(id,new Date(Date.now()-2*864e5).toISOString(),new Date().toISOString()).run()
    return id
  }
  /** Records for one set of requests, then the call of each kind. */
  const prepare = async set => {
    const {campaign:{id}} = await buy(set+'-running'), lost = await lose(set+'-lost'), n = ++sheets
    // Every set has its own accounts and customers.
    const of = (kind,value) => JSON.parse(JSON.stringify(value).replaceAll(month.account,`71234${n}000${kind}`).replaceAll(/A(\d),D/g,set+kind+'$1,D'))
    return {
      buy:() => buy(set+'-buy'),
      change:() => apply(set+'-change',{op:'change',id,revision:1,set:{capMicros:usd(120)}}),
      lost:() => apply(set+'-close',{op:'close',id:lost}),
      outside:() => call('budgets:write','budget.save',{proposal:{...nothing,month:day(0).slice(0,7),currency:'USD',rationale:set,outside},idempotency_key:set+'-outside'}),
      import:() => call('decisions:write','history.import',{...of(1,files),idempotency_key:set+'-import'}),
      record:() => call('decisions:write','decision.record',{...of(2,month),idempotency_key:set+'-record'}),
      budget:() => call('budgets:write','budget.save',{proposal:{...nothing,rationale:set},idempotency_key:set+'-budget'}),
      forget:() => call('decisions:write','person.delete',{person:[set+'@customer.example'],idempotency_key:set+'-forget'}),
    }
  }
  const wait = async calls => {
    const waiting = {}
    for (const [name,ask] of Object.entries(calls)) {
      const answer = await ask()
      assert.equal(answer.code,'approval_required',name+JSON.stringify(answer))
      waiting[name] = answer.approval.id
    }
    return waiting
  }
  const answers = async waiting => {
    const said = {}
    for (const [name,id] of Object.entries(waiting)) said[name] = await decide(id)
    return said
  }
  const mcp = async (token,name,args) => {
    const response = await send(new Request(origin+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'trivet.'+name,arguments:args}})}))
    const {result} = await response.json()
    return {status:response.status,...result?._meta?.['com.runeditrun/error'],result:result?.structuredContent}
  }
  const committed = async () => {
    const {commitments:[row]} = await openly(() => ok('campaigns:read','campaign.read',{}))
    return {open:row.openCapMicros,lost:row.closedAsLost?.campaigns.length ?? 0,unconfirmed:row.unconfirmedPurchases}
  }

  // 0.1.37 with a purchase closed as lost, one whose answer was lost, the owner's own keys and requests that wait.
  const closed = await lose('closed')
  assert.equal((await apply('closed-close',{op:'close',id:closed})).state,'closed')
  const make = async access => {
    const response = await owner('/agents/api/keys',{method:'POST',body:JSON.stringify({name:access,access,days:30})}), body = await response.text()
    assert.equal(response.status,201,body)
    return JSON.parse(body).key
  }
  const look = await make('look'), stopped = await make('look')
  const end = await owner('/agents/api/agents/'+encodeURIComponent(stopped.agent)+'/revoke',{method:'POST',body:'{}'})
  assert.ok(end.ok,`${end.status} ${await end.text()}`)
  const keys = async () => {
    await openly(async () => assert.equal((await mcp(look.token,'campaign.read',{})).status,200))
    assert.equal((await mcp(stopped.token,'campaign.read',{})).status,401)
  }
  await keys()
  const sets = {old:await openly(() => prepare('old')),untouched:await openly(() => prepare('untouched'))}
  const old = await wait(sets.old), untouched = await wait(sets.untouched), before = bought
  const saved = await committed()
  assert.deepEqual(saved,{open:usd(400),lost:1,unconfirmed:undefined})

  // The update adds one table, and nobody signs in again.
  const db = await database()
  for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s)))
  await restart()
  await keys()
  assert.deepEqual(await committed(),{...saved,unconfirmed:2})
  assert.deepEqual(await answers(old),crossed)
  assert.equal(bought,before)
  // The agent asks again, and each runs once.
  const again = await wait({buy:() => buy('again-buy'),lost:() => apply('again-close',{op:'close',id:[...hidden][1]})})
  assert.deepEqual(await answers(again),{buy:'executed',lost:'executed'})
  assert.equal(bought,before+1)
  assert.equal((await committed()).lost,2)
  sets.new = await openly(() => prepare('new'))
  sets.kept = await openly(() => prepare('kept'))
  const waiting = await wait(sets.new), kept = await wait(sets.kept), after = bought, here = await committed()

  // The way back, on the same store.
  await restart(server)
  await keys()
  assert.deepEqual(await committed(),{...here,unconfirmed:undefined})
  assert.deepEqual(await answers(waiting),crossed)
  assert.equal(bought,after)

  // The return. What nobody answered meanwhile is good again and runs once.
  await restart()
  await keys()
  assert.deepEqual(await answers(kept),all)
  assert.deepEqual(await answers(untouched),crossed)
  assert.equal(bought,after+1)
  assert.equal((await committed()).lost,3)
  // What turns up counts again at once.
  hidden.delete(closed)
  await openly(() => ok('campaigns:read','campaign.read',{id:closed}))
  assert.equal((await committed()).lost,2)
})
