// An older backup restored beside a newer one. Each step ends one thing on the emitted Worker and saves a backup, so the one before it is the older one.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, fileRecords } from '@runeditrun/rer/modules/portability/files'
import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import { commandAdapter } from '../scripts/installer/local.mjs'
import { endedSince, endings, refuseOlderBackup } from '../scripts/installer/older-backup.mjs'
import network from './ad-network.mjs'
import { held, hold } from './campaign-review.mjs'
import { campaignWorker, Request } from './campaign-worker.mjs'
import { month } from './month.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const strict = {...held,rules:[...held.rules,hold('standard')]}
const customer = 'maria@customer.example'
const ad = key => ({key,name:'Garden '+key,currency:'USD',dailyBudgetMicros:usd(20),capMicros:usd(100),startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})
const policyOfRecords = {product:'just-every/run-trivet',requiredConfiguration:[],
  includeTables:['trivet_budget_drafts','trivet_decisions','agent_door_events','agent_door_access_revocations','oa_operators','oa_bootstrap','oa_external_identities',
    'oa_invitation_cancellations','oa_auth_settings','oa_auth_audit','oa_domain_rules','oa_logout_events','oc_owner_claims','oc_idp_grants'],
  excludeTables:['oa_tokens','rer_dependency_keys','rer_dependency_pending','rer_dependency_codes']}

// These hold no Stop, no deletion, no answer of the owner and no limit. A table that a migration adds belongs here or in `endings`.
const quiet = {
  agent_door_audit:'What happened. What it changed is in the other tables.',
  agent_door_calls:'Answers kept for a repeated call.',
  agent_door_events:'Notices for agents.',
  agent_door_relay:'Which Business a notice goes to.',
  agent_door_usage:'What counts against the limits of one day.',
  bs_assert:'Always empty.',bs_audit:'What happened.',bs_logo:'A picture.',bs_overrides:'Name, colour and time zone.',
  oa_auth_audit:'What happened.',oa_bootstrap:'That there is an owner.',oa_logout_events:'Used sign-out notices. No session is in a backup.',
  oa_invitation_cancellations:'A restore ends every invitation.',
  oc_idp_grants:'Used once at set-up.',oc_owner_claims:'Used once at set-up.',rer_dependency_installation:'The name of this installation.',
}

