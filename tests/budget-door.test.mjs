import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { runnerImport } from 'vite'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import surface from '../agent-surface.json' with {type:'json'}
import seed from '../seed.json' with {type:'json'}
import setup from '../rer-setup.json' with {type:'json'}
import { month } from './month.mjs'
import { paired, person, proposal } from './paired.mjs'

test('paired planning, private revisions and history keep distinct authority across restart',async t=>{
  const path = await mkdtemp(join(tmpdir(),'trivet-budget-'))
  const keys = await ownerKeys(process.cwd(),{},person)
  const claim = setup.steps.find(s=>s.type==='owner-claim')
  const bindings = ownerBindings(keys,{claim,native:{},email:person.email})
  const {module:{agentDoor}} = await runnerImport('./src/trivet/agent.ts',{configFile:false})
  const {module:{authResponse,business}} = await runnerImport('./src/auth.server.ts',{configFile:false})
  const origin = bindings.RER_OWNER_CLAIM_APP_ORIGIN
  const open = () => getPlatformProxy({persist:{path},remoteBindings:false})
  let proxy = await open()
  t.after(async()=>{ await proxy.dispose(); await rm(path,{recursive:true,force:true}) })
  const db = proxy.env.DB
  for (const {sql} of spec.migrations) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
  const session = crypto.randomUUID()
  const installation = randomBytes(32).toString('hex')
  const env = () => ({...bindings,AUTH_ORIGIN:origin,SESSION_SECRET:session,INSTALLATION_KEY:installation,DB:proxy.env.DB})
  const {claimToken} = await ownerClaim({claim,hosted:{origin},keys,email:person.email})
  const response = await authResponse(new Request(origin+claim.path,{method:'POST',
    headers:{origin,'cf-connecting-ip':'192.0.2.4',host:new URL(origin).host,'content-type':'application/json'},
    body:JSON.stringify({token:claimToken,displayName:'Lee',returnTo:'/app'})}),env())
  assert.equal(response.status,303,response.status===303 ? undefined : (await response.json()).error)
  const cookie = response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ')
  const page = (url,headers={cookie}) => authResponse(new Request(url,{headers}),env())
  const {call,policy,rpc,bind} = paired(req=>new URL(req.url).pathname==='/api/rer/business-settings'
    ? business(env()).handle(req) : agentDoor(env()).handle(req),origin,keys)
  await bind()
  await policy()
  const scopes = [...new Set(surface.tools.map(t=>t.scope))]
  for (const scope of scopes) {
    const {tools} = await rpc(scope,'tools/list')
    assert.deepEqual(tools.map(t=>t.name).sort(),surface.tools.filter(t=>t.scope===scope).map(t=>t.name).sort())
  }
  const {tools} = await rpc(scopes.join(' '),'tools/list')
  const declared = surface.tools.map(t=>[t.name,t.scope,t.readOnly,t.classes,t.clauses])
  assert.deepEqual(tools.map(t=>[t.name,t._meta['com.runeditrun/scope'],t.annotations.readOnlyHint,
    t._meta['com.runeditrun/classes'],t._meta['com.runeditrun/clauses']]).sort(),declared.sort())
  const plan = document => call('planning:read','operations.plan',{job:'budget',input:JSON.stringify(document)})
  const preview = await plan({op:'propose',proposal})
  assert.deepEqual(preview.output,{ok:true,proposal})
  assert.equal(preview.providerWrites,0)
  const empty = await plan(JSON.parse(surface.journey.find(j=>j.id==='planning').args.input))
  assert.equal(empty.output.envelopes[0].projectedMicros,null)
  assert.equal(empty.output.envelopes[0].knownProjectedMicros,null)
  assert.equal(empty.output.envelopes[0].spendToDateMicros,null)
  const write = args => call('budgets:write','budget.save',args)
  const read = id => call('budgets:read','budget.read',{id})
  const args = {proposal,idempotency_key:crypto.randomUUID()}
  assert.equal((await call('planning:read','budget.save',args)).code,'insufficient_scope')
  assert.equal((await write({proposal})).code,'idempotency_key_required')
  assert.equal((await write({...args,proposal:{...proposal,newSpendMicros:1}})).code,'invalid_arguments')
  const saved = await write(args)
  assert.equal(saved.revision,1)
  assert.deepEqual(await write(args),saved)
  assert.equal((await write({...args,proposal:{...proposal,rationale:'Changed'}})).code,'idempotency_conflict')
  assert.equal((await call('decisions:read budgets:write','budget.read',{id:saved.id})).code,'insufficient_scope')
  const uri = 'trivet://budget/'+saved.id
  assert.equal((await rpc('events:read','resources/read',{uri})).code,'insufficient_scope')
  const events = async scopes => (await call(scopes,'events.list',{})).events.filter(e=>e.uri===uri)
  assert.equal((await events('events:read')).length,0)
  assert.equal((await events('events:read budgets:read')).length,1)
  assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,0)
  const audit = await db.prepare(`SELECT row FROM agent_door_audit WHERE json_extract(row,'$.tool')='trivet.budget.save'
    AND json_extract(row,'$.outcome')='done'`).all()
  assert.equal(audit.results.length,1)
  assert.ok(JSON.parse(audit.results[0].row).resources.includes(uri))
  assert.ok(!audit.results[0].row.includes(proposal.rationale))
  await proxy.dispose()
  proxy = await open()
  assert.deepEqual((await read(saved.id)).proposal,proposal)
  assert.equal((await page(saved.url,{})).status,303)
  assert.ok((await (await page(origin+'/app')).text()).includes('/app?budgets'))
  assert.ok((await (await page(origin+'/app?budgets')).text()).includes(new URL(saved.url).search))
  const detail = await page(saved.url)
  assert.match(detail.headers.get('cache-control'),/no-store/)
  assert.ok((await detail.text()).includes(proposal.rationale.replace('&','&amp;')))
  assert.equal((await call('budgets:read','budget.read',{saveKey:args.idempotency_key})).id,saved.id)
  const revised = {previousId:saved.id,proposal:{...proposal,currency:'EUR',newSpendMicros:50000000}}
  const revision = await write({...revised,idempotency_key:crypto.randomUUID()})
  assert.equal(revision.revision,2)
  assert.deepEqual((await read(revision.id)).proposal,revised.proposal)
  // Another session has no IDs. It finds the current version of the budget, with the one before named.
  const {drafts:latest,complete} = await call('budgets:read','budget.read',{})
  assert.deepEqual([complete,latest.map(row => [row.id,row.previousId,row.proposal])],[true,[[revision.id,saved.id,revised.proposal]]])
  assert.equal((await write({...revised,idempotency_key:crypto.randomUUID()})).code,'revision_conflict')
  assert.deepEqual(JSON.parse((await rpc('budgets:read','resources/read',{uri})).contents[0].text).proposal,proposal)
  await policy(true)
  assert.equal((await write(args)).code,'agents_paused')
  assert.equal((await write({...args,idempotency_key:crypto.randomUUID()})).code,'agents_paused')
  await policy()
  await transfers(call)
  const importTools = tools.filter(t=>['trivet.decision.record','trivet.transfer.ingest'].includes(t.name))
  assert.deepEqual(seed.importScopes,[...new Set(importTools.map(t=>t._meta['com.runeditrun/scope']))].sort())
  const history = {...month,idempotency_key:crypto.randomUUID()}
  assert.equal((await call('budgets:write','decision.record',history)).code,'insufficient_scope')
  const decision = await call('decisions:write','decision.record',history)
  assert.equal(decision.report.period.month,month.month)
  assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,1)
  const review = {calls:[{campaign:'321',choice:'Pause'},{campaign:'455',choice:'Pause'}],
    reasons:'Keep both paused until the sales window closes.',revisit:'2025-09-01'}
  const decided = {...month,review,idempotency_key:crypto.randomUUID()}
  const call321 = (await call('decisions:write','decision.record',decided)).report
  assert.deepEqual([call321.recommendation,call321.revisit,call321.review.reasons],
    ['Pause "Payroll integrations". Pause "Free templates".',review.revisit,review.reasons])
  const reread = (await call('decisions:read','decision.list',{recordKey:decided.idempotency_key})).id
  assert.deepEqual(JSON.parse((await rpc('decisions:read','resources/read',{uri:'trivet://decision/'+reread})).contents[0].text).report.review,call321.review)
  const changed = {...decided,review:{...review,calls:[{campaign:'321',choice:'Retain'},{campaign:'455',choice:'Pause'}]}}
  assert.equal((await call('decisions:write','decision.record',changed)).code,'idempotency_conflict')
  // The door has forgotten the call and an earlier version worded the report otherwise. The same request still finds its record.
  await proxy.env.DB.prepare('DELETE FROM agent_door_calls').run()
  await proxy.env.DB.prepare("UPDATE trivet_decisions SET snapshot=json_set(snapshot,'$.reasons[0]','Earlier words.') WHERE id=?").bind(reread).run()
  assert.equal((await call('decisions:write','decision.record',changed)).code,'idempotency_conflict')
  const again = await call('decisions:write','decision.record',decided)
  assert.deepEqual([again.id,again.report?.reasons[0]],[reread,'Earlier words.'])
  const partial = JSON.parse((await rpc('decisions:write','tools/call',{name:'trivet.decision.record',
    arguments:{...decided,review:{...review,calls:review.calls.slice(1)},idempotency_key:crypto.randomUUID()}})).content[0].text)
  assert.equal(partial.code,'invalid_arguments')
  assert.equal(typeof partial.message,'string')
  assert.match(partial.next,/\breview\b/)
  // A customer named in typed reasons lies in the stored answer of that call too. Deleting them reaches both.
  const customer = {person:['Ann Leeward']}
  await call('decisions:write','decision.record',{...decided,review:{...review,reasons:'Ann Leeward was refunded.'},idempotency_key:crypto.randomUUID()})
  const gone = await call('decisions:write','person.delete',{...customer,idempotency_key:crypto.randomUUID()})
  assert.deepEqual([gone.left?.none,gone.deleted?.storedAnswers],[true,1],JSON.stringify(gone))
  assert.equal((await call('decisions:read','person.find',customer)).found,false)
  await proxy.env.DB.prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
  assert.equal((await read(saved.id)).status,401)
  assert.equal((await write({...args,idempotency_key:crypto.randomUUID()})).status,401)
})

