import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import network from './ad-network.mjs'
import { campaign, create, desk, held, hold, tagged } from './campaign-review.mjs'

const items = row => row.summary.items.join('\n')
const disposition = result => result._meta['com.runeditrun/decision'].disposition
const receipt = result => result._meta['com.runeditrun/receipt']

test('private person pages and MCP distinguish two ads through the last character and recover a lost launch once',async t=>{
  const {policy,request,decide,post,owner,unsigned,apply,raw,read,restart,writes,reads} = await desk(t)
  await policy(false,held)
  const prefix = '<script>alert("sale")</script> & \'offer\'  now\nNext\tline\u202e\\u202e🌷'
  const long = prefix+'x'.repeat(499-Array.from(prefix).length)
  const first = {...create('first-operation',long+'A'),launch:true}
  const second = {...create('second-operation',long+'B'),launch:true}
  const a = await request(first), b = await request(second)
  assert.notEqual(a.summary_sha256,b.summary_sha256)
  assert.deepEqual(a.summary.items.filter(s=>!s.startsWith('Body ')),b.summary.items.filter(s=>!s.startsWith('Body ')))
  assert.deepEqual(a.classes.map(c=>[c.class,c.facts.measure]),[['money',2501],['external',1]])
  assert.equal(JSON.parse(b.summary.items.find(s=>s.startsWith('Body ')).split(' · ')[1]),long+'B')
  assert.ok(items(b).includes(' \\u0020now\\nNext\\tline\\u202e\\\\u202e🌷'))
  assert.doesNotMatch(items(b),/\u202e/)
  for (const part of ['Spring & summer','Spring <sale>',tagged,campaign.creative.imageUrl,'USD 25.000001 (25000001 micros)',
    'USD 1.000001 (1000001 micros)','2027-03-01','2027-04-30','["US", "CA"]','["en", "fr"]','["red, blue", "green"]',
    '["gardening"]','23','55','Requested delivery · active']) assert.ok(items(b).includes(part),part)
  const page = '/agents/approvals/'+b.id
  for (const path of ['/agents',page]) {
    const response = await owner(path)
    assert.equal(response.headers.get('cache-control'),'no-store')
    const html = await response.text()
    assert.match(html,/&lt;script&gt;alert/)
    assert.match(html,/xxxxB&quot;/)
    assert.doesNotMatch(html,/<script>alert|<img|second-operation|Bearer |TRIVET_AD_NETWORK/)
    if (path===page) assert.ok(html.includes('name="summary_sha256" value="'+b.summary_sha256+'"'))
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
  assert.equal((await decide(a,'reject')).state,'rejected')
  assert.equal((await decide(a)).state,'rejected')
  assert.equal((await apply(first)).code,'approval_rejected')
  assert.equal((await apply({...second,idempotency_key:first.idempotency_key})).code,'idempotency_conflict')
  assert.deepEqual(await read({createKey:first.idempotency_key}),{found:false})
  assert.deepEqual([reads,writes],[[],[]])

  network.failNext('create')
  assert.equal((await decide(b)).state,'executed')
  const done = await (await owner(page)).text()
  assert.match(done,/Approved and done/)
  assert.match(done,/unknown delivery outcome/)
  assert.match(done,/2,501 USD counts minor units.*USD 25\.01/)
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

function campaignWithoutKey() {
  const {key,...spec} = campaign
  return spec
}

test('changes compare intent, refuse stale decisions and drift, and keep the committed cap on denial',async t=>{
  const {policy,request,decide,apply,raw,read,restart,writes} = await desk(t)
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
  assert.equal(change.summary.amount,undefined) // A one-micro increase must never display as a zero charge.
  assert.deepEqual(change.classes.map(c=>[c.class,c.facts.measure]),[['money',1],['external',1]])
  for (const part of [networkId,'Campaign revision 1','Spring & summer','Autumn','Body (current) · "Find a garden centre."',
    'Body (proposed) · "Last chance!"','Image URL (proposed) · none','Maximum age (proposed) · not set','Languages (proposed) · not set',
    'Requested delivery · paused (unchanged)','Exact cap increase · USD 0.000001 (1 micro)','USD 25.000001','USD 25.000002',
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
  const {policy,request,decide,apply,read,writes,restart} = await desk(t)
  const limit = {amount:2501,currency:'USD'}
  const ceiling = {...held,rules:[{id:'default',class:'*',do:'blocked'},hold('money',{seed:'trivet',max:limit,max_per_day:limit}),
    {id:'ads',class:'external',do:'autonomous'},{id:'read',class:'sensitive',do:'autonomous'}]}
  await policy(false,ceiling)
  for (const patch of [{capMicros:25010001},{currency:'EUR'}]) {
    assert.equal((await apply({...create(crypto.randomUUID()),campaign:{...campaign,...patch}})).code,'policy_blocked')
  }
  const rejected = await request(create('decline'))
  const first = await request(create('only'))
  const later = await request(create('other'))
  assert.equal((await decide(rejected,'reject')).state,'rejected')
  assert.equal(writes.length,0)
  network.failNext('create')
  assert.equal((await decide(first)).state,'executed')
  await restart()
  const denied = await decide(later)
  assert.deepEqual([denied.state,denied.code],['refused','approval_evidence_changed'])
  assert.equal((await apply(create('another'))).code,'policy_blocked')
  // Admission checks today's ceiling before returning even a saved result.
  assert.equal((await apply(create('only'))).code,'policy_blocked')
  assert.deepEqual(await read({createKey:'other'}),{found:false})
  const pending = (await read({createKey:'only'})).campaign
  assert.equal(pending.headroomMicros,null)
  assert.equal((await read({id:pending.id})).resolved,'create')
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
  assert.deepEqual(await read({createKey:'refused'}),{found:false})
  const result = await raw(create('review'))
  assert.equal(disposition(result),'review')
  assert.equal(receipt(result),undefined)
  assert.deepEqual([result.structuredContent.state,writes.length],['applied',2])
  const {reviews} = await (await owner('/agents/api/reviews')).json()
  assert.equal(reviews.length,1)
  assert.equal(reviews[0].id,result._meta['com.runeditrun/review'].id)
  assert.ok(items(reviews[0]).includes(campaign.creative.body))
  assert.match(items(reviews[0]),/Requested delivery · paused/)
  assert.deepEqual((await (await owner('/agents/api/approvals')).json()).approvals,[])
})

test('sponsor demotion, Pause and withdrawal cannot turn a hold into a buy',async t=>{
  const {database,credential,policy,owner,operator,request,apply,decide,post,get,restart,rpc,writes,reads} = await desk(t)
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
  assert.equal((await decide(paused)).code,'agents_paused')
  await policy(false,held)
  const withdrawn = await request(create('withdrawn'))
  await policy(false,held,{agents:['planner'],consents:[]})
  assert.equal((await get(withdrawn.id)).state,'expired')
  const expired = await post(withdrawn)
  assert.equal(expired.status,409)
  assert.equal((await expired.json()).code,'approval_expired')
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
  assert.match(items(proposal),/Current delivery intent · paused/)
  assert.match(items(proposal),/Requested delivery · active/)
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
