// The owner decides whether agents bring records in, and shows who they are before a key for an agent is made.
// Everything runs on the built Worker. Only the mail service is simulated.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { agentGrantCommand } from '../node_modules/@runeditrun/rer/cli/agent-grant.mjs'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { movedClock } from './campaign-review.mjs'
import { campaignWorker, Request, Response } from './campaign-worker.mjs'
import { month } from './month.mjs'
import { proposal } from './paired.mjs'

const {controlMicros,month:_,...rest} = month
const past = {...rest,source:'Old tool',accountCsv:'Month,Cost\n2025-04-01,725\n',
  historyCsv:month.historyCsv.replace('Conversions','Conversions,Month').replace(/,(7|23)$/gm,',$1,2025-04-01')}
const march = JSON.parse(JSON.stringify(past).replaceAll('2025-04-01','2025-03-01').replaceAll('2025-04','2025-03'))
const count = async worker => (await (await worker.database()).prepare('SELECT count(*) AS n FROM trivet_decisions').first()).n
const press = (worker,choice,client = worker.owner) => client('/agents/api/imports/'+choice,{method:'POST',body:'{}'})
const shown = async worker => /data-imports="(\w+)"/.exec(await (await worker.owner('/agents')).text())?.[1]

test('the owner of a linked Trivet turns records coming in off and on, and an import can still be taken back',async t => {
  const settings = {}
  const worker = await campaignWorker(t,undefined,undefined,false,{settings})
  const {call} = worker
  const bring = (key,args = past) => call('decisions:write','history.import',{...args,idempotency_key:key})
  const record = key => call('decisions:write','decision.record',{...month,account:'7123456780',
    historyCsv:month.historyCsv,evidenceCsv:month.evidenceCsv.replaceAll('7123456789','7123456780'),idempotency_key:key})
  const refused = (answer,message) => {
    assert.equal(answer.code,'imports_closed',JSON.stringify(answer))
    assert.match(answer.message,message)
  }
  // The link opens it.
  assert.equal(await shown(worker),'open')
  const first = await bring('first')
  assert.match(first.importId ?? '',/^[a-f0-9]{64}$/,JSON.stringify(first))
  assert.ok((await record('recorded')).id)
  assert.equal(await count(worker),2)

  // One import waits for a yes when the owner turns it off.
  await worker.policy(false,heldPolicy())
  const waiting = await bring('waiting',march)
  assert.equal(waiting.code,'approval_required',JSON.stringify(waiting))
  assert.equal((await press(worker,'off',worker.unsigned)).status,401)
  assert.equal(await shown(worker),'open')
  assert.deepEqual(await (await press(worker,'off')).json(),{imports:'off'})
  assert.equal(await shown(worker),'off')
  const approvalPath = '/agents/api/approvals/'+waiting.approval.id
  const {approval} = await (await worker.owner(approvalPath)).json()
  const decided = await (await worker.owner(approvalPath+'/approve',{method:'POST',
    body:JSON.stringify({revision:approval.revision,summary_sha256:approval.summary_sha256})})).json()
  assert.equal(decided.approval.code,'imports_closed',JSON.stringify(decided))
  assert.equal(await count(worker),2)

  await worker.policy()
  const off = /The owner turned imports off/
  refused(await bring('second',march),off)
  refused(await bring('newer',{...past,update:true}),off)
  refused(await record('second-record'),off)
  assert.equal(await count(worker),2)
  // A finished call still answers its retry. Reading, budgets and taking an import back go on.
  assert.equal((await bring('first')).importId,first.importId)
  assert.ok((await call('decisions:read','history.preview',march)).months)
  assert.ok((await call('decisions:read','decision.compare',month)).report)
  assert.ok((await call('decisions:read','decision.list',{})).decisions)
  assert.ok((await call('budgets:write','budget.save',{proposal,idempotency_key:'draft'})).id)
  const undone = await call('decisions:write','history.import',{undo:first.importId,idempotency_key:'undo'})
  assert.equal(undone.code,undefined,JSON.stringify(undone))
  assert.equal(await count(worker),1)

  // The owner's own files are not an agent's import.
  const form = new FormData()
  for (const [name,value] of Object.entries({account:'7123456781',month:month.month,control:'725',currency:month.currency,timeZone:month.timeZone,
    windowDays:'90',asOf:month.asOf,extracted:month.extracted,qualification:month.qualification,historyCsvText:month.historyCsv,
    evidenceCsvText:month.evidenceCsv.replaceAll('7123456789','7123456781')})) form.set(name,value)
  const sent = new globalThis.Response(form)
  const saved = await worker.owner('/app',{method:'POST',type:sent.headers.get('content-type'),body:await sent.text()})
  assert.equal(saved.status,303,(await saved.text()).match(/role="alert"[^]{0,300}/)?.[0])
  assert.equal(await count(worker),2)

  // Only a session that shows the owner lets records in again.
  assert.equal((await press(worker,'on',worker.claimed)).status,403)
  assert.deepEqual(await (await press(worker,'on')).json(),{imports:'open'})
  assert.ok((await bring('second-again',march)).importId)
  assert.equal(await count(worker),3)

  // Whoever deploys Trivet can close it above the owner's choice.
  settings.RER_IMPORT_DOOR = 'off'
  await worker.restart()
  assert.equal(await shown(worker),'deployment')
  refused(await bring('deployed'),/RER_IMPORT_DOOR=off/)
  assert.equal(await count(worker),3)
})

