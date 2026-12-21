import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { create, desk, held, hold } from './campaign-review.mjs'

const start = {cursor:'pending'}
const name = 'trivet.campaign.read'
const parent = process.env.TRIVET_PARENT_20

test('recover one lost purchase by local ID across restart, reversal and return',async t=>{
  const {apply,read,call,credential,restart,database,reads,writes,policy} = await desk(t)
  if (parent) await restart(parent)
  network.failNext('create')
  const buy = create('lost-purchase')
  const receipt = await apply(buy)
  assert.equal(receipt.state,'unknown')
  const reader = await credential('campaigns:read',undefined,'returning-manager')
  const scan = args=>call(reader,'campaign.read',args)
  const retained = async ()=>{
    const db = await database()
    return Promise.all([
      db.prepare('SELECT * FROM trivet_campaigns').first(),
      db.prepare('SELECT * FROM agent_door_calls WHERE key=?').bind(buy.idempotency_key).first(),
      db.prepare("SELECT * FROM agent_door_usage WHERE json_extract(classes,'$[0].class')='money'").first(),
    ])
  }
  const before = await retained()
  assert.ok(before.every(Boolean))
  await restart()
  assert.deepEqual(await scan({createKey:buy.idempotency_key}),{found:false})
  const page = await scan(start)
  assert.equal(page.selection,'pending',page.code)
  const {id,updated} = receipt.campaign
  assert.deepEqual(page,{selection:'pending',evidence:'retained',nextCursor:null,campaigns:[
    {id,revision:1,intentStatus:'paused',pending:'create',hasPendingChange:false,uncertainty:null,updated},
  ]})
  if (parent) {
    await policy(true)
    await restart(parent)
    assert.equal((await read({})).code,'agents_paused')
    await policy()
    for (const cursor of ['pending','pending:'+id]) assert.equal((await scan({cursor})).code,'invalid_arguments')
    assert.equal((await read({createKey:buy.idempotency_key})).campaign.id,id)
    await policy(true)
    await restart()
    assert.equal((await scan(start)).code,'agents_paused')
    await policy()
    assert.deepEqual(await scan(start),page)
  }
  assert.deepEqual(await retained(),before)
  assert.deepEqual(reads,[])
  const first = await scan({id:page.campaigns[0].id})
  assert.deepEqual([first.read,first.resolved,first.campaign.pending],['complete','create',null])
  const again = await scan({id})
  assert.deepEqual([again.read,again.resolved,again.campaign.revision,again.brokerConfiguration.differences],['complete',null,1,[]])
  assert.deepEqual((await scan(start)).campaigns,[])
  assert.deepEqual((await retained()).slice(1),before.slice(1))
  assert.deepEqual(reads,['/campaigns?requestId='+id,'/campaigns/'+first.campaign.networkId])
  assert.deepEqual(writes.map(w=>w.method),['POST'])
})

