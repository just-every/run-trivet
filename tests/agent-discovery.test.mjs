import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import surface from '../agent-surface.json' with {type:'json'}
import { campaignWorker } from './campaign-worker.mjs'
import { month } from './month.mjs'
import { proposal } from './paired.mjs'

const all = [...new Set(surface.tools.map(tool=>tool.scope))].join(' ')
const names = scope => surface.tools.filter(tool=>scope.split(' ').includes(tool.scope)).map(tool=>tool.name).sort()
const plan = {job:'budget',input:JSON.stringify({op:'propose',proposal})}
const restore = surface.journey.find(step=>step.id==='handover').args
const sponsor = {sub:'buyer',email:'buyer@example.invalid'}

async function populated(t) {
  const worker = await campaignWorker(t)
  const {database,credential,call,rpc} = worker
  const db = await database()
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('buyer',?,'Buyer','admin','active',1)").bind(sponsor.email).run()
  await db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'buyer',0,'active',?,'admin')").bind(sponsor.email,sponsor.sub).run()
  const role = async value => (await database()).prepare("UPDATE oa_operators SET role=? WHERE id='buyer'").bind(value).run()
  const list = async client => (await rpc(client,'tools/list')).tools.map(tool=>tool.name)
  const issue = scope => credential(scope,sponsor,'buyer-agent')
  const buyer = await issue(all)
  const draft = await call(buyer,'budget.save',{proposal,idempotency_key:'draft'})
  const decision = await call(buyer,'decision.record',{...month,idempotency_key:'history'})
  assert.equal(draft.revision,1)
  assert.equal(decision.report.period.month,month.month)
  return {...worker,buyer,issue,role,list,draft,decision}
}

test('the same credential follows native authority while each grant keeps its own scope',async t=>{
  const {buyer,issue,role,list,draft,decision,call,rpc,policy,restart,database} = await populated(t)
  const planner = await issue('planning:read')
  const importer = await issue('transfer:import')
  const narrower = await issue('budgets:read decisions:read campaigns:read')
  // Base counts requests at admission. Listing must never invoke a tool or open work.
  const db = await database()
  const counts = () => db.prepare(`SELECT
    (SELECT count(*) FROM trivet_decisions) AS decisions,
    (SELECT count(*) FROM trivet_budget_drafts) AS drafts,
    (SELECT count(*) FROM agent_door_approvals) AS approvals,
    (SELECT count(*) FROM agent_door_reviews) AS reviews,
    (SELECT count(*) FROM agent_door_audit) AS audit,
    (SELECT count(*) FROM agent_door_events) AS events`).first()
  const before = await counts()
  assert.deepEqual(await list(all),names(all)) // installation owner
  assert.deepEqual(await list(buyer),names(all))
  assert.deepEqual(await list(planner),['trivet.operations.plan'])
  assert.deepEqual(await list(importer),['trivet.transfer.ingest'])
  assert.deepEqual(await list(narrower),names('budgets:read decisions:read campaigns:read'))
  assert.deepEqual(await counts(),before)
  assert.deepEqual((await call(planner,'operations.plan',plan)).output,{ok:true,proposal})
  assert.equal((await call(importer,'transfer.ingest',restore)).providerWrites,0)
  assert.equal((await call(planner,'operations.plan',{job:'transfer',input:restore.input})).code,'invalid_arguments')
  assert.deepEqual((await call(narrower,'budget.read',{id:draft.id})).proposal,proposal)
  assert.equal((await call(narrower,'workspace.snapshot',{})).comparisons,1)
  assert.deepEqual((await call(narrower,'campaign.read',{})).campaigns,[])
  const pause = {op:'pause',id:'0'.repeat(64),idempotency_key:'pause'}
  assert.equal((await call(buyer,'campaign.apply',pause)).code,'network_not_connected')
  for (const [client,name,args] of [
    [planner,'transfer.ingest',restore],[importer,'operations.plan',plan],
    [narrower,'budget.save',{proposal,idempotency_key:'denied'}],
    [narrower,'decision.record',{...month,idempotency_key:'denied'}],[narrower,'campaign.apply',pause],
  ]) assert.deepEqual(await call(client,name,args),{code:'insufficient_scope',status:403})

  const uri = 'trivet://decision/'+decision.id
  assert.ok((await call(buyer,'events.list',{})).events.some(event=>event.uri===uri))
  await role('member')
  for (const args of [{asOf:'2025-09-01'},{decisionId:decision.id}])
    assert.equal((await call(buyer,'decision.list',{cursor:'reviews',...args})).code,'forbidden')
  const attempts = {
    'operations.plan':plan,'transfer.ingest':restore,'workspace.snapshot':{},
    'budget.read':{id:draft.id},'budget.save':{proposal,idempotency_key:'member-draft'},
    'decision.compare':month,'decision.record':{...month,idempotency_key:'member-record'},'decision.list':{},
    'campaign.read':{},'campaign.apply':pause,
  }
  for (const [name,args] of Object.entries(attempts)) assert.equal((await call(buyer,name,args)).code,'forbidden',name)
  assert.equal((await rpc(buyer,'resources/read',{uri})).code,'resource_unavailable')
  assert.ok(!(await call(buyer,'events.list',{})).events.some(event=>event.uri===uri))
  assert.deepEqual(await list(buyer),['trivet.events.list'])
  assert.deepEqual(await list(planner),[])
  assert.deepEqual(await list(all),names(all))
  await restart()
  assert.deepEqual(await list(buyer),['trivet.events.list'])
  await role('admin')
  assert.deepEqual(await list(buyer),names(all))
  assert.deepEqual(await list(planner),['trivet.operations.plan'])
  assert.equal((await call(buyer,'workspace.snapshot',{})).comparisons,1)
  assert.deepEqual((await call(buyer,'budget.read',{id:draft.id})).proposal,proposal)

  await policy(true)
  assert.deepEqual(await list(buyer),[])
  assert.equal((await call(buyer,'operations.plan',plan)).code,'agents_paused')
  await policy()
  const unavailable = async () => {
    assert.deepEqual(await rpc(buyer,'tools/list'),{code:'unauthenticated',status:401})
    assert.deepEqual(await call(buyer,'operations.plan',plan),{code:'unauthenticated',status:401})
  }
  const resumed = await database()
  await resumed.prepare("UPDATE oa_operators SET status='inactive' WHERE id='buyer'").run()
  await unavailable()
  await resumed.prepare("UPDATE oa_operators SET status='active' WHERE id='buyer'").run()
  assert.deepEqual(await list(buyer),names(all))
  await policy(false,undefined,{agents:['buyer-agent'],consents:[]})
  await restart()
  await unavailable()
  assert.deepEqual(await list(all),names(all))
})

