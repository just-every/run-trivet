// The update from the published 0.1.35 to this version, the way back and the return, on one store. Only the ad network is simulated.
//   TRIVET_PARENT_35=/path/to/0.1.35/dist/server node --experimental-strip-types --test tests/release-35-return.mjs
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
const usd = amount => amount*1e6
const draft = {month:day(0).slice(0,7),newSpendMicros:usd(50),currency:'USD',rationale:'One small test.',revisit:day(30),
  outside:{source:'Old agency',through:day(0),spentMicros:usd(300),promisedMicros:usd(200),limitMicros:usd(900)}}
const {outside:_,...without} = draft

// What a yes does to a request that the other version opened, after the update and after the way back. The page of a
// refused one says more in this version, so it closes and nothing runs. decideOther counts an inquiry of another source.
const refused = 'refused: approval_evidence_changed'
const answered = {
  buy:'executed',change:'executed',resume:'executed',restart:refused,
  budget:'executed',revise:refused,amount:refused,record:refused,
  import:refused,update:refused,undo:refused,forget:refused,
  decide:'executed',decideOther:refused,
}
const all = Object.fromEntries(Object.keys(answered).map(name => [name,'executed']))
const atNetwork = ['buy','change','resume','restart']

test('0.1.35 records and requests survive the update, the way back and the return',async t => {
  const server = process.env.TRIVET_PARENT_35
  assert.ok(server,'Set TRIVET_PARENT_35 to the built dist/server of 0.1.35')
  const migrations = spec.migrations.slice(0,32), added = spec.migrations.slice(32)
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0032_agent_standing_approvals.sql',['0033_orders.sql','0034_business_open.sql','0035_lost_purchases.sql']])
  const writes = [], bought = () => writes.filter(path => path === '/campaigns').length
  const {call,policy,owner,database,restart} = await campaignWorker(t,async request => {
    if (request.method !== 'GET') writes.push(new URL(request.url).pathname)
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true,{}, {server,migrations})
  const ok = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  const approve = async id => {
    const path = '/agents/api/approvals/'+id, {approval:{revision,summary_sha256}} = await (await owner(path)).json()
    const answer = await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    return answer.approval?.state ?? answer.code
  }
  const apply = (key,args) => ok('campaigns:write','campaign.apply',{...args,idempotency_key:key})
  const buy = async (key,launch = true) => (await apply(key,{op:'create',launch,campaign:ad(key)})).campaign
  const read = async id => ok('campaigns:read','campaign.read',{id})
  const save = (key,args) => ok('budgets:write','budget.save',{...args,idempotency_key:key})
  const bring = (key,args) => ok('decisions:write','history.import',{...args,idempotency_key:key})

  // The old tool's month. Every other account has other customers, so that no request touches the records of another one.
  const {controlMicros,month:past,...shared} = month
  const files = {...shared,source:'Old tool',accountCsv:`Month,Cost\n${past},725`,
    historyCsv:month.historyCsv.split('\n').map((line,i) => line+(i ? ','+past : ',Month')).join('\n')}
  const paid = (sheet,row) => ({...sheet,evidenceCsv:sheet.evidenceCsv+'\n'+row})
  const forgotten = (sheet,contact) => ({...sheet,evidenceCsv:sheet.evidenceCsv.split('\n').filter(line => !line.startsWith(contact+',')).join('\n')})
  const second = paid(files,'A5,D4,P4,G5,321,7123456789,2025-04-22,2025-04-25,2025-05-20,2025-06-02,300,300,USD')
  const third = paid(forgotten(second,'A6'),'A4,D3,P5,G4,321,7123456789,2025-04-21,2025-04-23,2025-05-25,2025-06-05,400,250,USD')
  const fourth = paid(forgotten(third,'A3'),'A4,D3,P6,G4,321,7123456789,2025-04-21,2025-04-23,2025-05-25,2025-07-05,400,150,USD')
  const of = (account,who,value) => JSON.parse(JSON.stringify(value).replaceAll(month.account,account).replaceAll(/A(\d),D/g,who+'$1,D'))
  const months = async (account = month.account) => (await ok('decisions:read','decision.list',{from:past,to:past})).months.filter(row => row.account === account)
  const current = async account => (await months(account)).map(row => row.id)

  /** Ads whose last day is over, in the store and at the network, as they are some weeks later. */
  async function end(campaigns) {
    const db = await database()
    for (const {id,networkId} of campaigns) {
      const dates = {startDate:day(-30),endDate:day(-2)}
      network.revise(networkId,dates)
      await db.prepare("UPDATE trivet_campaigns SET spec=json_set(spec,'$.startDate',?,'$.endDate',?) WHERE id=?").bind(dates.startDate,dates.endDate,id).run()
      const {campaign} = await read(id)
      assert.deepEqual([campaign.ended,campaign.drift,campaign.revision],[true,[],1])
    }
  }

  /** Records for one set of requests, then the call of each kind and how to see that it was carried out. */
  let sets = 0
  async function prepare(set,running) {
    const n = ++sets, account = kind => `71234${n}000${kind}`, name = kind => set+'-'+kind
    const changing = await buy(name('changing')), resting = await buy(name('resting'),false), over = await buy(name('over'))
    await end([over])
    const old = await save(name('draft'),{proposal:draft}), plain = {...without,rationale:name('plain')}, simple = await save(name('simple'),{proposal:plain})
    const [updating,undoing,forgetting,fresh,recording] = [1,2,3,4,5].map(account)
    const updated = await bring(name('updating'),of(updating,name('u'),files))
    const undone = await bring(name('undoing'),of(undoing,name('v'),files))
    await bring(name('forgetting'),of(forgetting,name('w'),files))
    const {id:_id,...compared} = of(recording,name('x'),month), person = [name('w')+'3']
    const window = {id:running.id,choice:'keep',from:day(0),to:day(1),revisit:day(30)}
    const inquiries = [{id:name('1'),day:day(0),source:running.source,campaign:running.campaign,outcome:'open'},{id:name('2'),day:day(0),source:'newsletter',outcome:'open'}]
    const decided = async reasons => (await read(running.id)).decisions.some(row => row.reasons === reasons)
    const committed = async saveKey => (await ok('budgets:read','budget.read',{saveKey})).committed
    const kinds = {
      buy:[['campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad(name('bought'))}],
        async createKey => (await ok('campaigns:read','campaign.read',{createKey})).found],
      change:[['campaigns:write','campaign.apply',{op:'change',id:changing.id,revision:1,set:{capMicros:usd(120)}}],
        async () => (await read(changing.id)).campaign.network_state.capMicros === usd(120)],
      resume:[['campaigns:write','campaign.apply',{op:'resume',id:resting.id}],
        async () => (await read(resting.id)).campaign.network_state.status === 'active'],
      restart:[['campaigns:write','campaign.apply',{op:'change',id:over.id,revision:1,set:{name:'Garden again',endDate:day(20)}}],
        async () => !(await read(over.id)).campaign.ended],
      budget:[['budgets:write','budget.save',{proposal:{...draft,rationale:name('budget')}}],committed],
      revise:[['budgets:write','budget.save',{proposal:without,previousId:old.id}],committed],
      amount:[['budgets:write','budget.save',{proposal:{...plain,newSpendMicros:usd(90)},previousId:simple.id}],committed],
      record:[['decisions:write','decision.record',compared],
        async recordKey => (await ok('decisions:read','decision.list',{recordKey})).committed],
      import:[['decisions:write','history.import',of(fresh,name('y'),files)],async () => (await months(fresh)).length === 1],
      update:[['decisions:write','history.import',{...of(updating,name('u'),second),update:true}],
        async () => (await current(updating))[0] !== updated.months[0].id],
      undo:[['decisions:write','history.import',{undo:undone.importId}],async () => (await months(undoing)).length === 0],
      forget:[['decisions:write','person.delete',{person}],async () => !(await ok('decisions:read','person.find',{person})).found],
      decide:[['campaigns:write','campaign.decide',{...window,reasons:name('decide')}],() => decided(name('decide'))],
      decideOther:[['campaigns:write','campaign.decide',{...window,reasons:name('other'),results:{through:day(0),inquiries}}],() => decided(name('other'))],
    }
    return Object.entries(kinds).map(([kind,[[scope,tool,args],done]]) =>
      ({kind,done,key:name(kind),send(key) { return call(scope,tool,{...args,idempotency_key:key}) }}))
  }
  async function hold(requests) {
    for (const request of requests) {
      const answer = await request.send(request.key)
      assert.equal(answer.code,'approval_required',request.kind+JSON.stringify(answer))
      request.id = answer.approval.id
    }
  }
  /** Says yes to each request once and sees what came of it, for the agent, in the records and at the network. */
  async function answers(requests) {
    const table = {}
    for (const {kind,id,key,send} of requests) {
      const before = writes.length, state = await approve(id), code = (await send(key)).code
      table[kind] = code ? state+': '+code : state
      assert.equal(writes.length-before,Number(state === 'executed' && atNetwork.includes(kind)),kind)
      // A second yes finds the same answer and does nothing.
      assert.equal(await approve(id),state,kind)
      assert.equal(writes.length-before,Number(state === 'executed' && atNetwork.includes(kind)),kind)
    }
    await policy(false,autonomousPolicy())
    for (const {kind,key,done} of requests) assert.equal(await done(key),table[kind] === 'executed',kind)
    return table
  }

  // 0.1.35 with an imported month and its update, a decision, a budget and its revision, a deleted customer and two campaigns.
  const imported = await bring('first',files)
  const updated = await bring('second',{...second,update:true})
  assert.deepEqual([imported.saved,updated.updated,updated.months[0].supersedes],[1,1,imported.months[0].id])
  const deleted = await ok('decisions:write','person.delete',{person:['A6'],idempotency_key:'forget-a6'})
  assert.equal(deleted.left.none,true)
  const calls = [{campaign:'321',choice:'Retain'},{campaign:'455',choice:'Pause'}], decidedAccount = '7123456780'
  const decision = await ok('decisions:write','decision.record',{...of(decidedAccount,'Decided',month),review:{calls,reasons:'The templates bring no orders.',revisit:day(30)},idempotency_key:'decided'})
  const drafted = await save('draft',{proposal:draft})
  const revised = await save('revised',{proposal:{...draft,rationale:'The agency spends less.',outside:{...draft.outside,promisedMicros:usd(100)}},previousId:drafted.id})
  const running = await buy('running'), ended = await buy('ended')
  network.deliver(running.networkId,day(0),{spendMicros:usd(12),clicks:9})
  network.deliver(ended.networkId,day(-5),{spendMicros:usd(37),clicks:21})
  await end([ended])
  const records = async () => ({
    months:[...await months(),...await months(decidedAccount)].map(({id,spendMicros,qualified,receivedMicros,campaigns}) => ({id,spendMicros,qualified,receivedMicros,campaigns})),
    decision:(await ok('decisions:read','decision.list',{cursor:'reviews',decisionId:decision.id})).after,
    budgets:[await ok('budgets:read','budget.read',{id:drafted.id}),await ok('budgets:read','budget.read',{id:revised.id})],
    campaigns:(await Promise.all([running,ended].map(({id}) => read(id)))).map(({campaign:{id,status,network_state,ended,revision,endDate,capMicros}}) =>
      ({id,status,network:network_state.status,spent:network_state.spentMicros,ended,revision,endDate,capMicros})),
    deleted:await ok('decisions:read','person.find',{}).then(({found,deletions}) => ({found,deletions})),
  })
  const before = await records()
  assert.deepEqual(before.campaigns.map(c => [c.status,c.network,c.spent,c.ended]),[['active','active',usd(12),false],['active','active',usd(37),true]])
  assert.deepEqual([before.months.map(row => row.id),before.deleted],[[updated.months[0].id,decision.id],{found:false,deletions:deleted.deletions}])
  const old = await prepare('old',running)
  await policy(false,heldPolicy())
  await hold(old)
  assert.equal(bought(),5)

  /** A week's work: the newer sheet, a customer who asks to be deleted, a change of the running ad, and the files. */
  async function work(key,stale,sheet,contact) {
    // The sheet that still names a customer whom the other version deleted is refused.
    assert.equal((await call('decisions:write','history.import',{...stale,update:true,idempotency_key:key+'-stale'})).code,'person_deleted')
    const [was] = await months(), update = await bring(key,{...sheet,update:true}), [now] = await months()
    assert.deepEqual([update.updated,update.months[0].supersedes,now.id,now.receivedMicros > was.receivedMicros],[1,was.id,update.months[0].id,true])
    assert.equal((await ok('decisions:write','person.delete',{person:[contact],idempotency_key:key+'-forget'})).left.none,true)
    const {revision,capMicros} = (await read(running.id)).campaign
    assert.equal((await apply(key+'-cap',{op:'change',id:running.id,revision,set:{capMicros:capMicros+usd(10)}})).state,'applied')
    const {import:file} = (await ok('decisions:read','history.export',{from:past,to:past})).files.find(({import:{account}}) => account === month.account)
    assert.doesNotMatch(file.evidenceCsv,new RegExp(contact+',D'))
    const [{receivedMicros}] = await months()
    const {totals} = await ok('decisions:read','history.preview',file)
    assert.deepEqual([totals.spendMicros,totals.receivedMicros],[usd(725),receivedMicros])
    return {...update,file}
  }

  // The update. The owner opens Trivet from the Business once more before a yes.
  const db = await database()
  for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s)))
  await restart()
  assert.deepEqual(await answers(old),answered)
  assert.equal(bought(),6)
  assert.deepEqual(await records(),before)

  // The agent asks again for what closed, with a new key. It runs.
  await policy(false,heldPolicy())
  const again = old.filter(({kind}) => answered[kind] === refused).map(request => ({...request,key:request.key+'-again'}))
  await hold(again)
  assert.deepEqual(await answers(again),Object.fromEntries(again.map(({kind}) => [kind,'executed'])))

  // Work on the new version: a late payment, a customer to delete, a change of an ad, the files, and requests that wait.
  const here = await work('third',second,third,'A3')
  const live = {id:'live',class:'live',do:'approval',approver:['sponsor'],wait:'PT1H'}, open = autonomousPolicy()
  await policy(false,{...open,rules:[...open.rules,live]})
  // An ended ad that gets a later end date runs again. That is live, as a resume is. An everyday change is not.
  await apply('slower',{op:'change',id:running.id,revision:2,set:{dailyBudgetMicros:usd(9)}})
  const longer = () => call('campaigns:write','campaign.apply',{op:'change',id:ended.id,revision:1,set:{endDate:day(20)},idempotency_key:'longer'})
  const held = await longer(), sent = writes.length
  assert.equal(held.code,'approval_required',JSON.stringify(held))
  assert.deepEqual((await (await owner('/agents/api/approvals/'+held.approval.id)).json()).approval.classes.map(row => row.class),['live'])
  assert.deepEqual([(await read(ended.id)).campaign.ended,writes.length],[true,sent])
  assert.equal(await approve(held.approval.id),'executed')
  assert.deepEqual([(await longer()).campaign.ended,writes.length],[false,sent+1])
  await policy(false,autonomousPolicy())
  const waiting = await prepare('new',running), kept = await prepare('kept',running)
  const left = await records()
  await policy(false,heldPolicy())
  await hold(waiting)
  await hold(kept)
  assert.equal(bought(),12)

  // The way back.
  await restart(server)
  // This version's page of a purchase and a higher cap says more too. There they close, and nothing is bought.
  assert.deepEqual(await answers(waiting),{...answered,buy:refused,change:refused})
  assert.equal(bought(),12)
  assert.deepEqual(await records(),left)
  assert.equal((await ok('decisions:read','history.preview',here.file)).totals.receivedMicros,(await months())[0].receivedMicros)
  const there = await work('fourth',third,fourth,'A5')
  const last = await records()
  await policy(false,heldPolicy())

  // The return. What nobody answered meanwhile is good again and runs once.
  await restart()
  assert.deepEqual(await answers(kept),all)
  assert.deepEqual([bought(),network.count()],[13,13])
  assert.deepEqual({...await records(),deleted:null},{...last,deleted:null})
  assert.equal((await ok('decisions:read','person.find',{})).found,false)
  // Each update is taken back in turn, also the one that 0.1.35 made. The version before counts again.
  for (const [i,{importId}] of [there,here].entries()) {
    assert.deepEqual((await bring('undo-'+i,{undo:importId})).removed,[past])
    assert.deepEqual(await current(),[[here,updated][i].months[0].id])
  }
})
