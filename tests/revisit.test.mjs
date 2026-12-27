import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { campaignWorker } from './campaign-worker.mjs'
import { month } from './month.mjs'

const review = {calls:[{campaign:'321',choice:'Retain'},{campaign:'455',choice:'Pause'}],
  revisit:'2025-09-01',reasons:'Private reasoning'}
const due = {cursor:'reviews',asOf:review.revisit,status:'due'}
const corrected = {...month,asOf:'2025-08-31',controlMicros:725000001,
  historyCsv:month.historyCsv.replace('Payroll integrations,500','Free templates,500.000001'),
  evidenceCsv:month.evidenceCsv.replace('180,180,USD','180,181,USD')+
    '\nA1,D1,LATE,G1,321,7123456789,2025-04-02,2025-04-06,2025-04-10,2025-08-30,620,-50.000001,USD'+
    '\nA7,D6,,G7,321,7123456789,2025-04-24,2025-04-25,,,,,USD'+
    '\nA8,D7,P7,,,7123456789,2025-04-24,2025-04-25,2025-05-01,2025-05-02,7,7,EUR',
  review:{...review,calls:[{campaign:'321',choice:'Pause'},review.calls[1]]}}

test('current reviews, independent decisions and precise changes survive restart',async t=>{
  const {call,credential,policy,restart,rpc} = await campaignWorker(t)
  const reader = await credential('decisions:read')
  const list = args=>call(reader,'decision.list',args)
  const record = (args,idempotency_key=crypto.randomUUID())=>call('decisions:write','decision.record',{...args,idempotency_key})
  if (process.env.TRIVET_RETAINED_SERVER) await restart(process.env.TRIVET_RETAINED_SERVER)
  const original = await record({...month,review},'original')
  const independent = await record({...month,review})
  const missing = await record(month)
  await restart()
  assert.equal((await list({recordKey:'original'})).id,original.id)
  const unrelated = await credential('decisions:read',undefined,'another-manager')
  assert.deepEqual(await call(unrelated,'decision.list',{recordKey:'original'}),{committed:false})
  const update = {...corrected,review:{...corrected.review,supersedes:original.id}}
  // Discard the mutation response. Recover on a new Worker by the original key alone.
  await record(update,'revision')
  await restart()
  const revised = await list({recordKey:'revision'})
  assert.ok(revised.committed && revised.id,revised.code)
  assert.equal((await record(update)).code,'revision_conflict')
  assert.equal((await record({...month,supersedes:independent.id})).code,'invalid_arguments')
  assert.equal((await record({...update,review:{...review,supersedes:independent.id},account:'1234567890',
    evidenceCsv:corrected.evidenceCsv.replaceAll(month.account,'1234567890')})).code,'revision_conflict')
  const partial = {...month,historyCsv:month.historyCsv.split('\n').slice(0,2).join('\n'),
    review:{...review,calls:[review.calls[0]],supersedes:independent.id}}
  assert.equal((await record(partial)).code,'revision_conflict')
  const page = await list(due)
  assert.deepEqual(page.decisions.map(d=>d.id),[revised.id,independent.id])
  assert.deepEqual(page.decisions[0].calls,corrected.review.calls)
  assert.equal((await list({...due,asOf:'2025-08-31'})).decisions.length,0)
  assert.equal((await list({...due,asOf:'2025-08-31',status:'upcoming'})).decisions.length,2)
  const [open] = (await list({...due,status:'missing'})).decisions
  assert.deepEqual([open.id,open.revisit,open.calls],[missing.id,null,[]])
  for (const args of [{...due,asOf:'2025-02-29'},{asOf:due.asOf},{decisionId:original.id},{status:'due'},{...due,recordKey:'original'},
    {compareTo:original.id},{cursor:'reviews',decisionId:'0'.repeat(64)},{cursor:'reviews',decisionId:original.id,compareTo:'0'.repeat(64)},
    {...due,decisionId:original.id},{...due,cursor:'reviews:'+'0'.repeat(64)}])
    assert.equal((await list(args)).code,'invalid_arguments')
  const detail = {cursor:'reviews',decisionId:revised.id}
  const result = await list(detail)
  const {before,after,changes} = result
  assert.deepEqual([before.id,before.supersededBy,after.supersedes],[original.id,revised.id,original.id])
  assert.deepEqual([before.period.asOf,after.period.asOf],[month.asOf,corrected.asOf])
  assert.deepEqual([before.campaigns[0].choice,after.campaigns[0].choice],['Retain','Pause'])
  assert.deepEqual(changes.campaigns.map(c=>[c.campaign,c.spendMicros,c.qualified,c.matchedNetMicros]),
    [['321',1,1,-50000001],['455',0,null,null]])
  assert.deepEqual(changes.unresolved.map(u=>[u.currency,u.netMicros]),[['USD',1000000],['EUR',7000000]])
  assert.doesNotMatch(JSON.stringify([result,page]),/LATE|Private reasoning|matches|contact|receipt|Csv|G7/)
  assert.equal((await list({cursor:'reviews',decisionId:independent.id})).before,null)
  assert.deepEqual((await list({...detail,compareTo:independent.id})).changes,changes)
  const other = await record({...month,qualification:'Other definition'})
  const mismatch = await list({...detail,compareTo:other.id})
  assert.deepEqual(mismatch.changes,{incompatible:['qualification'],campaigns:null,unresolved:null})
  const disputed = await record({...month,evidenceCsv:month.evidenceCsv.replace('620,620,USD','620,610,USD')})
  const uncertain = await list({cursor:'reviews',decisionId:disputed.id,compareTo:original.id})
  assert.equal(uncertain.after.completeCash,false)
  assert.equal(uncertain.changes.exceptions,1)
  assert.equal(uncertain.changes.campaigns[0].matchedNetMicros,null)
  assert.equal((await call('decisions:write','decision.list',detail)).code,'insufficient_scope')
  // A single decision fits, but its pair exceeds the sensitive record limit.
  await policy(false,{...autonomousPolicy(),rules:[
    {id:'small',class:'sensitive',do:'autonomous',max:12},{id:'rest',class:'*',do:'blocked'}]})
  assert.equal((await list({cursor:'reviews',decisionId:independent.id})).after.id,independent.id)
  for (const args of [detail,{...detail,compareTo:independent.id}])
    assert.equal((await list(args)).code,'policy_blocked')
  await policy(false,{...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]})
  assert.equal((await list(detail)).code,'policy_blocked')
  await policy(true)
  assert.equal((await list(due)).code,'agents_paused')
  await restart(process.env.TRIVET_RETAINED_SERVER)
  assert.equal((await list({})).code,'agents_paused')
  await policy()
  assert.equal((await list({recordKey:'original'})).id,original.id)
  assert.equal((await list({recordKey:'revision'})).id,revised.id)
  assert.equal((await list({})).decisions.length,6)
  for (const item of [before,after]) {
    const res = await rpc(reader,'resources/read',{uri:item.uri})
    assert.equal(JSON.parse(res.contents[0].text).report.campaigns[0].net,item.campaigns[0].matchedNetMicros)
  }
  if (process.env.TRIVET_RETAINED_SERVER) {
    const tools = (await rpc(reader,'tools/list')).tools
    const schema = tools.find(t=>t.name==='trivet.decision.list').inputSchema
    assert.equal(schema.properties.decisionId,undefined)
    for (const args of [detail,due,{...due,cursor:'reviews:'+original.id}])
      assert.equal((await list(args)).code,'invalid_arguments')
    assert.equal((await record({...update,review:{...review,supersedes:independent.id}},'old-write')).code,'invalid_arguments')
    assert.deepEqual(await list({recordKey:'old-write'}),{committed:false})
  }
  await restart()
  assert.deepEqual(await list(detail),result)
  assert.deepEqual(await list(due),page)
  await policy(false,undefined,{agents:['planner'],consents:[]})
  assert.deepEqual(await list(detail),{code:'unauthenticated',status:401})
})