test('filter before the limit, page tied campaigns and revisit live changes',async t=>{
  const {apply,read,database,reads,writes,restart} = await desk(t)
  if (parent) await restart(parent)
  async function lose(key) {
    network.failNext('create')
    const reply = await apply(create(key))
    assert.equal(reply.state,'unknown')
    return reply.campaign.id
  }
  const ids = []
  for (let i=0;i<5;i++) ids.unshift(await lose('older-'+i))
  const settled = (await apply(create('settled'))).campaign
  // Bulk fixture only. Tie every creation time and place 501 settled rows first.
  const db = await database()
  await db.prepare('UPDATE trivet_campaigns SET created=?').bind(settled.created).run()
  await db.prepare(`WITH RECURSIVE copies(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM copies WHERE n<500)
    INSERT INTO trivet_campaigns(id,network,network_id,source,utm,spec,status,revision,observed,observed_at,created,updated,actor,actor_id)
    SELECT printf('%064x',n),network,'copy-'||n,source,utm,spec,status,revision,
      json_set(observed,'$.id','copy-'||n),observed_at,created,updated,actor,actor_id
    FROM trivet_campaigns,copies WHERE id=?`).bind(settled.id).run()
  const first = await read({})
  assert.equal(first.campaigns.length,500)
  assert.ok(first.campaigns.every(c=>!c.pending))
  assert.deepEqual((await read({cursor:first.nextCursor})).campaigns.map(c=>c.id),[settled.id,...ids])
  if (parent) {
    assert.equal((await read(start)).code,'invalid_arguments')
    await restart()
  }
  const pages = []
  let cursor = start.cursor
  do {
    const page = await read({cursor,pageSize:2})
    pages.push(page.campaigns.map(c=>c.id))
    cursor = page.nextCursor
    assert.equal(cursor,pages.length<3 ? 'pending:'+pages.at(-1).at(-1) : null)
  } while (cursor)
  assert.deepEqual(pages,[ids.slice(0,2),ids.slice(2,4),ids.slice(4)])
  assert.deepEqual([reads.length,writes.length],[0,6])

  const next = (await read({...start,pageSize:1})).nextCursor
  assert.equal((await read({id:ids[0]})).resolved,'create')
  assert.equal((await read({id:ids[2]})).resolved,'create')
  const newest = await lose('arrival')
  assert.deepEqual((await read({cursor:next})).campaigns.map(c=>c.id),[ids[1],ids[3],ids[4]])
  assert.deepEqual((await read(start)).campaigns.map(c=>c.id),[newest,ids[1],ids[3],ids[4]])
})

test('lost statuses and a PATCH behind Stop remain visible until separately confirmed',async t=>{
  let stale = false
  const {apply,read,reads,writes} = await desk(t,async req=>{
    const response = await network.fetch(req)
    if (!stale || req.method !== 'GET') return response
    return Response.json({campaign:{...(await response.json()).campaign,version:'0'}})
  })
  const {id} = (await apply(create('controls'))).campaign
  async function lost(op,extra={}) {
    network.failNext(op==='change' ? op : 'status')
    const reply = await apply({op,id,idempotency_key:'lost-'+op,...extra})
    assert.equal(reply.state,'unknown')
  }
  async function check(pending,hasPendingChange,revision,intentStatus,uncertainty=null) {
    const calls = [reads.length,writes.length]
    const page = await read(start)
    assert.deepEqual([reads.length,writes.length],calls)
    assert.deepEqual(page.campaigns,[{id,revision,intentStatus,pending,hasPendingChange,uncertainty,updated:page.campaigns[0].updated}])
    assert.doesNotMatch(JSON.stringify(page),/creative|audience|withheld|spring|lost-|patchId|headroom|Micros/)
  }
  await lost('resume')
  await check('resume',false,1,'paused')
  assert.equal((await read({id})).resolved,'resume')
  await lost('pause')
  await check('pause',false,2,'active')
  assert.equal((await read({id})).resolved,'pause')
  await lost('change',{revision:3,set:{audience:{locations:['US'],keywords:['withheld']}}})
  await check('change',true,3,'paused')
  await lost('stop')
  await check('stop',true,3,'paused')
  assert.equal((await apply({op:'resume',id,idempotency_key:'blocked'})).code,'campaign_unconfirmed')
  stale = true
  assert.deepEqual((await read({id})).reasons,['stale_version'])
  await check('stop',true,3,'paused','stale_version')
  stale = false
  const stopped = await read({id})
  assert.deepEqual([stopped.read,stopped.resolved],['partial','stop'])
  await check('change',true,4,'stopped')
  assert.equal((await apply({op:'resume',id,idempotency_key:'final'})).code,'campaign_stopped')
  const confirmed = await read({id})
  assert.deepEqual([confirmed.resolved,confirmed.campaign.status,confirmed.campaign.revision],['change','stopped',5])
  assert.deepEqual((await read(start)).campaigns,[])
  assert.deepEqual(writes.map(w=>w.method),['POST','POST','POST','PATCH','POST'])
})

