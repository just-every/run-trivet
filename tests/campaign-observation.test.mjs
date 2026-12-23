import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'
import { campaign, create, desk, held, hold, tagged } from './campaign-review.mjs'

test('only an ID read compares the exact GET configuration with saved intent',async t=>{
  const {apply,read,call,writes,reads} = await desk(t)
  const receipt = await apply(create('spring'))
  const {id,networkId,creative,audience} = receipt.campaign
  assert.equal((await call('campaigns:write','campaign.read',{id})).code,'insufficient_scope')
  for (const result of [receipt,await read({}),await read({createKey:'spring'})])
    assert.ok(!JSON.stringify(result).includes('brokerConfiguration'))
  assert.deepEqual(reads,[])
  const first = await read({id})
  assert.deepEqual(first.brokerConfiguration,{
    freshness:'current',version:'1',as_of:first.campaign.network_state.as_of,differences:[],
    name:campaign.name.trim(),creative:{...creative,destination:tagged},audience,
    startDate:campaign.startDate,endDate:campaign.endDate,dailyBudgetMicros:campaign.dailyBudgetMicros,
    capMicros:campaign.capMicros,currency:'USD',
  })
  assert.ok(Number.isFinite(Date.parse(first.brokerConfiguration.as_of)))
  const body = '  Different text.\nSame headline.  '
  network.revise(networkId,{creative:{...creative,body}})
  const second = await read({id})
  assert.deepEqual(second.brokerConfiguration.differences,['creative.body'])
  assert.equal(second.brokerConfiguration.creative.body,body)
  assert.deepEqual(second.campaign.creative,creative)
  assert.deepEqual(second.campaign.drift,['creative'])
  network.revise(networkId,{creative:{...creative,destination:tagged.replace('a+b','a%20b')}})
  const spelling = (await read({id})).brokerConfiguration
  assert.deepEqual(spelling.differences,['creative.destination'])
  assert.equal(spelling.creative.destination,tagged.replace('a+b','a%20b'))
  const changed = {
    creative:{headline:'New offer',body,destination:tagged.replace('a+b','a%20b')+'-later',imageUrl:'https://example.invalid/new.png'},
    audience:{locations:['GB'],languages:['fr'],ageMin:27,keywords:['green','red, blue']},
    startDate:'2027-03-02',endDate:null,
  }
  network.revise(networkId,changed)
  const {campaign:local,brokerConfiguration:observed} = await read({id})
  for (const [key,value] of Object.entries(changed)) assert.deepEqual(observed[key],value)
  assert.deepEqual(observed.differences,['startDate','endDate','creative.headline','creative.body','creative.imageUrl',
    'creative.destination','audience.locations','audience.ageMin','audience.ageMax','audience.languages','audience.keywords','audience.interests'])
  assert.deepEqual([local.revision,local.creative,local.audience,local.drift],[1,creative,audience,['startDate','endDate','audience','creative']])
  assert.deepEqual(reads,Array(4).fill('/campaigns/'+networkId))
  assert.equal(writes.length,1)
})

test('collecting a held read checks the broker again and never substitutes the approved snapshot',async t=>{
  const {apply,rpc,policy,get,decide,reads,writes} = await desk(t)
  const {id,networkId,creative} = (await apply(create('held-read'))).campaign
  await policy(false,{...held,rules:[...held.rules,hold('sensitive')]})
  const read = (requestState,args={id}) => rpc('campaigns:read','tools/call',
    {name:'trivet.campaign.read',arguments:args,requestState})
  const pending = await read()
  const approval = pending._meta['com.runeditrun/error'].approval
  assert.ok(pending.requestState)
  assert.deepEqual(reads,[])
  assert.equal((await decide(await get(approval.id))).state,'executed')
  assert.equal(reads.length,1)
  network.deliver(networkId,new Date().toISOString().slice(0,10),{spendMicros:1250000,clicks:3})
  const wrong = await read(pending.requestState,{createKey:'held-read'})
  assert.equal(wrong._meta['com.runeditrun/error'].code,'invalid_arguments')
  const collected = await read(pending.requestState)
  assert.equal(collected._meta['com.runeditrun/receipt'].approval_id,approval.id)
  assert.equal(collected.structuredContent.campaign.network_state.spentMicros,1250000)
  // A new entry in a list was not in the approved answer. The door would hide it, so the collection is refused instead.
  network.revise(networkId,{creative:{...creative,body:'A later offer'}})
  const later = await read(pending.requestState)
  assert.equal(later._meta['com.runeditrun/error'].code,'approval_evidence_changed')
  assert.equal(later.structuredContent,undefined)
  network.revise(networkId,{creative:{...creative,body:null}})
  const failed = await read(pending.requestState)
  assert.equal(failed._meta['com.runeditrun/error'].code,'read_failed')
  assert.equal(failed.structuredContent,undefined)
  assert.equal(failed._meta['com.runeditrun/receipt'],undefined)
  assert.doesNotMatch(JSON.stringify(failed),/brokerConfiguration|A later offer|garden centre|25000001|measure|spentMicros/)
  assert.ok(!JSON.stringify(failed).includes(collected._meta['com.runeditrun/receipt'].id))
  assert.deepEqual([reads.length,writes.length],[4,1])
})