test('an older backup is refused beside a newer one that holds an ending it does not know',async t => {
  const hidden = new Set(), folder = await mkdtemp(join(tmpdir(),'trivet-backups-'))
  t.after(() => rm(folder,{recursive:true,force:true}))
  const {call,policy,renew,owner,database,credential,rpc,stop} = await campaignWorker(t,async request => {
    const asked = new URL(request.url).searchParams.get('requestId')
    if (asked && hidden.has(asked)) return Response.json({campaigns:[]})
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },undefined,true)
  const ok = async (...args) => { const answer = await call(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  const db = await database(), run = (sql,...values) => db.prepare(sql).bind(...values).run()
  let n = 0
  const apply = args => ok('campaigns:write','campaign.apply',{...args,idempotency_key:'apply-'+n++})
  const buy = async key => (await apply({op:'create',launch:true,campaign:ad(key)})).campaign
  const change = async (id,set) => apply({op:'change',id,revision:(await ok('campaigns:read','campaign.read',{id})).campaign.revision,set})
  const post = async (path,body = {}) => {
    const response = await owner(path,{method:'POST',body:JSON.stringify(body)})
    assert.ok(response.ok,path+' '+response.status)
    return response.json()
  }
  const answer = async (id,action) => {
    const {approval:{revision,summary_sha256}} = await (await owner('/agents/api/approvals/'+id)).json()
    return post(`/agents/api/approvals/${id}/${action}`,{revision,summary_sha256})
  }
  const history = first => {
    const {controlMicros,month:_,...shared} = month
    return {...shared,source:'Old tool',accountCsv:`Month,Cost\n${first},725`,evidenceCsv:month.evidenceCsv.replaceAll('2025-04',first).replace('A4,',customer+','),
      historyCsv:month.historyCsv.split('\n').map((line,i) => line+(i ? ','+first : ',Month')).join('\n')}
  }
  const save = async () => {
    const path = join(folder,`${String(n++).padStart(3,'0')}.rer`)
    await exportArchive(await createPortability({db,policy:policyOfRecords}),path,[])
    return path
  }

  // What stands before.
  await ok('decisions:write','history.import',{...history('2025-04'),idempotency_key:'april'})
  const march = await ok('decisions:write','history.import',{...history('2025-03'),idempotency_key:'march'})
  const [stopped,paused,capped,kept] = [await buy('stopped'),await buy('paused'),await buy('capped'),await buy('kept')]
  network.failNext('create')
  const lost = await call('campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad('lost'),idempotency_key:'lost'})
  assert.equal(lost.state,'unknown')
  hidden.add(lost.campaign.id)
  await ok('campaigns:read','campaign.read',{id:lost.campaign.id})
  await run('UPDATE trivet_lost_purchases SET first_empty=?',new Date(Date.now()-3*864e5).toISOString())
  const thisMonth = {month:day(0).slice(0,7),newSpendMicros:usd(300),currency:'USD',rationale:'The month.',revisit:day(9),
    outside:{source:'Flyers',through:day(0),spentMicros:0,promisedMicros:0,limitMicros:usd(500)}}
  const budget = await ok('budgets:write','budget.save',{proposal:thisMonth,idempotency_key:'budget'})
  const {key} = await post('/agents/api/keys',{name:'Reader',access:'look',days:30})
  const reader = await credential('campaigns:read')
  await rpc(reader,'tools/list')
  const at = new Date().toISOString()
  await run("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('adm','adm@example.com','Ada','admin','active',1),('gone','gone@example.com','Gus','member','active',1)")
  await run("INSERT INTO trivet_orders(id,paid_at,currency,amount_minor,received_at) VALUES('o1',?,'USD',9900,?)",at,at)
  await run("INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval) VALUES('s1','b','i','o','n','mail','r','[]',?,'a1')",at)
  await policy(false,strict)
  const waiting = []
  for (const name of ['no','yes']) waiting.push((await call('campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad(name),idempotency_key:name})).approval.id)
  await policy()

  const first = await save()
  let last = first
  const next = async (expected,act,label = expected.join()) => {
    await act()
    const now = await save()
    assert.deepEqual(await endedSince(last,now),expected,label)
    last = now
  }
  // Nothing ends here, so each of these older backups can still be restored beside the newer one.
  await next([],() => renew(),'the same policy signed again')
  await next([],() => buy('new'),'another campaign')
  await next([],() => change(capped.id,{capMicros:usd(120)}),'a higher limit')
  await next([],() => ok('decisions:write','history.import',{...history('2025-02'),idempotency_key:'february'}),'another month')
  await next([],() => ok('budgets:write','budget.save',{proposal:{...thisMonth,month:day(70).slice(0,7),newSpendMicros:0,outside:undefined,revisit:day(60)},idempotency_key:'later'}),'the budget of another month')
  await next([],() => run("INSERT INTO trivet_orders(id,paid_at,currency,amount_minor,received_at) VALUES('o2',?,'USD',100,?)",at,at),'another order')
  await next([],() => ok('campaigns:write','campaign.decide',{id:kept.id,choice:'keep',reasons:`${customer} liked it.`,revisit:day(9),from:day(-3),to:day(0),idempotency_key:'keep'}),'a decision to keep')
  await next(['changed rules for agents'],() => policy(false,strict))
  await next([],() => answer(waiting[1],'approve'),'a yes')
  await next(['a declined request'],() => answer(waiting[0],'reject'))
  await next(['changed rules for agents'],() => policy())

  await next(['a month taken out'],() => ok('decisions:write','history.import',{undo:march.importId,idempotency_key:'undo'}))
  await next(['a stopped campaign'],() => apply({op:'stop',id:stopped.id}))
  await next(['a paused campaign'],() => apply({op:'pause',id:paused.id}))
  await next([],() => apply({op:'resume',id:paused.id}),'a campaign that runs again')
  await next(['a lowered limit'],() => change(capped.id,{capMicros:usd(40)}))
  await next(['an earlier last day'],() => change(capped.id,{endDate:day(10)}))
  await next(['a purchase closed as lost'],() => apply({op:'close',id:lost.campaign.id}))
  await next(['a decision to pause or stop'],() => ok('campaigns:write','campaign.decide',{id:kept.id,choice:'stop',reasons:'It no longer pays.',from:day(-3),to:day(0),idempotency_key:'stop-it'}))
  await next(['a lowered budget'],() => ok('budgets:write','budget.save',{previousId:budget.id,proposal:{...thisMonth,outside:{...thisMonth.outside,limitMicros:usd(200)}},idempotency_key:'less'}))
  await next(['a stopped agent'],() => post(`/agents/api/agents/${encodeURIComponent(key.agent)}/revoke`))
  await next(['an ended permission'],() => reader.retire())
  await next(['a yes taken back'],() => run("UPDATE agent_door_standing_approvals SET revoked_at=?,revoked_by='n'",at))
  await next(['a refunded order'],() => run("UPDATE trivet_orders SET refunded_minor=9900 WHERE id='o1'"))
  await next(['a campaign paused at Google'],() => run("INSERT INTO trivet_google_pauses(request,operation,resource,started) VALUES('g1','op','customers/1/campaigns/2',?)",at))
  await next(['a lowered role'],() => run("UPDATE oa_operators SET role='member' WHERE id='adm'"))
  await next(['a removed person'],() => run("DELETE FROM oa_operators WHERE id='gone'"))
  await next(['a deleted person'],() => ok('decisions:write','person.delete',{person:[customer],idempotency_key:'forget'}))
  await next(['Pause'],() => post('/agents/api/pause',{paused:true}))
  await next([],() => run('UPDATE agent_door_state SET local_paused=0'),'agents that go on')
  await next(['Pause'],() => policy(true))
  await next(['a stopped agent','an ended permission'],() => policy(true,autonomousPolicy(),{agents:['old-agent'],consents:['old-consent']}))
  await next(['a Stop'],() => stop())
  const newest = last
  // The other way round nothing is lost, and neither is it beside itself.
  for (const [older,newer] of [[newest,first],[first,first]]) assert.deepEqual(await endedSince(older,newer),[])

  // What an owner types, through the adapter that `rer import` calls. Nothing is written.
  const files = await readdir(folder), asked = {root:folder,path:first,journal:newest,target:'local'}
  await assert.rejects(commandAdapter.portability.import(asked),error => {
    assert.deepEqual([error.code,error.exitCode],['restore_refused',4])
    assert.match(error.message,/restore the newer backup alone: pnpm exec rer import --input \d+\.rer$/)
    for (const words of ['Pause','a Stop','a deleted person','a month taken out','a stopped campaign','a declined request','a yes taken back']) assert.ok(error.message.includes(words),words)
    assert.ok(!error.message.includes(customer))
    return true
  })
  assert.deepEqual(await readdir(folder),files)
  const passed = [], gate = refuseOlderBackup({export:'kept',async import(context) { passed.push(context); return 'restored' }})
  assert.equal(gate.export,'kept')
  // Each backup alone, the newer one beside the older one, and a damaged file, about which the restore itself says what to do.
  const damaged = join(folder,'damaged.rer')
  await writeFile(damaged,(await readFile(newest,'utf8')).slice(0,-200))
  for (const context of [{...asked,journal:undefined},{...asked,path:newest,journal:undefined},{...asked,path:newest,journal:first},{...asked,journal:damaged}])
    assert.equal(await gate.import(context),'restored')
  assert.equal(passed.length,4)

  // A deletion that only the installation's own deletion record names.
  await next(['a deleted person'],async () => { await db.batch(await redactionStatements(db)) })
  // Backups of a version without the newest tables, on either side.
  const added = (await readdir('migrations/core')).filter(name => /^003[35]_/.test(name))
  await run('DROP TRIGGER trivet_lost_purchase_found'); await run('DROP TRIGGER trivet_lost_purchase_gone')
  await next([],async () => { await run('DROP TABLE trivet_orders'); await run('DROP TABLE trivet_lost_purchases') },'without the newest tables')
  await next(['a purchase closed as lost'],async () => {
    for (const name of added) for (const sql of splitSqlStatements(await readFile('migrations/core/'+name,'utf8'))) await run(sql)
    await run("INSERT INTO trivet_lost_purchases(campaign,first_empty,last_empty,lookups,closed_at,closed_by) VALUES(?,?,?,1,?,'Lee')",lost.campaign.id,at,at,at)
  })
  // What cannot be read is not guessed.
  await run("UPDATE agent_door_state SET local_document='{'")
  const unreadable = await save()
  await assert.rejects(gate.import({...asked,path:last,journal:unreadable}),/cannot tell what ended .* restore the newer backup alone/)
  await run('UPDATE agent_door_state SET local_document=NULL')
  // Another installation is for the restore itself to refuse.
  await run("UPDATE rer_portability_state SET source_identity='elsewhere'")
  assert.deepEqual(await endedSince(first,await save()),[])

  // Every table that travels is weighed.
  for await (const record of fileRecords(newest)) {
    assert.deepEqual(record.tables.map(table => table.name).sort(),[...Object.keys(endings),...Object.keys(quiet)].sort())
    break
  }
})