test('discovery takes only its cursor and page size, and returns no rows on refusal or hold',async t=>{
  const {credential,apply,read,policy,rpc,database,reads,writes,get,restart} = await desk(t)
  const reader = await credential('campaigns:read')
  const tool = (await rpc(reader,'tools/list')).tools.find(tool=>tool.name===name)
  assert.match(tool.description,/cursor "pending"/)
  assert.deepEqual(tool._meta['com.runeditrun/classes'],['sensitive'])
  const ids = []
  for (const key of ['first','second']) {
    network.failNext('create')
    ids.push((await apply(create(key))).campaign.id)
  }
  const {nextCursor} = await read({...start,pageSize:1})
  assert.equal(nextCursor,'pending:'+ids[1])
  const next = {cursor:nextCursor}
  async function refused(args,code,client=reader) {
    const reply = await (await client('tools/call',{name,arguments:args})).json()
    assert.equal(reply.error?.data.code ?? reply.result._meta['com.runeditrun/error']?.code,code)
    assert.equal(reply.result?.structuredContent,undefined)
    const wire = JSON.stringify(reply)
    assert.doesNotMatch(wire,/hasPendingChange|intentStatus|nextCursor|"campaigns"|creative|audience|spring/)
    for (const id of ids) assert.ok(!wire.includes(id))
    return reply.result?._meta['com.runeditrun/error']
  }
  for (const args of [
    {...start,id:ids[0]},{...next,createKey:'first'},{...start,from:'2027-03-01',to:'2027-03-02'},
    {...next,account:'1234567890',month:'2027-03'},{...start,account:'1234567890',currentMonth:true},
    {...start,daily:false},{...start,pageSize:0},{...start,pageSize:501},{...next,pageSize:1.5},
    {cursor:'pending:'},{cursor:'pending:'+ids[0]+':more'},{cursor:'pending:'+'0'.repeat(64)},
  ]) await refused(args,'invalid_arguments')
  await refused(next,'insufficient_scope',await credential('campaigns:write'))
  await policy(false,{...held,rules:[{id:'deny',class:'*',do:'blocked'}]})
  await refused(next,'policy_blocked')
  await policy(false,{...held,rules:[...held.rules,hold('sensitive')]})
  const waiting = await refused(next,'approval_required')
  const approval = await get(waiting.approval.id)
  assert.equal(approval.state,'pending')
  assert.deepEqual(approval.classes.map(c=>[c.class,c.facts]),[['sensitive',{kind:'advertising',measure:1}]])
  await policy(true)
  await refused(next,'agents_paused')
  const closed = {...approval,state:'refused',code:'approval_authority_lost'}
  assert.deepEqual(await get(approval.id),closed)
  if (parent) for (const server of [parent,undefined]) {
    await restart(server)
    await refused(next,'agents_paused')
    assert.deepEqual(await get(approval.id),closed)
  }
  await policy()
  const db = await database()
  const admin = {sub:'buyer',email:'buyer@example.invalid'}
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('buyer',?,'Buyer','admin','active',1)").bind(admin.email).run()
  await db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'buyer',0,'active',?,'admin')").bind(admin.email,admin.sub).run()
  const manager = await credential('campaigns:read',admin,'buyer-agent')
  assert.equal((await rpc(manager,'tools/call',{name,arguments:{...start,pageSize:1}})).structuredContent.nextCursor,nextCursor)
  await db.prepare("UPDATE oa_operators SET role='member' WHERE id='buyer'").run()
  await refused(next,'forbidden',manager)
  assert.deepEqual((await read(next)).campaigns.map(c=>c.id),[ids[0]])
  await policy(false,undefined,{agents:['planner'],consents:[]})
  await refused(next,'unauthenticated')
  assert.deepEqual(await get(approval.id),closed)
  const other = await credential('campaigns:read',undefined,'other-manager')
  assert.equal((await rpc(other,'tools/call',{name,arguments:next})).structuredContent.campaigns[0].id,ids[0])
  await db.prepare("UPDATE bs_settings SET stopped=1 WHERE singleton=1").run()
  await refused(start,'unauthenticated',other)
  if (parent) for (const server of [parent,undefined]) {
    await restart(server)
    await refused(start,'unauthenticated',other)
    assert.deepEqual(await get(approval.id),closed)
  }
  assert.deepEqual([reads.length,writes.length],[0,2])
})
