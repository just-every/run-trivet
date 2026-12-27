// A person's stop across the update from the published 0.1.39, the way back and the return, on one store. Only the ad network and mail are simulated.
//   TRIVET_PARENT_39=/path/to/0.1.39/dist/server node --experimental-strip-types --test tests/release-39-return.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import network from './ad-network.mjs'
import { campaign, held, movedClock } from './campaign-review.mjs'
import { campaignWorker } from './campaign-worker.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)

test('a stop that no read has confirmed waits through 0.1.39, and ends after the return',async t => {
  const server = process.env.TRIVET_PARENT_39
  assert.ok(server,'Set TRIVET_PARENT_39 to the built dist/server of 0.1.39')
  const migrations = spec.migrations.slice(0,36), added = spec.migrations.slice(36)
  assert.deepEqual([migrations.at(-1).name,added.map(m => m.name)],['0036_staged_comparisons.sql',['0037_erased_events.sql','0038_refund_revision.sql']])
  const clock = movedClock(t), stops = []
  let answers = true
  const {call,policy,owner,hour,database,restart,signIn} = await campaignWorker(t,async request => {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/status')) {
      stops.push(url.pathname.split('/')[2])
      if (!answers) return new Response('{}',{status:503})
    }
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },clock.instant,true,{},{server,migrations})
  await signIn()
  const apply = args => call('campaigns:write','campaign.apply',args), read = args => call('campaigns:read','campaign.read',args)
  const create = (key,name = key,endDate = day(40)) => ({op:'create',launch:true,idempotency_key:key,campaign:{...campaign,key,name,dailyBudgetMicros:usd(5),capMicros:usd(50),
    startDate:day(0),endDate,creative:{...campaign.creative,headline:name}}})
  const buy = async (...args) => { const answer = await apply(create(...args)); assert.equal(answer.state,'applied',JSON.stringify(answer)); return answer.campaign }
  const page = async path => (await (await owner(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  const press = async id => assert.equal((await owner('/app?stop='+id,{method:'POST'})).status,303)
  const live = ad => network.campaign(ad.networkId).status
  const approval = async id => (await (await owner('/agents/api/approvals/'+id)).json()).approval
  const yes = async id => {
    const {revision,summary_sha256} = await approval(id)
    const answer = await (await owner('/agents/api/approvals/'+id+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    return answer.approval?.state ?? answer.code
  }

  // 0.1.39 with ads that run, an ad its agent stopped, and purchases that wait.
  const ads = {}
  for (const key of ['done','open','back','runs','agents']) ads[key] = await buy(key)
  assert.equal((await apply({op:'stop',id:ads.agents.id,idempotency_key:'agent-stop'})).campaign.status,'stopped')
  await policy(false,held)
  const wait = async (...args) => { const answer = await apply(create(...args)); assert.equal(answer.code,'approval_required',JSON.stringify(answer)); return answer.approval.id }
  const plain = await wait('plain'), late = await wait('late','late',day(1)), copy = await wait('copy','done')

  // After the update a person stops ads that 0.1.39 bought, also while the network is silent.
  const db = await database()
  for (const {sql} of added) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s)))
  await restart()
  assert.match(await page('/app?stop='+ads.agents.id),/This ad is stopped/)
  await press(ads.done.id)
  assert.match(await page('/app?stop='+ads.done.id),/This ad is stopped/)
  answers = false
  await press(ads.open.id); await press(ads.back.id)
  for (const key of ['open','back']) assert.match(await page('/app?stop='+ads[key].id),/This ad may still be running/)
  // A request that waited since 0.1.39 is still good. One that looks like an ad a person stopped meanwhile has to be asked again.
  assert.equal(await yes(plain),'executed')
  const count = network.count()
  assert.notEqual(await yes(copy),'executed')
  const taken = await wait('taken')
  assert.equal((await apply({op:'take_back',request:taken,idempotency_key:'take-back'})).code,undefined)
  assert.equal(network.count(),count)

  // The way back with two stops still open. 0.1.39 tries nothing by itself and does not call the ads stopped.
  await restart(server)
  const sent = stops.length
  await hour(); await hour()
  assert.equal(stops.length,sent)
  // What an agent took back stays closed there.
  assert.notEqual(await yes(taken),'executed')
  assert.equal(network.count(),count)
  await policy()
  for (const key of ['open','back']) {
    const {campaign:seen} = await read({id:ads[key].id})
    assert.deepEqual([seen.status,seen.pending,live(ads[key])],['active','stop','active'])
    assert.equal((await apply({op:'pause',id:ads[key].id,idempotency_key:'pause-'+key})).code,'campaign_unconfirmed')
  }
  assert.equal((await read({id:ads.done.id})).campaign.status,'stopped')
  assert.match(await page('/app?campaigns'),/Asked for by the owner in Trivet/)
  // There an agent can still end one.
  answers = true
  await apply({op:'stop',id:ads.back.id,idempotency_key:'agent-ends-it'})
  assert.equal((await read({id:ads.back.id})).campaign.status,'stopped')
  assert.deepEqual([live(ads.back),live(ads.open),live(ads.runs)],['stopped','active','active'])

  // The return, two days later. The hourly job ends the stop that is still open, and only that one.
  clock.move(2*864e5)
  await restart()
  await hour()
  assert.deepEqual([live(ads.open),live(ads.runs)],['stopped','active'])
  for (const key of ['done','open','back']) assert.match(await page('/app?stop='+ads[key].id),/This ad is stopped .*Asked for by/)
  const last = stops.length
  await hour()
  assert.equal(stops.length,last)
  await policy()
  assert.equal((await apply(create('again','open'))).code,'stopped_by_person')
  // The purchase whose last day passed while it waited ends without a yes.
  const ended = await approval(late)
  assert.deepEqual([ended.state,ended.code],['refused','last_day_passed'])
})