test('a current call beyond fifty newer records stays reachable across filtered pages',async t=>{
  const {call,restart} = await campaignWorker(t,undefined,'2026-01-02T04:00:00Z')
  const record = args=>call('decisions:write','decision.record',{...month,...args,idempotency_key:crypto.randomUUID()})
  const first = await record({review})
  const ids = [first.id], upcoming = [], missing = []
  for (let i=0;i<51;i++) {
    const row = await record(i<10 ? {review} : i<25 ? {review:{...review,revisit:'2025-09-02'}} : {})
    assert.ok(row.id)
    const group = i<10 ? ids : i<25 ? upcoming : missing
    group.push(row.id)
  }
  const list = args=>call('decisions:read','decision.list',{...due,...args})
  for (const [status,expected] of [['missing',missing],['upcoming',upcoming]]) {
    const found = []
    let cursor = 'reviews'
    do {
      const page = await list({cursor,status})
      assert.equal(page.status,status)
      for (const item of page.decisions) {
        assert.equal(item.recorded,'2026-01-02T04:00:00.000Z')
        assert.equal(item.status,status)
        found.push(item.id)
      }
      cursor = page.nextCursor
    } while (cursor)
    assert.deepEqual(found,expected.reverse())
  }
  const page = await list({})
  assert.deepEqual(page.decisions.map(d=>d.id),ids.reverse().slice(0,10))
  await restart()
  await record({review})
  const last = await list({cursor:page.nextCursor})
  assert.deepEqual(last.decisions.map(d=>d.id),[first.id])
  assert.equal(last.nextCursor,null)
  const competing = await Promise.all(['2026-01-01','2026-02-01'].map(revisit=>
    record({review:{...review,supersedes:first.id,revisit}})))
  assert.equal(competing.filter(r=>r.id).length,1)
  assert.equal(competing.filter(r=>r.code==='revision_conflict').length,1)
  const history = await call('decisions:read','decision.list',{cursor:'reviews',decisionId:first.id})
  assert.equal(history.after.supersededBy,competing.find(r=>r.id).id)
  assert.deepEqual((await list({cursor:page.nextCursor})).decisions,[])
})