test('a held monthly decision rechecks the sponsor on approval after restart',async t=>{
  const {buyer,role,list,policy,call,owner,restart,database} = await populated(t)
  const document = heldPolicy()
  document.rules[0].approver = ['role:owner']
  await policy(false,document)
  assert.deepEqual(await list(buyer),names(all))
  const hold = async key => {
    const review = {calls:[{campaign:'321',choice:'Pause'},{campaign:'455',choice:'Retain'}],reasons:'Leads were\nnot qualified',revisit:'2025-09-01'}
    const held = await call(buyer,'decision.record',{...month,review,idempotency_key:key})
    assert.equal(held.code,'approval_required')
    const path = '/agents/api/approvals/'+held.approval.id
    const {approval:{revision,summary_sha256,summary}} = await (await owner(path)).json()
    // The person approves what is saved, so the page names every call and the figures of both files.
    for (const line of ['Spend in the campaign rows: USD 725.00 (725000000 micros)','Sales rows read: 7. Counted: 6 qualified and 3 won',
      'Received less refunds: USD 980.00 (980000000 micros)','Pause: "Payroll integrations" (campaign "321")','Retain: "Free templates" (campaign "455")',
      String.raw`Reasons: "Leads were\nnot qualified"`,'Revisit: 2025-09-01']) assert.ok(summary.items.includes(line),line)
    return async () => {
      const response = await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})
      return (await response.json()).approval
    }
  }
  const first = await hold('held')
  const second = await hold('still-pending')
  await role('member')
  await restart()
  assert.deepEqual(await list(buyer),['trivet.events.list'])
  const refused = await first()
  assert.equal(refused.state,'refused')
  assert.equal(refused.code,'execution_failed')
  const db = await database()
  const count = () => db.prepare('SELECT count(*) AS total FROM trivet_decisions').first('total')
  assert.equal(await count(),1)
  await role('admin')
  assert.equal((await first()).state,'refused')
  assert.equal((await second()).state,'executed')
  assert.equal(await count(),2)
})

// Read complete SSE frames even when a fetch chunk splits or combines them.
async function listen(client) {
  const response = await client('subscriptions/listen',{notifications:{toolsListChanged:true}})
  assert.match(response.headers.get('content-type'),/^text\/event-stream/)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  async function frame() {
    while (!buffer.includes('\n\n')) {
      const {done,value} = await reader.read()
      assert.equal(done,false)
      buffer += value
    }
    const end = buffer.indexOf('\n\n')
    const event = JSON.parse(buffer.slice(0,end).replace(/^data: /,''))
    buffer = buffer.slice(end+2)
    return event
  }
  async function next() {
    let timeout
    try {
      return await Promise.race([frame(),new Promise((_,reject)=>{
        timeout = setTimeout(()=>reject(Error('No subscription frame within 6 seconds')),6000)
      })])
    } finally { clearTimeout(timeout) }
  }
  return {next,close:()=>reader.cancel()}
}

test('only changes to the subscribed list notify, and Business Stop ends both streams',async t=>{
  const {issue,list,rpc,role,policy,database,restart,call} = await populated(t)
  const planner = await issue('planning:read')
  const events = await issue('events:read')
  assert.equal((await rpc(planner,'initialize')).capabilities.tools.listChanged,true)
  const planningStream = await listen(planner)
  const eventStream = await listen(events)
  try {
    for (const stream of [planningStream,eventStream]) {
      const ack = await stream.next()
      assert.equal(ack.method,'notifications/subscriptions/acknowledged')
      assert.equal(ack.params.notifications.toolsListChanged,true)
    }
    const changed = async expected => {
      const notice = await planningStream.next()
      assert.equal(notice.method,'notifications/tools/list_changed')
      assert.deepEqual(notice.params,{_meta:{'io.modelcontextprotocol/subscriptionId':1}})
      assert.deepEqual(await list(planner),expected)
      assert.deepEqual(await list(events),['trivet.events.list'])
    }
    const standard = autonomousPolicy()
    standard.rules[0].class = 'standard'
    await policy(false,standard)
    await changed([])
    await policy()
    await changed(['trivet.operations.plan'])
    await role('member')
    await changed([])
    await role('admin')
    await changed(['trivet.operations.plan'])
    await (await database()).prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
    // An events-only subscriber must have received no intervening changes.
    for (const stream of [planningStream,eventStream]) assert.equal((await stream.next()).result.resultType,'complete')
  } finally {
    await Promise.all([planningStream.close(),eventStream.close()])
  }
  await restart()
  assert.equal((await rpc(planner,'tools/list')).status,401)
  assert.equal((await call(planner,'operations.plan',plan)).status,401)
})