async function transfers(call) {
  const restore = JSON.parse(surface.journey.find(j=>j.id==='handover').args.input)
  const state = structuredClone(restore.state)
  state.accounts.push({id:'retail',nativeId:'123456789',provider:'google',holder:'Retail',
    billingOwner:'Finance',managerIds:[],conversionActionIds:[]})
  const file = {id:'review',accountId:'retail',source:'agency',filename:'Review.pdf',dated:'2025-03-21',
    kind:'document',reference:'https://example.invalid/review.pdf',sha256:'a'.repeat(64)}
  const restricted = 'operations:read planning:read budgets:read budgets:write decisions:read events:read'
  state.campaigns.push({id:'321',accountId:'retail',nativeId:'321',name:'Payroll integrations',assets:[]})
  const report = {id:'agency-csv',accountId:'retail',source:'agency',filename:'April.csv',dated:'2025-05-06',kind:'csv',
    csv:'campaignId,month,currency,spendMicros\n321,2025-04,USD,400000000'}
  const csv = await call('transfer:import','transfer.ingest',{input:JSON.stringify({op:'import',state,file:report})})
  assert.deepEqual(csv.output.state.evidence[0].rows,[{campaignId:'321',month:'2025-04',currency:'USD',spendMicros:400000000}])
  for (const document of [{op:'import',state,file},restore]) {
    const input = JSON.stringify(document)
    assert.equal((await call(restricted,'operations.plan',{job:'transfer',input})).code,'invalid_arguments')
    assert.equal((await call(restricted,'transfer.ingest',{input})).code,'insufficient_scope')
    const accepted = await call('transfer:import','transfer.ingest',{input})
    assert.equal(accepted.providerWrites,0)
    assert.deepEqual(accepted.output.state.evidence,[file])
    restore.package.state = accepted.output.state
  }
  const inventory = {job:'transfer',input:JSON.stringify({op:'inventory',state})}
  assert.equal((await call('operations:read','operations.plan',inventory)).code,'insufficient_scope')
  assert.deepEqual((await call('planning:read','operations.plan',inventory)).output.state,state)
}
