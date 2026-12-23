import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import network from './ad-network.mjs'
import { campaign, create, desk, held, hold, movedClock, tagged } from './campaign-review.mjs'

function checkAmounts(html) {
  assert.match(html,/Financial actions: Policy amount USD\s25\.01 \(2,501 minor units\)/)
  assert.match(html,/Amount: USD\s25\.00/)
  assert.match(html,/Exact commitment · USD 25\.000001 \(25000001 micros\)/)
  assert.doesNotMatch(html,/moving money \(2,501 USD|Amount: USD\s2,501/i)
}

const items = row => row.summary.items.join('\n')
const disposition = result => result._meta['com.runeditrun/decision'].disposition
const receipt = result => result._meta['com.runeditrun/receipt']

test('private person pages and MCP distinguish two ads through the last character and recover a lost launch once',async t=>{
  const {policy,request,decide,post,owner,unsigned,apply,raw,read,today,restart,writes,reads} = await desk(t)
  await policy(false,held)
  const prefix = '<script>alert("sale")</script> & \'offer\'  now\nNext\tline\u202e\\u202e🌷'
  const long = prefix+'x'.repeat(499-Array.from(prefix).length)
  const first = {...create('first-operation',long+'A'),launch:true}
  const second = {...create('second-operation',long+'B'),launch:true}
  const a = await request(first), b = await request(second)
  assert.notEqual(a.summary_sha256,b.summary_sha256)
  assert.deepEqual(b.summary.amount,{value:25,currency:'USD'})
  assert.deepEqual(a.summary.items.filter(s=>!s.startsWith('Body ')),b.summary.items.filter(s=>!s.startsWith('Body ')))
  assert.deepEqual(a.classes.map(c=>[c.class,c.facts.measure]),[['money',2501],['external',1]])
  assert.equal(JSON.parse(b.summary.items.find(s=>s.startsWith('Body ')).split(' · ')[1]),long+'B')
  assert.ok(items(b).includes(' \\u0020now\\nNext\\tline\\u202e\\\\u202e🌷'))
  assert.doesNotMatch(items(b),/\u202e/)
  for (const part of ['Spring & summer','Spring <sale>',tagged,campaign.creative.imageUrl,'USD 25.000001 (25000001 micros)',
    'USD 1.000001 (1000001 micros)','2027-03-01','2027-04-30','["US", "CA"]','["en", "fr"]','["red, blue", "green"]',
    '["gardening"]','23','55','After a yes · the campaign is bought and its ads run once the network accepts them']) assert.ok(items(b).includes(part),part)
  const page = '/agents/approvals/'+b.id
  for (const path of ['/agents',page]) {
    const response = await owner(path)
    assert.equal(response.headers.get('cache-control'),'no-store')
    const html = await response.text()
    checkAmounts(html)
    assert.match(html,/&lt;script&gt;alert/)
    assert.match(html,/xxxxB&quot;/)
    assert.doesNotMatch(html,/<script>alert|<img|second-operation|Bearer |TRIVET_AD_NETWORK/)
    if (path===page) {
      assert.ok(html.includes('name="summary_sha256" value="'+b.summary_sha256+'"'))
      assert.ok(html.indexOf('Policy amount')<html.indexOf('data-approval-action="approve"'))
    }
    assert.doesNotMatch(await (await unsigned(path)).text(),/xxxxB|Spring &amp; summer/)
  }
  assert.equal((await unsigned('/agents/api/approvals/'+b.id)).status,401)
  const queue = await (await owner('/agents/api/approvals')).json()
  assert.deepEqual(queue.approvals.map(row=>row.summary),[b.summary,a.summary])
  assert.doesNotMatch(JSON.stringify(queue),/first-operation|second-operation|idempotency_key|TRIVET_AD_NETWORK|Bearer /)
  for (const [patch,code] of [[{summary_sha256:a.summary_sha256},'approval_summary_mismatch'],[{revision:b.revision+1},'revision_conflict']]) {
    const response = await post({...b,...patch})
    assert.equal(response.status,409)
    assert.equal((await response.json()).code,code)
  }
  // The held answer names the request in ids alone. With them the owner's Business shows the purchase on their Today.
  const [notedA,notedB] = [(await apply(first)).business_request,(await apply(second)).business_request]
  assert.equal(notedB.tool,'native_approval.reference')
  assert.deepEqual([notedB.arguments.id,notedB.arguments.tool,notedB.arguments.expires_at],[b.id,'trivet.campaign.apply',b.expires_at])
  assert.doesNotMatch(JSON.stringify(notedB),/Spring|sale/)
  const waiting = await today(notedB.arguments)
  assert.deepEqual([waiting.status,waiting.state,waiting.standing,waiting.path,waiting.classes],[200,'pending',false,page,b.classes])
  assert.match(waiting.ask.title,/Buy, change, pause or stop a paid campaign/)
  assert.match(waiting.ask.subject,/Create campaign "Spring & summer"/)
  const shown = [waiting.ask.text,...waiting.ask.lines].join('\n')
  for (const part of ['Spring <sale>','xxxxB"',tagged,'USD 25.000001 (25000001 micros)','its ads run once the network accepts them']) assert.ok(shown.includes(part),part)
  assert.equal((await today(notedB.arguments,{owner:'another'})).status,404)
  assert.equal((await decide(a,'reject')).state,'rejected')
  assert.equal((await today(notedA.arguments)).state,'rejected')
  assert.equal((await decide(a)).state,'rejected')
  const declined = await apply(first)
  assert.equal(declined.code,'approval_rejected')
  assert.match(declined.next,/Leave this request closed/)
  const conflict = await apply({...second,idempotency_key:first.idempotency_key})
  assert.equal(conflict.code,'idempotency_conflict')
  assert.match(conflict.next,/Do not repeat the action/)
  assert.deepEqual(await read({createKey:first.idempotency_key}),{found:false})
  assert.deepEqual([reads,writes],[[],[]])

  network.failNext('create')
  assert.equal((await decide(b)).state,'executed')
  const answered = await today(notedB.arguments)
  assert.deepEqual([answered.state,answered.ask],['executed',undefined])
  const done = await (await owner(page)).text()
  assert.match(done,/Approved\. The action ran/)
  assert.doesNotMatch(done,/Approved and done|data-approval-action="/)
  const lost = await (await owner('/app?campaigns')).text()
  assert.match(lost,/The network did not confirm the purchase, so it may or may not have been bought/)
  assert.match(lost,/is the full cap of 1 campaign that can still run\. \$25\.\d+ of it is for 1 purchase the network has not confirmed, which may never have been made\./)
  const activity = await (await owner('/agents')).text()
  assert.match(activity,/Approved\. The action ran/)
  assert.match(activity,/Declined/)
  assert.doesNotMatch(activity,/Waiting for an approver|Result sent to the agent/)
  assert.match(done,/not confirmed until the agent has checked it there/)
  assert.match(done,/Policy counts it as USD 25\.01, rounded up \(2,501 minor units\)/)
  assert.equal((await decide(b)).state,'executed')
  await restart()
  const {campaign:pending} = await read({createKey:second.idempotency_key})
  assert.deepEqual([pending.pending,pending.headroomMicros,reads.length],['create',null,0])
  const found = await read({id:pending.id})
  assert.deepEqual([found.read,found.resolved,found.campaign.network_state.status],['complete','create','active'])
  assert.deepEqual(reads,['/campaigns?requestId='+pending.id])
  assert.equal((await read({id:pending.id})).resolved,null)
  const collected = await raw(second)
  assert.equal(disposition(collected),'approval')
  assert.equal(receipt(collected).approval_id,b.id)
  assert.equal(receipt(collected).decision_id,b.decision_id)
  assert.equal(collected.structuredContent.state,'unknown')
  assert.equal((await raw(second))._meta['com.runeditrun/receipt'].id,receipt(collected).id)
  await policy()
  const afterPolicyChange = await raw(second)
  assert.equal(disposition(afterPolicyChange),'autonomous')
  assert.equal(receipt(afterPolicyChange).decision.disposition,'approval')
  assert.equal(receipt(afterPolicyChange).id,receipt(collected).id)
  assert.equal(afterPolicyChange.structuredContent.state,'unknown')
  assert.deepEqual(writes,[{method:'POST',path:'/campaigns',requestId:pending.id,status:'active',spec:{
    ...campaignWithoutKey(),name:'Spring & summer',audience:{...campaign.audience,locations:['US','CA'],languages:['en','fr']},
    creative:{...campaign.creative,headline:'Spring <sale>',body:long+'B',destination:tagged},
  }}])
})

test('a whole amount is named once in plain figures and stays on the page of the decided purchase',async t=>{
  const {policy,request,decide,owner,read} = await desk(t)
  await policy(false,held)
  const row = await request({...create('plain'),launch:true,campaign:{...campaign,dailyBudgetMicros:25000000,capMicros:400000000}})
  const page = async()=>(await owner('/agents/approvals/'+row.id)).text()
  for (const shown of [items(row),await page()]) {
    assert.match(shown,/Exact commitment · USD 400\.00\./)
    assert.doesNotMatch(shown,/micros|is rounded|rounded up|40,000 USD/)
  }
  assert.equal((await decide(row)).state,'executed')
  const done = await page()
  for (const line of ['Exact commitment · USD 400.00.','Daily budget · USD 25.00','Hard lifetime cap · USD 400.00']) assert.ok(done.includes(line),line)
  // The usual check before an ad runs asks nothing of the owner, so the page does not call the ad held.
  const [{id,networkId}] = (await read({})).campaigns
  network.revise(networkId,{status:'in_review',review:null})
  await read({id})
  const checking = await (await owner('/app?campaigns')).text()
  assert.match(checking,/The network is still checking the ad, so it does not run yet/)
  assert.doesNotMatch(checking,/Held for review|has not confirmed/)
})

test('a late yes is announced on the page and buys nothing once the end date is over',async t=>{
  const clock = movedClock(t), day = days => new Date(Date.now()+days*86400000).toISOString().slice(0,10)
  const {policy,renew,request,owner,operator,database,restart,writes} = await desk(t,undefined,clock.instant)
  await policy(false,{...held,rules:held.rules.map(rule=>rule.wait ? {...rule,wait:'P30D'} : rule)})
  const dated = (key,start,end) => request({...create(key),launch:true,campaign:{...campaign,key,startDate:day(start),endDate:day(end)}})
  const late = await dated('late',1,9), over = await dated('over',1,2), start = day(1)
  assert.ok((await (await owner('/agents/approvals/'+late.id)).text()).includes('A yes after '+start+' still asks the ad network for these dates. The network starts it late or refuses it. If it refuses, nothing is bought.'))
  assert.doesNotMatch(items(over),/nothing left to run/)
  clock.move(4*86400000)
  await restart()
  await renew()
  const back = await operator(await (await database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id'))
  const yes = async ({id,revision,summary_sha256}) => {
    await back('/agents/api/approvals/'+id+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})
    return (await (await back('/agents/api/approvals/'+id)).json()).approval
  }
  assert.equal((await yes(late)).state,'executed')
  assert.deepEqual(writes.map(w=>w.spec.startDate),[start])
  const refused = await yes(over)
  assert.deepEqual([refused.state,refused.code,writes.length],['refused','approval_evidence_changed',1])
})

function campaignWithoutKey() {
  const {key,...spec} = campaign
  return spec
}

test('changes compare intent, refuse stale decisions and drift, and keep the committed cap on denial',async t=>{
  const {policy,request,decide,apply,raw,read,restart,writes,owner} = await desk(t)
  const bought = await raw(create('original'))
  assert.equal(disposition(bought),'autonomous')
  assert.equal(receipt(bought),undefined)
  const {id,networkId} = bought.structuredContent.campaign
  const lower = {op:'change',id,revision:1,idempotency_key:'reduce',set:{capMicros:15000000}}
  await policy(false,{...held,rules:[...held.rules,hold('standard')]})
  const reduction = await request(lower)
  assert.equal((await decide(reduction,'reject')).state,'rejected')
  assert.equal((await apply(lower)).code,'approval_rejected')
  const autonomousReplay = await raw(create('original'))
  assert.equal(autonomousReplay._meta['com.runeditrun/error'].code,'approval_required')
  assert.equal(receipt(autonomousReplay),undefined)
  const refused = JSON.parse(autonomousReplay.content[0].text)
  assert.equal(refused.approval,undefined)
  assert.match(refused.message,/earlier action may have taken effect/)
  assert.match(refused.next,/Do not repeat the action, switch keys or widen policy/)
  const retained = (await read({id})).campaign
  assert.deepEqual([retained.revision,retained.capMicros,retained.headroomMicros,writes.length],[1,25000001,25000001,1])
  const resume = await request({op:'resume',id,idempotency_key:'old-resume'})
  const set = {name:'Autumn',creative:{headline:'Today only',body:' Last chance! ',destination:'https://example.invalid/autumn'},
    dailyBudgetMicros:2000000,capMicros:25000002,endDate:'2027-05-31',audience:{locations:['AU'],ageMin:33,keywords:['red','blue']}}
  const edit = {op:'change',id,revision:1,set,idempotency_key:'edit'}
  const stale = await request({...edit,idempotency_key:'earlier',set:{...set,creative:{...set.creative,body:'Different'}}})
  const change = await request(edit)
  assert.notEqual(change.summary_sha256,stale.summary_sha256)
  assert.equal(change.summary.target.id,id)
  const preview = await (await owner('/agents/approvals/'+change.id)).text()
  assert.match(preview,/Policy amount USD\s0\.01 \(1 minor unit\)/)
  assert.doesNotMatch(preview,/<p>Amount:/)
  assert.equal(change.summary.amount,undefined) // A one-micro increase must never display as a zero charge.
  assert.deepEqual(change.classes.map(c=>[c.class,c.facts.measure]),[['money',1],['external',1]])
  for (const part of [networkId,'Campaign revision 1','Spring & summer','Autumn','Body (current) · "Find a garden centre."',
    'Body (proposed) · "Last chance!"','Image URL (proposed) · none','Maximum age (proposed) · not set','Languages (proposed) · not set',
    'After a yes · the campaign stays paused','Changes · audience, lifetime cap, ad words, image and address, daily budget, end date, name','Exact cap increase · USD 0.000001 (1 micro)','USD 25.000001','USD 25.000002',
    'USD 1.000001','USD 2.00','2027-04-30','2027-05-31','["AU"]','["red", "blue"]',tagged,
    'https://example.invalid/autumn?utm_source=broker.invalid&utm_medium=paid&utm_campaign=spring'])
    assert.ok(items(change).includes(part),part)
  assert.ok(items(resume).includes(campaign.creative.body))
  assert.equal(writes.length,1)
  assert.equal((await decide(change)).state,'executed')
  assert.deepEqual(writes[1].set,{...set,creative:{...set.creative,body:'Last chance!',
    destination:'https://example.invalid/autumn?utm_source=broker.invalid&utm_medium=paid&utm_campaign=spring'}})
  await restart()
  for (const row of [stale,resume]) {
    const denied = await decide(row)
    assert.deepEqual([denied.state,denied.code],['refused','approval_evidence_changed'])
  }
  const stalePage = await (await owner('/agents/approvals/'+stale.id)).text()
  assert.match(stalePage,/Refused: the facts or policy changed first/)
  assert.doesNotMatch(stalePage,/Declined/)
  const outdated = await apply({...edit,idempotency_key:'stale-revision'})
  assert.deepEqual([outdated.code,outdated.current_revision],['revision_conflict',2])
  assert.match(outdated.next,/trivet\.campaign\.read/)
  assert.doesNotMatch(outdated.message+outdated.next,/nothing was sent|resend|expected_revision/i)
  const next = await request({op:'resume',id,idempotency_key:'new-resume'})
  const up = await request({...edit,revision:2,set:{capMicros:50000000},idempotency_key:'new-increase'})
  network.revise(networkId,{creative:{...writes[1].set.creative,body:'Unreviewed'},review:'Private broker note'})
  for (const row of [next,up]) {
    const denied = await decide(row)
    assert.deepEqual([denied.state,denied.code],['refused','campaign_unconfirmed'])
    assert.doesNotMatch(JSON.stringify(denied.summary),/Unreviewed|Private broker note/)
  }
  assert.deepEqual((await read({id})).campaign.drift,['creative'])
  assert.deepEqual(writes.map(w=>w.method),['POST','PATCH'])
})

test('the daily money ceiling is rechecked at execution and lost purchases keep counting',async t=>{
  let lookup
  const {policy,request,decide,post,apply,read,raw,owner,database,reads,writes,restart} = await desk(t,async req=>{
    const response = await network.fetch(req)
    if (!lookup || req.method!=='GET') return response
    const {campaigns:[match]} = await response.json()
    return Response.json({campaigns:lookup(match)})
  })
  const limit = {amount:2501,currency:'USD'}
  const ceiling = {...held,rules:[{id:'default',class:'*',do:'blocked'},hold('money',{seed:'trivet',max:limit,max_per_day:limit}),
    {id:'ads',class:'external',do:'autonomous'},{id:'read',class:'sensitive',do:'autonomous'}]}
  await policy(false,ceiling)
  const firstBlock = await apply({...create('over-limit'),campaign:{...campaign,capMicros:25010001}})
  assert.equal(firstBlock.code,'policy_blocked')
  assert.match(firstBlock.message,/This attempt was refused before execution. Earlier calls may have taken effect/)
  assert.match(firstBlock.next,/keep its key and arguments.*authorized read.*Do not repeat the action, switch keys or widen policy/)
  assert.equal((await apply({...create('currency'),campaign:{...campaign,currency:'EUR'}})).code,'policy_blocked')
  const rejected = await request(create('decline'))
  const first = await request(create('only'))
  const later = await request(create('other'))
  const repeat = await apply(create('only'))
  assert.deepEqual([repeat.code,repeat.approval.id],['approval_required',first.id])
  assert.match(repeat.message,/This request is pending/)
  assert.match(repeat.next,/original idempotency_key.*Current policy still applies/)
  const waiting = await (await owner('/agents')).text()
  assert.match(waiting,/Repeated request/)
  assert.match(waiting,/Waiting for an approver/)
  assert.doesNotMatch(waiting,/Result sent|Tool returned/)
  assert.deepEqual(await read({createKey:'over-limit'}),{found:false})
  assert.equal((await decide(rejected,'reject')).state,'rejected')
  assert.equal(writes.length,0)
  network.failNext('create')
  assert.equal((await decide(first)).state,'executed')
  await restart()
  // The yes is decided again against today's spend, which the second purchase would now exceed.
  // Nothing ran, so the yes is given back and the request waits for the next day's limit.
  const denied = await post(later), tomorrow = new Date(Math.floor(Date.now()/864e5+1)*864e5).toISOString()
  const {code,again_from,approval} = await denied.json()
  assert.deepEqual([denied.status,code,again_from,approval.state],[409,'policy_blocked',tomorrow,'pending'])
  assert.equal(writes.length,1)
  assert.equal((await apply(create('another'))).code,'policy_blocked')
  // The matching receipt counts its own charge once. A new revision cannot
  // use that exception, even with the same document and original key.
  const collected = await raw(create('only'))
  assert.equal(receipt(collected).approval_id,first.id)
  assert.equal(collected.structuredContent.state,'unknown')
  assert.equal(writes.length,1)
  // An approved purchase keeps its one receipt under a later revision of the same ceiling.
  await policy(false,ceiling)
  const again = await raw(create('only'))
  assert.equal(receipt(again).id,receipt(collected).id)
  assert.deepEqual(again.structuredContent,collected.structuredContent)
  assert.equal(writes.length,1)
  // A policy that no longer allows money at all still withholds it.
  await policy(false,{...ceiling,rules:ceiling.rules.filter(rule=>rule.id!=='money')})
  const blocked = await raw(create('only'))
  assert.equal(blocked._meta['com.runeditrun/error'].code,'policy_blocked')
  assert.equal(receipt(blocked),undefined)
  assert.equal(blocked.structuredContent,undefined)
  const refusal = JSON.parse(blocked.content[0].text)
  assert.deepEqual([refusal.message,refusal.next],[firstBlock.message.replace('revision 2','revision 4'),firstBlock.next])
  assert.match(await (await owner('/agents')).text(),/Company policy blocked this call\. Check any earlier request separately/)
  assert.deepEqual(await read({createKey:'other'}),{found:false})
  const pending = (await read({createKey:'only'})).campaign
  assert.deepEqual([pending.id,pending.pending,pending.capMicros,pending.headroomMicros,reads.length],
    [writes[0].requestId,'create',25000001,null,0])
  const id = pending.id
  for (lookup of [()=>[],c=>[c,c],c=>[{...c,dailyBudgetMicros:0}],c=>[{...c,dailyBudgetMicros:c.capMicros+1}]]) {
    const bad = await read({id})
    assert.deepEqual([bad.read,bad.resolved,bad.brokerConfiguration,bad.campaign.pending,bad.campaign.headroomMicros],
      ['read_failed',null,null,'create',null])
  }
  lookup = null
  const recovered = await read({id}), fresh = await read({id})
  assert.deepEqual([recovered.resolved,fresh.resolved],['create',null])
  assert.deepEqual(reads,[...Array(5).fill('/campaigns?requestId='+id),'/campaigns/'+recovered.campaign.networkId])
  for (const {campaign:c,read,brokerConfiguration:broker} of [recovered,fresh]) {
    assert.deepEqual([read,c.id,c.pending,c.uncertainty,c.drift,c.capMicros,c.network_state.status,c.network_state.spentMicros],
      ['complete',id,null,null,[],25000001,'paused',0])
    assert.deepEqual(broker,{...writes[0].spec,version:'1',as_of:c.network_state.as_of,freshness:'current',differences:[]})
  }
  const db = await database()
  const usage = await db.prepare("SELECT classes FROM agent_door_usage WHERE json_extract(classes,'$[0].class')='money'").all()
  assert.deepEqual(usage.results.map(row=>JSON.parse(row.classes)),[first.classes])
  const saved = JSON.parse(await db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(first.id).first('result'))
  assert.deepEqual([saved.receipt.approval_id,saved.receipt.decision_id,saved.result.state,saved.result.campaign.id],
    [first.id,first.decision_id,'unknown',id])
  // The door adds its line about outside words to the answer and not to the stored result.
  const {_notice,...answered} = collected.structuredContent
  assert.match(_notice,/words from people outside the company/)
  assert.deepEqual(answered,saved.result)
  assert.equal(receipt(collected).id,saved.receipt.id)
  assert.match(saved.result.detail,/503/)
  assert.equal((await apply(create('after-confirmation'))).code,'policy_blocked')
  assert.equal(writes.length,1)
})

test('review follows execution, while invalid addresses and a broker refusal give no approval receipt',async t=>{
  const {policy,raw,apply,owner,read,writes} = await desk(t)
  await policy(false,{...autonomousPolicy(),reviewers:['sponsor'],rules:[...autonomousPolicy().rules,
    {id:'ads',class:'external',do:'review'}]})
  for (const field of ['imageUrl','destination']) {
    for (const url of ['https://user@example.invalid','https://example.invalid/?access_token=private','https://']) {
      const bad = {...create(crypto.randomUUID()),campaign:{...campaign,creative:{...campaign.creative,[field]:url}}}
      const result = await apply(bad)
      assert.deepEqual([result.code,result.field],['invalid_arguments','campaign.creative.'+field])
      assert.ok(!JSON.stringify(result).includes(url))
    }
  }
  assert.equal(writes.length,0)
  const refused = await raw({...create('refused'),campaign:{...campaign,creative:{...campaign.creative,headline:'Guaranteed results'}}})
  assert.equal(refused._meta['com.runeditrun/error'].code,'network_refused')
  assert.equal(receipt(refused),undefined)
  assert.doesNotMatch(refused.content[0].text,/nothing changed/i)
  assert.deepEqual(await read({createKey:'refused'}),{found:false})
  const result = await raw(create('review'))
  assert.equal(disposition(result),'review')
  assert.equal(receipt(result),undefined)
  assert.deepEqual([result.structuredContent.state,writes.length],['applied',2])
  const {reviews} = await (await owner('/agents/api/reviews')).json()
  assert.equal(reviews.length,1)
  assert.equal(reviews[0].id,result._meta['com.runeditrun/review'].id)
  const dashboard = await (await owner('/agents')).text()
  checkAmounts(dashboard)
  assert.match(dashboard,/Ran, for you to review/)
  assert.ok(items(reviews[0]).includes(campaign.creative.body))
  assert.match(items(reviews[0]),/After a yes · the campaign is bought paused, so no ads run yet/)
  assert.deepEqual((await (await owner('/agents/api/approvals')).json()).approvals,[])
})

test('sponsor demotion, Pause and withdrawal cannot turn a hold into a buy',async t=>{
  const clock = movedClock(t)
  const {database,credential,policy,renew,owner,operator,request,apply,decide,post,get,restart,rpc,writes,reads} =
    await desk(t,undefined,clock.instant)
  const buyer = {sub:'buyer',email:'buyer@example.invalid'}
  const db = await database()
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('buyer',?,'Buyer','admin','active',1)").bind(buyer.email).run()
  await db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'buyer',0,'active',?,'admin')").bind(buyer.email,buyer.sub).run()
  const client = await credential('campaigns:write',buyer,'buyer-agent')
  const buyerSession = await operator('buyer')
  await policy(false,{...held,rules:[...autonomousPolicy().rules,hold('money',{approver:['role:owner']})]})
  const row = await request(create('buyer'),client)
  const path = '/agents/api/approvals/'+row.id
  assert.equal((await buyerSession(path+'/approve',{method:'POST',body:JSON.stringify(row)})).status,403)
  await db.prepare("UPDATE oa_operators SET role='member' WHERE id='buyer'").run()
  await restart()
  assert.deepEqual((await rpc(client,'tools/list')).tools,[])
  assert.equal((await apply(create('demoted'),client)).code,'forbidden')
  assert.equal((await decide(row)).state,'refused')
  await policy(false,held)
  const paused = await request(create('pause'))
  assert.equal((await buyerSession('/agents/api/approvals/'+paused.id)).status,401)
  const member = await operator('buyer')
  assert.equal((await member('/agents/api/approvals/'+paused.id)).status,403)
  assert.doesNotMatch(await (await member('/agents/approvals/'+paused.id)).text(),/garden centre/)
  await policy(true,held)
  assert.equal((await apply(create('pause'))).code,'agents_paused')
  assert.equal((await decide(paused)).code,'approval_authority_lost')
  await policy(false,held)
  assert.equal((await decide(paused)).state,'refused')
  // Natural expiry stays distinct from permanent invalidation by withdrawal. The request has
  // the policy's wait as its own deadline: it outlives the bearer that asked and still ends.
  const short = await credential('campaigns:write',undefined,undefined,8)
  const expiring = await request(create('expiring'),short)
  const delay = Date.parse(expiring.expires_at)-Date.now()
  assert.ok(delay>3590000 && delay<=3600000)
  clock.move(delay+1000)
  await restart()
  await renew()
  assert.equal((await get(expiring.id)).state,'expired')
  const expired = await post(expiring)
  assert.equal(expired.status,409)
  assert.equal((await expired.json()).code,'approval_expired')
  const withdrawn = await request(create('withdrawn'))
  await policy(false,held,{agents:['planner'],consents:[]})
  const closed = {...withdrawn,state:'refused',code:'approval_authority_lost'}
  assert.deepEqual(await get(withdrawn.id),closed)
  assert.deepEqual(await decide(withdrawn),closed)
  assert.equal((await apply(create('withdrawn'))).code,'unauthenticated')
  assert.equal((await owner(path)).status,200)
  assert.deepEqual([reads,writes],[[],[]])
})

test('Business Stop survives restart with a pending campaign',async t=>{
  const {database,policy,request,apply,decide,restart,writes} = await desk(t)
  await policy(false,held)
  const pending = await request(create('stop'))
  await (await database()).prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
  await restart()
  assert.equal((await apply(create('stop'))).code,'unauthenticated')
  assert.equal((await decide(pending)).state,'refused')
  assert.deepEqual(writes,[])
})

test('a stale approval and a decline remain distinct after a policy revision',async t=>{
  const {policy,request,owner,decide,writes} = await desk(t)
  await policy(false,held)
  const euro = await request({...create('euro'),campaign:{...campaign,currency:'EUR'}})
  const undeclared = await (await owner('/agents/approvals/'+euro.id)).text()
  assert.ok(undeclared.includes('Recorded value 2501 (EUR, unit unknown)'))
  assert.ok(undeclared.includes('Amount: Recorded value 25 (EUR, unit unknown)'))
  assert.doesNotMatch(undeclared,/Policy amount EUR/)
  const second = await request(create('separate'))
  // The revision names another approver, so the owner's yes is no longer the one it needs.
  await policy(false,{...held,rules:held.rules.map(rule=>rule.do==='approval' ? {...rule,approver:['role:editor']} : rule)})
  const stale = await decide(euro)
  assert.deepEqual([stale.state,stale.code],['refused','approval_evidence_changed'])
  assert.equal((await decide(second,'reject')).state,'rejected')
  const activity = await (await owner('/agents')).text()
  const linked = row=>activity.split('href="/agents/approvals/'+row.id+'"').slice(1).map(s=>s.split('</li>')[0])
  assert.ok(linked(euro).some(text=>text.includes('Refused: the facts or policy changed first')))
  assert.ok(linked(second).some(text=>text.includes('Declined')))
  assert.doesNotMatch(activity,/Waiting for an approver|Waiting for approval|data-approval-id=/)
  assert.deepEqual(writes,[])
})

test('full-length URLs and large audiences stay visible through the final value',async t=>{
  const {policy,request,owner,decide,writes} = await desk(t)
  await policy(false,held)
  const prefix = 'https://example.invalid/'
  const address = prefix+'a'.repeat(1999-prefix.length)
  const keywords = Array.from({length:200},(_,i)=>String(i).padStart(120,'k'))
  const large = {...campaign,audience:{locations:['US'],keywords},
    creative:{...campaign.creative,destination:address+'Z',imageUrl:address+'Y'}}
  const proposal = await request({...create('large'),campaign:large})
  const html = await (await owner('/agents/approvals/'+proposal.id)).text()
  for (const value of [address+'Z?utm_source=broker.invalid',address+'Y',keywords.at(-1)]) {
    assert.ok(items(proposal).includes(value))
    assert.ok(html.includes(value))
  }
  assert.equal((await decide(proposal)).state,'executed')
  assert.deepEqual(writes[0].spec.audience.keywords,keywords)
  assert.equal(writes[0].spec.creative.destination,address+'Z?utm_source=broker.invalid&utm_medium=paid&utm_campaign=spring')
})

test('live approval binds the paused ad, checks the broker cap and cannot undo Stop',async t=>{
  const {policy,apply,raw,request,decide,writes,read} = await desk(t)
  const {id,networkId} = (await apply(create('paused'))).campaign
  await policy(false,held)
  const resume = {op:'resume',id,idempotency_key:'publish'}
  const proposal = await request(resume)
  assert.deepEqual(proposal.classes.map(c=>c.class),['live'])
  assert.equal(proposal.summary.amount,undefined)
  assert.match(items(proposal),/Now · paused/)
  assert.match(items(proposal),/After a yes · its ads run again/)
  assert.match(items(proposal),/The ads can spend what is left of the hard lifetime cap of USD 25\.000001/)
  assert.ok(items(proposal).includes(campaign.creative.body))
  assert.equal(writes.length,1)
  assert.equal((await decide(proposal)).state,'executed')
  assert.equal((await read({id})).campaign.network_state.status,'active')
  assert.equal((await apply({op:'pause',id,idempotency_key:'pause'})).campaign.status,'paused')
  const blocked = await request({...resume,idempotency_key:'cap'})
  network.deliver(networkId,'2027-03-07',{spendMicros:campaign.capMicros})
  assert.equal((await decide(blocked)).code,'cap_reached')
  assert.equal((await read({id})).campaign.headroomMicros,0)
  const obsolete = await request({...resume,idempotency_key:'before-stop'})
  assert.equal((await apply({op:'stop',id,idempotency_key:'stop'})).campaign.status,'stopped')
  assert.equal((await decide(obsolete)).state,'refused')
  const original = await raw(resume)
  assert.equal(receipt(original).approval_id,proposal.id)
  assert.equal(original.structuredContent.campaign.status,'active')
  assert.equal((await read({id})).campaign.status,'stopped')
  assert.deepEqual(writes.map(w=>w.status),['paused','active','paused','stopped'])
})