// The agent of whoever installed Trivet, with a grant of its own instead of one from a Business.
async function installer(t) {
  const folder = await mkdtemp(join(tmpdir(),'trivet-installer-')), key = join(folder,'key.json'), out = join(folder,'grant.json')
  t.after(() => rm(folder,{recursive:true,force:true}))
  let ring
  await agentGrantCommand(['key','--out',key],{log:text => { ring = text }})
  return {ring,async agent({send,origin}) {
    assert.equal(await agentGrantCommand(['issue','--origin',origin,'--key',key,'--job','reconciliation',
      '--scope','decisions:read decisions:write','--agent-id','mover','--agent-name','Mover','--out',out],
    {log() {},fetch:(url,init) => send(new Request(url,init))}),0)
    const {token} = JSON.parse(await readFile(out,'utf8'))
    return async (name,args) => {
      const {result} = await (await send(new Request(origin+'/mcp',{method:'POST',
        headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'trivet.'+name,arguments:args}})}))).json()
      return result.structuredContent ?? result._meta['com.runeditrun/error']
    }
  }}
}

test('a Trivet without a Business takes imports as before, whatever the setting says',async t => {
  const {ring,agent} = await installer(t)
  const worker = await campaignWorker(t,undefined,undefined,false,{settings:{RER_AGENT_INSTALLER_KEYS:ring,RER_IMPORT_DOOR:'off'}},{local:true})
  const page = await (await worker.owner('/agents')).text()
  assert.doesNotMatch(page,/data-imports|Records coming in/)
  assert.equal((await press(worker,'off')).status,404)
  const call = await agent(worker)
  const brought = await call('history.import',{...past,idempotency_key:'move'})
  assert.match(brought.importId ?? '',/^[a-f0-9]{64}$/,JSON.stringify(brought))
  const recorded = await call('decision.record',{...month,account:'7123456780',evidenceCsv:month.evidenceCsv.replaceAll('7123456789','7123456780'),idempotency_key:'month'})
  assert.ok(recorded.id,JSON.stringify(recorded))
  assert.equal(await count(worker),2)
})

test('after the link to the Business ends, records come in again only when the owner says so',async t => {
  const {ring,agent} = await installer(t)
  const worker = await campaignWorker(t,undefined,undefined,false,{settings:{RER_AGENT_INSTALLER_KEYS:ring}})
  const call = await agent(worker)
  const {importId} = await call('history.import',{...past,idempotency_key:'linked'})
  assert.ok(importId)
  await worker.stop()
  assert.equal(await shown(worker),'ended')
  const refused = await call('history.import',{...march,idempotency_key:'ended'})
  assert.equal(refused.code,'imports_closed',JSON.stringify(refused))
  const undone = await call('history.import',{undo:importId,idempotency_key:'undo'})
  assert.equal(undone.code,undefined,JSON.stringify(undone))
  assert.equal(await count(worker),0)
  assert.deepEqual(await (await press(worker,'on')).json(),{imports:'open'})
  assert.ok((await call('history.import',{...march,idempotency_key:'own'})).importId)
  assert.equal(await count(worker),1)
})

test('a key for an agent asks who makes it where mail reaches the owner, and nothing more elsewhere',async t => {
  const clock = movedClock(t), later = async (worker,minutes) => { clock.move(minutes*60_000); await worker.restart() }
  const make = (worker,name) => worker.owner('/agents/api/keys',{method:'POST',body:JSON.stringify({name,access:'look',days:7})})
  const page = async worker => (await worker.owner('/agents/keys')).text()
  const mails = []
  const mail = {MAIL_PROVIDER:'resend',MAIL_FROM:'Trivet <trivet@example.com>',MAIL_API_KEY:'synthetic-'+crypto.randomUUID()}
  const worker = await campaignWorker(t,async request => {
    assert.equal(new URL(request.url).origin,'https://api.resend.com')
    mails.push(await request.json())
    return Response.json({id:crypto.randomUUID()})
  },clock.instant,false,{bindings:{},settings:mail})
  // The owner has just opened Trivet from the Business.
  assert.match(await page(worker),/id="key-name"/)
  assert.equal((await make(worker,'At once')).status,201)

  await later(worker,11)
  const asks = await page(worker)
  assert.match(asks,/data-own-key-confirm/)
  assert.doesNotMatch(asks,/id="key-name"/)
  const refused = await make(worker,'Too late')
  assert.equal(refused.status,403)
  assert.equal((await refused.json()).code,'step_up_required')
  // What the session could decide before, it still decides.
  assert.equal((await press(worker,'off')).status,200)
  assert.equal((await press(worker,'on')).status,200)

  // The link the page mails is enough, in the browser that asked for it.
  assert.equal((await worker.owner('/auth/step-up',{method:'POST',body:JSON.stringify({action:'credentials:mint',returnTo:'/agents/keys'})})).status,202)
  assert.equal(mails.length,1)
  const token = new URL(/https:\/\/\S+\/auth\/confirm\?\S+/.exec(mails[0].text)[0]).searchParams.get('token')
  const confirmed = await worker.owner('/auth/confirm',{method:'POST',body:JSON.stringify({token})})
  assert.equal(confirmed.status,303)
  assert.equal(confirmed.headers.get('location'),'/agents/keys')
  assert.equal((await make(worker,'Confirmed')).status,201)

  // So is a new Open from the Business.
  await later(worker,30)
  assert.equal((await make(worker,'Too late again')).status,403)
  await worker.signIn()
  assert.equal((await make(worker,'Opened again')).status,201)

  // Without mail there is no link to ask for. Linked or not, an older session makes a key as before.
  for (const baseline of [undefined,{local:true}]) {
    clock.move(0)
    const quiet = await campaignWorker(t,undefined,clock.instant,false,{},baseline)
    await later(quiet,60)
    assert.match(await page(quiet),/id="key-name"/)
    assert.equal((await make(quiet,'No mail')).status,201)
  }
})
