import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { Response } from './campaign-worker.mjs'
import { args, inventory, name, scope } from './google-inventory.mjs'

test('from one client to exact inspection under separate authority',async t=>{
  const {client,rpc,edge,credential,read,call}=await inventory(t)
  assert.deepEqual((await rpc(client,'tools/list')).tools.map(v=>v.name),[name])
  for (const old of ['campaigns:read','campaigns:write','google:inspect','google:pause'])
    assert.equal((await read(old)).code,'insufficient_scope')
  assert.equal((await read(await credential(scope,undefined,undefined,300,'https://other.invalid'))).code,'unauthenticated')
  assert.equal((await read(client,{...args,account:'1234567891'})).code,'forbidden')
  for (const from of ['2025-04-31','2025-05-03','2025-03-01'])
    assert.equal((await read(client,{...args,from})).code,'invalid_arguments')
  assert.deepEqual(edge.calls,[])
  const report=await read()
  assert.equal(report.status,'complete')
  assert.deepEqual([report.account,report.currency,report.timeZone,report.accountStatus,report.providerWrites],
    [args.account,'USD','America/Chicago','ENABLED',0])
  assert.ok(report.startedAt<=report.inventoryAsOf && report.inventoryAsOf<=report.asOf)
  assert.deepEqual(report.pages,{metadata:1,inventory:2,daily:2})
  assert.deepEqual(report.campaigns.map(c=>[c.name,c.campaignId,c.campaignStatus,c.activity,c.statusChanged]),[
    ['Garden','71','ENABLED','observed',false],['Garden','72','PAUSED','observed',true],
    ['Garden','73','ENABLED','zero',false],['Garden','74','REMOVED','zero',false]])
  assert.equal(report.campaigns[1].interval.conversions,0.75)
  assert.deepEqual(report.campaigns[2].daily,[])
  assert.deepEqual(report.campaigns.map(c=>c.unobservedDays),[0,1,2,2])
  const candidates=report.campaigns.filter(c=>c.campaignStatus==='ENABLED' && !c.statusChanged &&
    BigInt(c.interval.costMicros)>0n && c.interval.conversions===0)
  assert.equal(candidates.length,1)
  const [c]=candidates
  assert.deepEqual(c.interval,{costMicros:'7200003',clicks:'13',impressions:'91',conversions:0})
  assert.deepEqual(c.daily.map(d=>[d.date,d.costMicros]),[[args.from,'7200001'],[args.through,'2']])
  const pair={account:report.account,campaignId:c.campaignId}
  assert.equal((await call(client,'campaign.google_state',pair)).code,'insufficient_scope')
  const check=await call('google:inspect','campaign.google_state',pair)
  assert.deepEqual([check.state,check.resourceName,check.accountStatus,check.campaignStatus,check.pending],
    ['observed',c.resourceName,'ENABLED','ENABLED',false])
  assert.deepEqual(edge.calls,['metadata','inventory','inventory2','daily','daily2','inspect'])
})

test('Cloud project reporting without a legacy developer token still needs delegated access',async t=>{
  const {edge,read,call}=await inventory(t,undefined,true,false)
  const pair={account:args.account,campaignId:'71'}
  assert.equal((await read('campaigns:read')).code,'insufficient_scope')
  assert.equal((await call(scope,'campaign.google_state',pair)).code,'insufficient_scope')
  assert.deepEqual(edge.calls,[])
  const report=await read()
  assert.equal(report.status,'complete')
  assert.equal(report.campaigns[0].interval.costMicros,'7200003')
  assert.equal((await call('google:inspect','campaign.google_state',pair)).state,'observed')
  assert.deepEqual(edge.calls,['exchange','metadata','inventory','inventory2','daily','daily2','inspect'])
})