test('a full audience and expanded tagged URL survive intact, without broker metadata',async t=>{
  const {apply,read,database} = await desk(t)
  const prefix = 'https://example.invalid/'
  const destination = prefix+'a'.repeat(2000-prefix.length)
  const keywords = Array.from({length:200},(_,i)=>String(i).padStart(120,'k'))
  const large = {...campaign,creative:{...campaign.creative,destination},audience:{locations:['US'],keywords}}
  const {id,networkId,creative} = (await apply({...create('large'),campaign:large})).campaign
  const {imageUrl,...withoutImage} = creative
  assert.ok(imageUrl)
  network.revise(networkId,{creative:withoutImage,internalRoute:'withheld'})
  const result = await read({id})
  assert.deepEqual(result.brokerConfiguration.differences,['creative.imageUrl'])
  assert.deepEqual(result.brokerConfiguration.creative,withoutImage)
  assert.ok(result.brokerConfiguration.creative.destination.length > 2000)
  assert.deepEqual(result.brokerConfiguration.audience.keywords,keywords)
  assert.ok(!JSON.stringify(result).includes('withheld'))
  const stored = await (await database()).prepare('SELECT observed FROM trivet_campaigns WHERE id=?').bind(id).first('observed')
  assert.ok(!stored.includes('withheld') && !stored.includes('brokerConfiguration'))
})

test('lost replies settle once, with current observations separate from outstanding requests',async t=>{
  const {apply,read,writes,restart} = await desk(t)
  network.failNext('create')
  const lost = await apply(create('lost'))
  assert.equal(lost.state,'unknown')
  const {id} = (await read({createKey:'lost'})).campaign
  const recovered = await read({id})
  assert.deepEqual([recovered.resolved,recovered.brokerConfiguration.creative.destination],['create',tagged])
  const {networkId,creative} = recovered.campaign
  const set = {creative:{headline:creative.headline,body:'Replacement',destination:tagged}}
  const edit = {op:'change',id,revision:1,set,idempotency_key:'edit'}
  network.failNext('change')
  const unknown = await apply(edit)
  assert.equal(unknown.state,'unknown')
  network.revise(networkId,{creative:{...creative,body:'Other edit'}})
  await restart()
  const partial = await read({id})
  assert.deepEqual([partial.read,partial.resolved,partial.campaign.pending,partial.campaign.headroomMicros],['partial',null,'change',null])
  assert.deepEqual(partial.campaign.pendingChange.set,set)
  assert.deepEqual(partial.campaign.creative,creative)
  assert.deepEqual([partial.brokerConfiguration.version,partial.brokerConfiguration.creative.body],['3','Other edit'])
  network.revise(networkId,{...set,endDate:null})
  const settled = await read({id})
  assert.deepEqual([settled.resolved,settled.campaign.revision,settled.campaign.creative],['change',2,set.creative])
  assert.deepEqual(settled.brokerConfiguration.differences,['endDate'])
  assert.equal((await read({id})).resolved,null)
  assert.deepEqual(await apply(edit),unknown)
  assert.deepEqual(writes.map(w=>w.method),['POST','PATCH'])
})