test('a receipt with no date or amount is unknown until a revision fills it in',async t=>{
  const {call,restart} = await campaignWorker(t)
  const [head] = month.evidenceCsv.split('\n')
  const sale = 'A1,D1,P1,G1,321,7123456789,2025-04-02,2025-04-06,2025-04-10,,120,,USD'
  const payment = (id,date,amount) => ',D1,'+id+',,,7123456789,,,,'+date+',,'+amount+',USD'
  const record = async (rows,supersedes)=>{
    const saved = await call('decisions:write','decision.record',{...month,evidenceCsv:[head,...rows].join('\n'),
      review:{...review,supersedes},idempotency_key:crypto.randomUUID()})
    assert.ok(saved.id,saved.code)
    return saved.id
  }
  const read = (decisionId,compareTo)=>call('decisions:read','decision.list',{cursor:'reviews',decisionId,compareTo})
  if (process.env.TRIVET_PARENT_47) await restart(process.env.TRIVET_PARENT_47)
  const pending = await record([sale])
  await restart()
  const confirmed = await record([sale,payment('P1','2025-04-11',120)],pending)
  const {before,after,changes} = await read(confirmed)
  const net = result=>result.campaigns[0].matchedNetMicros
  assert.deepEqual([net(before),net(after),net(changes)],[null,120000000,null])
  assert.deepEqual([before.noPayments,before.completeCash,after.completeCash],[undefined,false,true])
  assert.deepEqual([changes.campaigns[0].spendMicros,changes.campaigns[0].qualified],[0,0])
  const earlier = await read(pending,confirmed)
  assert.deepEqual([earlier.after.supersededBy,net(earlier.changes)],[confirmed,null])
  const corrected = await read(await record([sale,payment('P1','2025-04-11',100)],confirmed))
  assert.deepEqual([corrected.before.id,net(corrected.changes)],[confirmed,-20000000])

  // A different payment cannot fill in P1. A dated zero or a payment after the cutoff can establish zero.
  const separate = amount=>'A3,D3,P3,G3,455,7123456789,2025-04-02,2025-04-06,2025-04-10,2025-04-11,30,'+amount+',USD'
  const part = [sale,payment('P2','2025-04-11',20)]
  const earlierPart = await record([...part,separate(0)])
  const other = await read(await record([...part,payment('P1','2025-04-11',120),separate(30)],earlierPart))
  assert.deepEqual([net(other.before),net(other.after),net(other.changes)],[20000000,140000000,null])
  assert.equal(other.changes.campaigns[1].matchedNetMicros,30000000)
  for (const row of [payment('P1','2025-04-11',0),payment('P1','2025-08-02',120)]) {
    const known = await read(confirmed,await record([sale,row]))
    assert.deepEqual([net(known.before),net(known.changes)],[0,120000000])
  }
  const zero = await read(confirmed,await record(['A1,D1,,G1,321,7123456789,2025-04-02,2025-04-06,,,120,0.00,USD']))
  assert.deepEqual([zero.before.exceptions,net(zero.before),net(zero.changes)],[1,0,120000000])
  const empty = await read(confirmed,await record([]))
  assert.deepEqual([empty.before.noPayments,net(empty.before),net(empty.changes)],[undefined,null,null])

  // An unknown ad and a known referral remain separate. Neither has a measured zero.
  const unlinked = sale.replace('G1,321',',')
  const referral = 'A2,D2,P2,,none,7123456789,2025-04-02,2025-04-06,2025-04-10,,50,,USD'
  const open = await read(other.after.id,await record([unlinked,referral,separate(0)]))
  assert.deepEqual([open.before.unresolved[0].netMicros,open.before.cameWithoutAd[0].netMicros,open.changes.unresolved[0].netMicros],
    [null,null,null])
  assert.equal(open.changes.unresolved[0].qualified,-1)
  assert.equal(open.changes.campaigns[1].matchedNetMicros,null)
  const knownAd = await read(other.after.id,await record([referral,separate(0)]))
  assert.equal(knownAd.changes.campaigns[1].matchedNetMicros,30000000)
})