test('empty feed, exact int64, absent rows and conflicting or stale pages',async t=>{
  const {read,edge}=await inventory(t)
  edge.first=9007199254740993n
  assert.equal((await read()).campaigns[0].interval.costMicros,'9007199254740995')
  edge.hook=phase=>phase==='metadata'?undefined:Response.json({totalResultsCount:'0'})
  const empty=await read()
  assert.equal(empty.status,'empty')
  assert.deepEqual(empty.campaigns,[])
  for (const [at,reason,change] of [
    ['metadata','missing_customer',()=>Response.json({totalResultsCount:'0'})],
    ['inventory','unsafe_response',p=>{p.results[0].campaign.name='next-daily'}],
    ['metadata','customer_mismatch',p=>{p.results[0].customer.id='1234567891'}],
    ['inventory2','incomplete_page',p=>{p.totalResultsCount='5'}],
    ['metadata','access_denied',()=>new Response(null,{status:403})],
    ['inventory2','rate_limited',()=>new Response(null,{status:429})],
    ['inventory','unsafe_response',p=>{p.results[0].campaign.name=edge.access}],
    ['inventory','stale_response',p=>Response.json(p,{headers:{date:'Tue, 01 Jan 2019 00:00:00 GMT'}})],
    ['inventory','missing_conversions',p=>{delete p.results[0].metrics.conversions}],
    ['inventory2','ambiguous_campaign',p=>{p.results[1].campaign={...p.results[0].campaign,status:'PAUSED'}}],
    ['daily','incomplete_page',p=>{delete p.nextPageToken}],
    ['daily2','invalid_pagination',p=>{p.nextPageToken='next-daily'}],
    ['daily2','duplicate_day',p=>{p.results[0].segments.date=args.from;p.results[0].campaign.status='PAUSED'}],
    ['daily2','identity_mismatch',p=>{p.results[0].customer.currencyCode='JPY'}],
    ['daily2','identity_mismatch',p=>{p.results[0].campaign.resourceName+='1'}],
    ['daily2','unexpected_day',p=>{p.results[0].segments.date='2025-04-30'}],
    ['daily2','daily_mismatch',p=>{p.results[0].metrics.costMicros='3'}],
    ['daily','daily_mismatch',()=>Response.json({totalResultsCount:'0'})],
  ]) {
    edge.hook=(phase,p)=>phase===at?change(p):undefined
    const result=await read()
    assert.equal(result.reason,reason)
    if (at==='inventory2') assert.equal(result.status,'partial')
    assert.equal(result.campaigns,undefined)
  }
})

for (const action of ['local','global','policy','withdraw','retire','stop','erasure','expiry']) {
  test(action+' while reading suppresses data and subsequent dispatch',async t=>{
    const {edge,client,credential,policy,local,inspect,read,stop,database}=await inventory(t,undefined,action==='stop')
    edge.hook=async phase=>{
      if (phase==='exchange') return stop()
      if (phase!==(action==='expiry'?'daily2':'metadata')) return
      if (action==='local') await local(true)
      if (action==='policy' || action==='global') await policy(action==='global')
      if (action==='retire') await client.retire()
      if (action==='expiry') await new Promise(resolve=>setTimeout(resolve,2100))
      if (action==='withdraw') {
        const [{consent}]=(await inspect('audit')).rows
        assert.ok(consent)
        await policy(false,undefined,{agents:[],consents:[consent]})
      }
      if (action==='erasure') {
        const db=await database()
        const changed=await db.prepare(`UPDATE agent_door_audit SET row=json_object('tombstone',json_object('erasure_id','removed'))
          WHERE json_extract(row,'$.tool')=? AND json_extract(row,'$.outcome')='running'`).bind(name).run()
        assert.equal(changed.meta.changes,1)
      }
    }
    const who=action==='expiry'?await credential(scope,undefined,undefined,2):client
    const result=await read(who)
    const denial={local:'agents_paused',global:'agents_paused',policy:'unauthenticated',withdraw:'consent_revoked',
      retire:'unauthenticated',stop:'sponsor_unavailable',erasure:'authority_changed',expiry:'unauthenticated'}
    assert.equal(result.code,denial[action])
    assert.doesNotMatch(JSON.stringify(result),/Garden|costMicros|7200003|receipt/)
    assert.equal(result.campaigns,undefined)
    assert.equal(edge.calls.length,action==='expiry'?5:1)
  })
}

