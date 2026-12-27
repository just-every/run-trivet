// The update from the published 0.1.34 to this version and the way back, on one store. Only the ad network is simulated.
//   TRIVET_PARENT_34=/path/to/0.1.34/dist/server node --experimental-strip-types --test tests/release-34-return.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import network from './ad-network.mjs'
import { campaignWorker } from './campaign-worker.mjs'
import { month } from './month.mjs'

const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const ad = key => ({key,name:'Garden '+key,currency:'USD',dailyBudgetMicros:20_000_000,capMicros:100_000_000,startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})
const proposal = {month:day(40).slice(0,7),newSpendMicros:0,rationale:'Nothing new to buy next month.',revisit:day(30)}

test('0.1.34 records and requests survive the update, the way back and the return',async t => {
  const server = process.env.TRIVET_PARENT_34
  assert.ok(server,'Set TRIVET_PARENT_34 to the built dist/server of 0.1.34')
  const migrations = spec.migrations.slice(0,31), [added,...more] = spec.migrations.slice(31)
  assert.deepEqual([migrations.at(-1).name,added.name,more.map(m => m.name)],
    ['0031_campaign_decisions.sql','0032_agent_standing_approvals.sql',['0033_orders.sql','0034_business_open.sql','0035_lost_purchases.sql','0036_staged_comparisons.sql','0037_erased_events.sql','0038_refund_revision.sql']])
  let bought = 0
  const {call,policy,owner,database,restart} = await campaignWorker(t,async request => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/campaigns') bought++
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true,{}, {server,migrations})
  const ok = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  const addTables = async (...list) => { const db = await database(); for (const {sql} of list) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s))) }
  const approve = async id => {
    const path = '/agents/api/approvals/'+id, {approval:{revision,summary_sha256}} = await (await owner(path)).json()
    const answer = await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    return answer.approval?.state ?? answer.code
  }
  const {controlMicros,month:first,...shared} = month
  const files = {...shared,source:'Old tool',accountCsv:`Month,Cost\n${first},725`,
    historyCsv:month.historyCsv.split('\n').map((line,i) => line+(i ? ','+first : ',Month')).join('\n')}
  const late = {...files,evidenceCsv:month.evidenceCsv+'\nA5,D4,P4,G5,321,7123456789,2025-04-22,2025-04-25,2025-05-20,2025-06-02,300,300,USD'}
  // The requests are about another account and other customers, so that they never touch the imported month.
  const other = JSON.parse(JSON.stringify(month).replaceAll(month.account,'7123456780').replaceAll(/A(\d),D/g,'Other$1,D'))
  const months = async () => (await ok('decisions:read','decision.list',{from:first,to:first})).months.filter(row => row.account === month.account)
  const holds = async key => {
    const asked = {
      buy:['campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad(key),idempotency_key:key+'-buy'}],
      budget:['budgets:write','budget.save',{proposal:{...proposal,rationale:key},idempotency_key:key+'-budget'}],
      record:['decisions:write','decision.record',{...other,idempotency_key:key+'-record'}],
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
  const answers = async waiting => Object.fromEntries(await Promise.all(Object.entries(waiting).map(async ([name,{id}]) => [name,await approve(id)])))

  const answered = {buy:'refused',budget:'executed',record:'refused',forget:'executed'}

  // 0.1.34 with one imported month, one campaign and requests that nobody has answered.
  const imported = await ok('decisions:write','history.import',{...files,idempotency_key:'first'})
  assert.equal(imported.saved,1)
  const {campaign} = await ok('campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad('before'),idempotency_key:'before'})
  const before = await months()
  await policy(false,heldPolicy())
  const old = await holds('old')
  assert.equal(bought,1)

  // The update. The owner opens Trivet from the Business once more before a yes.
  await addTables(added,...more)
  await restart()
  // The page of a purchase and of a monthly decision says more or in another order, so these two close and buy or save nothing.
  assert.deepEqual(await answers(old),answered)
  assert.equal(bought,1)
  await policy(false,autonomousPolicy())
  assert.deepEqual((await months()).map(row => [row.id,row.spendMicros,row.receivedMicros]),before.map(row => [row.id,row.spendMicros,row.receivedMicros]))
  assert.equal((await ok('campaigns:read','campaign.read',{id:campaign.id})).campaign.network_state.status,'active')

  // Work on the new version: a late payment, and requests that wait.
  const update = await ok('decisions:write','history.import',{...late,update:true,idempotency_key:'late'})
  assert.equal(update.updated,1)
  const newest = await months()
  assert.equal((await ok('decisions:write','person.delete',{person:['A6'],idempotency_key:'forget-a6'})).left.none,true)
  const calls = [{campaign:'321',choice:'Retain'},{campaign:'455',choice:'Pause'}]
  await ok('decisions:write','decision.record',{...other,review:{calls,reasons:'Ann Leeward was refunded.',revisit:day(30)},idempotency_key:'named'})
  const taken = await ok('decisions:read','history.export',{from:first,to:first})
  await policy(false,heldPolicy())
  const waiting = await holds('new'), kept = await holds('kept')

  // The way back, with the added table still there. The updated month stays the current one.
  await restart(server)
  assert.deepEqual(await answers(waiting),answered)
  assert.equal(bought,1)
  await policy(false,autonomousPolicy())
  assert.deepEqual((await months()).map(row => row.id),[newest[0].id])
  assert.equal((await ok('campaigns:read','campaign.read',{id:campaign.id})).campaign.network_state.status,'active')
  assert.deepEqual((await ok('decisions:read','history.preview',taken.files.find(file => file.import.account === month.account).import)).months.map(row => row.spendMicros),[controlMicros])
  // 0.1.34 cannot take an update back and keeps the month.
  assert.deepEqual((await ok('decisions:write','history.import',{undo:update.importId,idempotency_key:'undo-there'})).kept,[first])
  // It deletes a customer from the sales rows. One whom a stored answer names stays until the added, empty table is gone.
  assert.equal((await ok('decisions:write','person.delete',{person:['A3'],idempotency_key:'forget-a3'})).left.none,true)
  const ann = {person:['Ann Leeward']}
  assert.equal((await call('decisions:write','person.delete',{...ann,idempotency_key:'forget-ann'})).code,'execution_failed')
  assert.equal((await ok('decisions:read','person.find',ann)).found,true)
  const db = await database()
  assert.equal(await db.prepare('SELECT count(*) AS n FROM agent_door_standing_approvals').first('n'),0)
  await db.prepare('DROP TABLE agent_door_standing_approvals').run()
  assert.equal((await ok('decisions:write','person.delete',{...ann,idempotency_key:'forget-ann-again'})).left.none,true)

  // The return. The file of the migration makes the table again. What nobody answered meanwhile is good again and runs once.
  await addTables(added)
  await restart()
  assert.deepEqual(await answers(kept),{buy:'executed',budget:'executed',record:'executed',forget:'executed'})
  assert.equal(bought,2)
  assert.deepEqual([(await months()).map(row => row.id),(await ok('decisions:read','person.find',{})).found],[[newest[0].id],false])
  assert.deepEqual((await ok('decisions:write','history.import',{undo:update.importId,idempotency_key:'undo-here'})).removed,[first])
  assert.deepEqual((await months()).map(row => row.id),[before[0].id])
})