test('saved comparisons keep exact signed differences, scope and absent campaigns',async t=>{
  const {call} = await campaignWorker(t)
  const record = async input=>{
    const row = await call('decisions:write','decision.record',{...month,...input,idempotency_key:crypto.randomUUID()})
    assert.ok(row.id,row.code)
    return row.id
  }
  const line = month.evidenceCsv.split('\n').slice(0,2).join('\n')
  const positive = await record({evidenceCsv:line.replace('620,620','620,9007199254.740991')})
  const negative = await record({evidenceCsv:line.replace('620,620','620,-9007199254.740990')})
  const read = decisionId=>call('decisions:read','decision.list',{cursor:'reviews',decisionId,compareTo:positive})
  const exact = await read(negative)
  assert.equal(exact.changes.campaigns[0].matchedNetMicros,'-18014398509481981')
  const other = await record({currency:'CAD',timeZone:'UTC',windowDays:30})
  const {changes} = await read(other)
  assert.deepEqual(changes.incompatible,['timeZone','currency','windowDays'])
  assert.equal(changes.campaigns,null)
  const moved = await record({historyCsv:month.historyCsv.replace('455,','456,')})
  const compared = await read(moved)
  assert.deepEqual(compared.changes.campaigns.slice(1),[
    {campaign:'455',status:'absent_after'},{campaign:'456',status:'absent_before'}])
  const sparse = await record({historyCsv:'Day,Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions\n2025-04-02,321,Payroll integrations,500,130,2600,7'})
  const daily = await read(sparse)
  assert.equal(daily.after.campaigns[0].missingDays.length,29)
  assert.equal(daily.changes.campaigns[0].spendMicros,null)
  assert.equal(daily.after.varianceMicros,225000000)
  const sparseAgain = await record({historyCsv:'Day,Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions\n2025-04-02,321,Payroll integrations,501,130,2600,7'})
  const partial = await call('decisions:read','decision.list',{cursor:'reviews',decisionId:sparseAgain,compareTo:sparse})
  assert.equal(partial.changes.campaigns[0].spendMicros,null)
  const young = await read(await record({asOf:'2025-05-15'}))
  assert.ok(young.after.immature)
  assert.equal(young.changes.campaigns[0].qualified,null)
  assert.equal(young.changes.campaigns[0].matchedNetMicros,null)
  const unlinked = await read(await record({evidenceCsv:line.replace('G1,321,',',,')}))
  assert.equal(unlinked.after.unresolved[0].netMicros,620000000)
  assert.equal(unlinked.after.campaigns[0].matchedNetMicros,null)
  assert.equal(unlinked.changes.campaigns[0].matchedNetMicros,null)
  const zero = await read(await record({evidenceCsv:line.replace('620,620','620,0')}))
  assert.equal(zero.after.campaigns[0].matchedNetMicros,0)
  assert.equal(zero.changes.campaigns[0].matchedNetMicros,-Number.MAX_SAFE_INTEGER)
  for (const input of [{account:'1234567890',evidenceCsv:line.replace(month.account,'1234567890')},
    {month:'2025-03',evidenceCsv:line.replace('2025-04-02','2025-03-02')}]) {
    const {changes} = await read(await record(input))
    assert.deepEqual(changes.incompatible,[Object.keys(input)[0]])
    assert.equal(changes.campaigns,null)
  }
})