test('scoped block, review and native audit across restart',async t=>{
  const {policy,read,restart,inspect,edge}=await inventory(t)
  const rule={id:'inventory',seed:'trivet',agent:'planner',class:'sensitive'}
  const apply=action=>policy(false,{...autonomousPolicy(),reviewers:['sponsor'],rules:[...autonomousPolicy().rules,{...rule,do:action}]})
  await apply('blocked')
  assert.equal((await read()).code,'policy_blocked')
  assert.deepEqual(edge.calls,[])
  await apply('review')
  assert.equal((await read()).status,'complete')
  await restart()
  const [review]=(await inspect('reviews')).reviews
  // The review of a read says who read and when, and not what was looked for.
  assert.deepEqual([review.summary.arguments,review.summary.withheld],[undefined,['arguments']])
  assert.ok((await inspect('audit')).rows.some(row=>row.review?.id===review.id && row.decision==='review'))
})

test('approved retry reads again, preserves receipt and checks original authority during collection',async t=>{
  const {policy,client,rpc,credential,owner,restart,inspect,edge,clean}=await inventory(t)
  await policy(false,heldPolicy())
  const fetchReport=(who,requestState)=>rpc(who,'tools/call',{name,arguments:args,requestState})
  const held=await fetchReport(client)
  const id=held._meta['com.runeditrun/error'].approval.id
  assert.equal(held.structuredContent,undefined)
  assert.deepEqual(edge.calls,[])
  const path='approvals/'+id
  const {approval:{revision,summary_sha256}}=await inspect(path)
  const approved=await owner('/agents/api/'+path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})
  assert.equal((await approved.json()).approval.state,'executed')
  await restart()
  const polling=await credential(scope)
  const collect=()=>fetchReport(polling,held.requestState)
  const first=await collect()
  assert.equal(first.structuredContent.campaigns[0].interval.costMicros,'7200003')
  edge.first=19n
  const next=await collect()
  assert.equal(next.structuredContent.campaigns[0].interval.costMicros,'21')
  assert.equal(next._meta['com.runeditrun/receipt'].id,first._meta['com.runeditrun/receipt'].id)
  for (const fail of [()=>new Response(null,{status:403}),()=>client.retire()]) {
    edge.hook=phase=>phase==='metadata'?fail():undefined
    const denied=await collect()
    clean(denied)
    assert.ok(denied._meta['com.runeditrun/error'])
    assert.equal(denied.structuredContent,undefined)
    assert.equal(denied._meta['com.runeditrun/receipt'],undefined)
    assert.doesNotMatch(JSON.stringify(denied),/Garden|costMicros|7200003/)
  }
})

test('a delegated administrator loses access during pagination and cannot rediscover the tool',async t=>{
  const {database,credential,edge,rpc,read}=await inventory(t)
  const sponsor={sub:'manager',email:'manager@example.invalid'}
  const db=await database()
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('manager',?,'Manager','admin','active',1)").bind(sponsor.email).run()
  await db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'manager',0,'active',?,'admin')").bind(sponsor.email,sponsor.sub).run()
  const manager=await credential(scope,sponsor,'manager-agent')
  assert.equal((await read(manager)).status,'complete')
  edge.hook=async phase=>{
    if (phase==='inventory') await db.prepare("UPDATE oa_operators SET role='member' WHERE id='manager'").run()
  }
  assert.equal((await read(manager)).code,'sponsor_unavailable')
  assert.deepEqual((await rpc(manager,'tools/list')).tools,[])
  assert.equal((await read(manager)).code,'forbidden')
  assert.equal(edge.calls.length,7)
})

test('unclosed local intervals stop at metadata, lost permission stops pagination without retry',async t=>{
  const {read,client,edge}=await inventory(t)
  const future='2099-05-01'
  assert.equal((await read(client,{...args,from:future,through:future})).reason,'interval_not_closed')
  edge.hook=phase=>phase==='inventory2'?new Response(null,{status:403}):undefined
  const denied=await read()
  assert.equal(denied.reason,'access_denied')
  assert.equal(denied.campaigns,undefined)
  assert.deepEqual(edge.calls,['metadata','metadata','inventory','inventory2'])
})