test('failed and contested GETs withhold configuration, Stop and changed authority hold',async t=>{
  let reply, echo, revoke = false
  const {call,policy} = await campaignWorker(t,async req=>{
    if (req.method === 'GET') {
      if (revoke) await policy(false,undefined,{agents:['planner'],consents:[]})
      if (reply) return reply
    }
    const response = await network.fetch(req), body = await response.json()
    if (echo) body.campaign.review = echo = echo === true ? 'withheld '+req.headers.get('authorization') : echo
    return Response.json(body,{status:response.status})
  },undefined,true)
  const apply = args=>call('campaigns:write','campaign.apply',args)
  const {id,networkId} = (await apply(create('bad'))).campaign
  const read = ()=>call('campaigns:read','campaign.read',{id})
  const initial = (await read()).campaign.network_state
  const original = network.campaign(networkId)
  async function failed(response,reason,retained=initial) {
    reply = response
    const result = await read()
    assert.deepEqual([result.read,result.reasons,result.brokerConfiguration,result.campaign.headroomMicros],
      ['read_failed',[reason],null,null])
    assert.deepEqual(result.campaign.network_state,retained)
    assert.ok(!JSON.stringify(result).includes('withheld'))
  }
  for (const fields of [
    {creative:{...original.creative,body:{private:'withheld'}}},
    {creative:{...original.creative,body:'withheld'.repeat(100)}},
    {creative:{...original.creative,imageUrl:'https://example.invalid/?sig=withheld'}},
    {creative:{...original.creative,destination:'https://withheld@example.invalid/'}},
    {audience:{locations:['US'],route:'withheld'}},{audience:{locations:['US'],keywords:Array(201).fill('withheld')}},
    {startDate:42},{endDate:'2027-02-30'},{version:'9'.repeat(257)},{version:' '},
    {dailyBudgetMicros:0},{dailyBudgetMicros:original.capMicros+1},
  ]) await failed(Response.json({campaign:{...original,version:'9',...fields}}),'network_unavailable')
  await failed(Response.json({error:{message:'withheld'}},{status:403}),'network_refused')
  reply = Response.json({error:{message:'withheld'}},{status:403})
  const spend = await call('campaigns:read','campaign.read',{from:'2027-03-01',to:'2027-03-02'})
  assert.deepEqual([spend.status,spend.reasons,spend.detail],['read_failed',['network_refused'],'The broker refused the spend read.'])
  await failed(Response.json({},{status:503}),'network_unavailable')
  await failed(Response.json({campaign:{...original,version:'0'}}),'stale_version')
  await failed(Response.json({campaign:{...original,creative:{...original.creative,body:'withheld'}}}),'version_conflict')
  await failed(Response.json({campaign:original}),'version_conflict')
  reply = null
  network.revise(networkId,{})
  assert.equal((await read()).brokerConfiguration.version,'2')
  const stopped = await apply({op:'stop',id,idempotency_key:'final'})
  await failed(Response.json({campaign:{...original,version:'4'}}),'stop_conflict',stopped.campaign.network_state)
  reply = null
  assert.equal((await apply({op:'resume',id,idempotency_key:'resume'})).code,'campaign_stopped')
  // A purchase whose answer repeats the connection's own token stands. The token goes no further.
  echo = true
  const bought = await apply(create('echo'))
  const [,token] = /^withheld Bearer (\S+)$/.exec(echo)
  assert.equal(bought.state,'applied')
  assert.ok(!JSON.stringify(bought).includes(token))
  // Once the owner has replaced the token, the broker's old note is only text to Trivet. It stays withheld and blocks nothing.
  echo = 'withheld Bearer earlier-token'
  const later = await call('campaigns:read','campaign.read',{id:bought.campaign.id})
  assert.deepEqual([later.read,later.campaign.uncertainty],['complete',null])
  assert.equal(later.campaign.network_state.review,bought.campaign.network_state.review)
  assert.equal((await apply({op:'resume',id:bought.campaign.id,idempotency_key:'go'})).state,'applied')
  // A note longer than a read allows is not kept either, and the write still counts.
  echo = 'n'.repeat(4001)
  const long = await apply({op:'pause',id:bought.campaign.id,idempotency_key:'long'})
  assert.deepEqual([long.state,long.campaign.network_state.review],['applied','Withheld: the note was too long.'])
  echo = 'A shorter note.'
  assert.equal((await call('campaigns:read','campaign.read',{id:bought.campaign.id})).read,'complete')
  echo = undefined
  network.revise(networkId,{creative:{...original.creative,body:'withheld'}})
  revoke = true
  const denied = await read()
  assert.equal(denied.code,'unauthenticated')
  assert.ok(!JSON.stringify(denied).includes('withheld'))
})
