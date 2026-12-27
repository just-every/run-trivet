// The update from the published 0.1.38 to this version, the way back and the return, on one store. Only the ad network is simulated.
//   TRIVET_PARENT_38=/path/to/0.1.38/dist/server node --experimental-strip-types --test tests/release-38-return.mjs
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
const kinds = ['buy','change','lost','outside','import','record','budget','forget']
// The tool is the same on both sides, so every request that waits stays good in either direction.
const all = Object.fromEntries(kinds.map(name => [name,'executed']))

test('0.1.38 records, keys, Pause and waiting requests survive the update, the way back and the return',async t => {
  const server = process.env.TRIVET_PARENT_38
  assert.ok(server,'Set TRIVET_PARENT_38 to the built dist/server of 0.1.38')
  const migrations = spec.migrations.slice(0,36), added = spec.migrations.slice(36)
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0036_staged_comparisons.sql',['0037_erased_events.sql','0038_refund_revision.sql']])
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
  const apply = (key,args) => call('campaigns:write','campaign.apply',{...args,idempotency_key:key})
  const buy = key => apply(key,{op:'create',launch:true,campaign:ad(key)})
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
  /** One waiting request of every kind, each with accounts and customers of its own. */
  const wait = async set => {
    const {id,lost} = await openly(async () => ({id:(await buy(set+'-running')).campaign.id,lost:await lose(set+'-lost')})), n = ++sheets
    const of = (kind,value) => JSON.parse(JSON.stringify(value).replaceAll(month.account,`71234${n}000${kind}`).replaceAll(/A(\d),D/g,set+kind+'$1,D'))
    const calls = {
      buy:() => buy(set+'-buy'),
      change:() => apply(set+'-change',{op:'change',id,revision:1,set:{capMicros:usd(120)}}),
      lost:() => apply(set+'-close',{op:'close',id:lost}),
      outside:() => call('budgets:write','budget.save',{proposal:{...nothing,month:day(0).slice(0,7),currency:'USD',rationale:set,outside},idempotency_key:set+'-outside'}),
      import:() => call('decisions:write','history.import',{...of(1,files),idempotency_key:set+'-import'}),
      record:() => call('decisions:write','decision.record',{...of(2,month),idempotency_key:set+'-record'}),
      budget:() => call('budgets:write','budget.save',{proposal:{...nothing,rationale:set},idempotency_key:set+'-budget'}),
      forget:() => call('decisions:write','person.delete',{person:[set+'@customer.example'],idempotency_key:set+'-forget'}),
    }
    const waiting = {}
    for (const name of kinds) {
      const answer = await calls[name]()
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
  const mcp = async token => (await send(new Request(origin+'/mcp',{method:'POST',
    headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'trivet.campaign.read',arguments:{}}})}))).status
  /** Everything an owner has on record, as both versions read it. */
  const records = () => openly(async () => {
    const read = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
    const {campaigns,commitments,outsideTrivet} = await read('campaigns:read','campaign.read',{})
    const found = {campaigns:campaigns.map(row => [row.id,row.status,row.capMicros]).sort(),commitments,outsideTrivet,
      months:(await read('decisions:read','decision.list',{from:past,to:past})).months,
      budgets:await read('budgets:read','budget.read',{})}
    // What was bought here is counted at the moment of the read. That time is the one thing that differs.
    return JSON.parse(JSON.stringify(found,(key,value) => key === 'here' ? {...value,asOf:undefined} : value))
  })
  const make = async () => {
    const response = await owner('/agents/api/keys',{method:'POST',body:JSON.stringify({name:'look',access:'look',days:30})}), body = await response.text()
    assert.equal(response.status,201,body)
    return JSON.parse(body).key
  }

  // 0.1.38 with a purchase closed as lost, an import, a deleted customer, a key that works, one that was stopped, and requests that wait.
  const closed = await openly(async () => {
    const id = await lose('closed')
    assert.equal((await apply('closed-close',{op:'close',id})).state,'closed')
    assert.equal((await call('decisions:write','history.import',{...files,idempotency_key:'first-import'})).saved,1)
    assert.equal((await call('decisions:write','person.delete',{person:['A6'],idempotency_key:'gone'})).left.none,true)
    return id
  })
  const look = await make(), stopped = await make()
  assert.ok((await owner('/agents/api/agents/'+encodeURIComponent(stopped.agent)+'/revoke',{method:'POST',body:'{}'})).ok)
  const controls = async () => {
    await openly(async () => {
      assert.deepEqual([await mcp(look.token),await mcp(stopped.token)],[200,401])
      // The old sheet still names the deleted customer, and the import says so instead of bringing them back.
      assert.equal((await call('decisions:write','history.import',{...files,update:true,idempotency_key:crypto.randomUUID()})).code,'person_deleted')
    })
  }
  await controls()
  const old = await wait('old'), untouched = await wait('untouched'), before = bought, saved = await records()

  // The update adds no table and nobody signs in again.
  const db = await database()
  for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s)))
  await restart()
  assert.deepEqual(await records(),saved)
  assert.deepEqual(await answers(old),all)
  assert.equal(bought,before+1)
  await controls()
  const kept = await wait('kept'), waiting = await wait('new'), after = bought, here = await records()

  // The way back, on the same store.
  await restart(server)
  assert.deepEqual(await records(),here)
  await controls()
  assert.equal(bought,after)
  const back = await answers(waiting)

  // The return. What nobody answered meanwhile is still good and runs once.
  await restart()
  const forward = [await answers(untouched),await answers(kept)]
  assert.deepEqual([back,...forward],[all,all,all])
  assert.equal(bought,after+3)
  await controls()
  hidden.delete(closed)
  await openly(() => call('campaigns:read','campaign.read',{id:closed}))
  assert.equal((await records()).commitments[0].closedAsLost.campaigns.length,4)

  // A Pause set on one version holds on the other, in both directions.
  const last = bought
  await policy(true,autonomousPolicy())
  for (const version of [server,undefined]) {
    await restart(version)
    assert.equal((await buy('paused')).code,'agents_paused')
  }
  assert.equal(bought,last)
})
