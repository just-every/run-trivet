// An older backup restored beside a newer one. Work on the emitted Worker is saved in backups, so each one is older than the next.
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
import { backup, commandAdapter } from '../scripts/installer/local.mjs'
import { endedSince, endings, refuseOlderBackup } from '../scripts/installer/older-backup.mjs'
import network from './ad-network.mjs'
import { held } from './campaign-review.mjs'
import { campaignWorker, Request } from './campaign-worker.mjs'
import { month } from './month.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const customer = 'maria@customer.example'
const ad = key => ({key,name:'Garden '+key,currency:'USD',dailyBudgetMicros:usd(20),capMicros:usd(100),startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})

// These hold no Stop, no deletion and no yes that was taken back. A table that a migration adds belongs here or in `endings`.
const quiet = {
  agent_door_audit:'What happened. What it changed is in the other tables.',
  agent_door_calls:'Answers kept for a repeated call.',
  agent_door_events:'Notices for agents.',
  agent_door_relay:'Which Business a notice goes to.',
  agent_door_reviews:'What somebody marked after it had run.',
  agent_door_usage:'What counts against the limits of one day.',
  bs_assert:'Always empty.',bs_audit:'What happened.',bs_logo:'A picture.',bs_overrides:'Name, colour and time zone.',
  bs_team:'Comes from the Business again.',
  oa_auth_audit:'What happened.',oa_auth_settings:'How people sign in.',oa_bootstrap:'That there is an owner.',
  oa_domain_rules:'How people sign in.',oa_external_identities:'How people sign in.',
  oa_invitation_cancellations:'A restore ends every invitation.',oa_logout_events:'Used sign-out notices. No session is in a backup.',
  oa_operators:'Everybody but the owner needs a new invitation after a restore.',
  oc_idp_grants:'Used once at set-up.',oc_owner_claims:'Used once at set-up.',
  rer_dependency_installation:'The name of this installation.',rer_dependency_link:'A connection. Its key is in no backup.',
  trivet_budget_drafts:'Figures.',
  trivet_decisions:'Figures and what somebody decided.',trivet_orders:'Figures.',
  trivet_staged:'Comparisons that were never saved. The hourly job removes them.',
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
  const buy = async (key,launch = true) => (await apply({op:'create',launch,campaign:ad(key)})).campaign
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
    await exportArchive(await createPortability({db,policy:{...backup,requiredConfiguration:[]}}),path,[])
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
  await run("INSERT INTO trivet_orders(id,paid_at,currency,amount_minor,received_at) VALUES('o1',?,'USD',9900,?)",at,at)
  await run("INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval) VALUES('s1','b','i','o','n','mail','r','[]',?,'a1')",at)
  await policy(false,held)
  const waiting = []
  for (const name of ['no','yes']) waiting.push((await call('campaigns:write','campaign.apply',{op:'create',launch:true,campaign:ad(name),idempotency_key:name})).approval.id)
  await policy()

  const first = await save()
  let last = first
  /** What the next backup holds after this work and the one before it does not. */
  const next = async (expected,...work) => {
    for (const act of work) await act()
    const now = await save()
    assert.deepEqual(await endedSince(last,now),expected)
    last = now
  }
  // Nothing ends here, so the older backup can still be restored beside the newer one.
  await next([],
    () => renew(),() => buy('new'),() => buy('bought-paused',false),() => change(capped.id,{capMicros:usd(120)}),
    () => ok('decisions:write','history.import',{...history('2025-02'),idempotency_key:'february'}),
    () => ok('decisions:write','history.import',{undo:march.importId,idempotency_key:'undo'}),
    () => ok('budgets:write','budget.save',{previousId:budget.id,proposal:{...thisMonth,outside:{...thisMonth.outside,limitMicros:usd(200)}},idempotency_key:'less'}),
    () => run("UPDATE trivet_orders SET refunded_minor=9900 WHERE id='o1'"),
    () => ok('campaigns:write','campaign.decide',{id:kept.id,choice:'keep',reasons:`${customer} liked it.`,revisit:day(9),from:day(-3),to:day(0),idempotency_key:'keep'}),
    () => policy(false,held),() => answer(waiting[1],'approve'))
  // Each of these ends one thing, and each is named.
  await next(['a campaign paused at Google','a declined request','a paused campaign','a purchase closed as lost','a stopped agent','a stopped campaign','a yes taken back','an ended permission'],
    () => run("INSERT INTO trivet_google_pauses(request,operation,resource,started) VALUES('g1','op','customers/1/campaigns/2',?)",at),
    () => answer(waiting[0],'reject'),() => policy(),
    () => apply({op:'pause',id:paused.id}),() => apply({op:'close',id:lost.campaign.id}),
    () => post(`/agents/api/agents/${encodeURIComponent(key.agent)}/revoke`),() => apply({op:'stop',id:stopped.id}),
    () => run("UPDATE agent_door_standing_approvals SET revoked_at=?,revoked_by='n'",at),() => reader.retire())
  // A person's stop of a purchase that the network has not named yet changes nothing at the campaign.
  await next(['a stopped campaign'],() => run("INSERT INTO trivet_campaign_decisions(id,campaign,request,recorded,choice,reasons,evidence,actor,actor_id) VALUES('p1',?,'p1',?,'stop','r','{\"stop\":{\"role\":\"owner\"}}','Lee','o')",lost.campaign.id,at))
  // A campaign that runs again takes nothing away. A deleted person does.
  await next(['a deleted person'],() => apply({op:'resume',id:paused.id}),
    () => ok('decisions:write','person.delete',{person:[customer],idempotency_key:'forget'}))
  await next(['Pause'],() => post('/agents/api/pause',{paused:true}))
  await next(['Pause','a Stop','a stopped agent','an ended permission'],() => run('UPDATE agent_door_state SET local_paused=0'),
    () => policy(true,autonomousPolicy(),{agents:['old-agent'],consents:['old-consent']}),() => stop())
  const newest = last
  // The other way round nothing is lost, and neither is it beside itself.
  for (const [older,newer] of [[newest,first],[first,first]]) assert.deepEqual(await endedSince(older,newer),[])

  // What an owner types, through the adapter that `rer import` calls. Nothing is written.
  const files = await readdir(folder), asked = {root:folder,path:first,journal:newest,target:'local'}
  await assert.rejects(commandAdapter.portability.import(asked),error => {
    assert.deepEqual([error.code,error.exitCode],['restore_refused',4])
    assert.match(error.message,/restore the newer backup alone: pnpm exec rer import --input \d+\.rer$/)
    for (const words of ['Pause','a Stop','a deleted person','a stopped campaign','a declined request','a yes taken back']) assert.ok(error.message.includes(words),words)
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
  // Every table that travels is weighed.
  for await (const record of fileRecords(newest)) {
    assert.deepEqual(record.tables.map(table => table.name).sort(),[...Object.keys(endings),...Object.keys(quiet)].sort())
    break
  }

  // A deletion that only the installation's own deletion record names, and a backup of a version without the newest table.
  await next(['a deleted person'],async () => { await db.batch(await redactionStatements(db)) },() => run('DROP TRIGGER trivet_lost_purchase_found'),
    () => run('DROP TRIGGER trivet_lost_purchase_gone'),() => run('DROP TABLE trivet_lost_purchases'))
  await next(['a purchase closed as lost'],async () => {
    for (const sql of splitSqlStatements(await readFile('migrations/core/0035_lost_purchases.sql','utf8'))) await run(sql)
    await run("INSERT INTO trivet_lost_purchases(campaign,first_empty,last_empty,lookups,closed_at,closed_by) VALUES(?,?,?,1,?,'Lee')",lost.campaign.id,at,at,at)
  })
  // What cannot be read is not guessed.
  await run("UPDATE agent_door_state SET envelope='{'")
  await assert.rejects(gate.import({...asked,path:last,journal:await save()}),/cannot tell what ended .* restore the newer backup alone/)
  // Another installation is for the restore itself to refuse.
  await run("UPDATE rer_portability_state SET source_identity='elsewhere'")
  assert.deepEqual(await endedSince(first,await save()),[])
})
