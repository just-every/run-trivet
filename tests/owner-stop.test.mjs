// A person stops an ad themselves: without an agent, while agents are paused, with a lost answer, and never called stopped before a read says so.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaign, held, movedClock } from './campaign-review.mjs'
import { campaignWorker } from './campaign-worker.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)

test('an owner stops an ad, and Trivet says stopped only when the network does',async t => {
  const clock = movedClock(t), stops = [], mails = []
  // How the network treats the next stop: silent before it acts, silent after it acted, or slow.
  // 'untrue' answers stopped and does nothing. `gate` keeps one purchase waiting for its answer.
  let stop = null, reads = true, gate = null
  const {call,policy,owner,operator,hour,database,restart,unsigned} = await campaignWorker(t,async request => {
    const url = new URL(request.url)
    if (url.origin === 'https://api.resend.com') { mails.push(await request.json()); return Response.json({id:'mail-'+mails.length}) }
    if (request.method === 'GET' && !reads) return new Response('{}',{status:503})
    if (gate && request.method === 'POST' && url.pathname === '/campaigns') await gate
    if (!url.pathname.endsWith('/status')) { const answer = await network.fetch(request); return new Response(await answer.text(),{status:answer.status}) }
    const body = await request.clone().json()
    if (body.status === 'stopped') stops.push([url.pathname.split('/')[2],body.requestId])
    if (stop === 'before') return new Response('{}',{status:503})
    if (stop === 'untrue') { const now = network.campaign(url.pathname.split('/')[2]); return Response.json({campaign:{...now,status:'stopped',version:String(Number(now.version)+1)}}) }
    const answer = await network.fetch(request)
    if (stop === 'after') return new Response('{}',{status:503})
    return new Response(await answer.text(),{status:answer.status})
  },clock.instant,true,{settings:{MAIL_PROVIDER:'resend',MAIL_FROM:'Trivet <trivet@example.invalid>',MAIL_API_KEY:'synthetic'}})
  const apply = args => call('campaigns:write','campaign.apply',args), read = args => call('campaigns:read','campaign.read',args)
  const create = (key,extra = {}) => ({op:'create',launch:true,idempotency_key:key,campaign:{...campaign,key,name:key,dailyBudgetMicros:usd(5),capMicros:usd(100),startDate:day(0),endDate:day(40),
    creative:{...campaign.creative,headline:key},...extra}})
  const buy = async (key,extra) => (await apply(create(key,extra))).campaign
  const text = async response => (await response.text()).replace(/<[^>]+>/g,' ').replaceAll('&quot;','"').replace(/\s+/g,' ')
  const page = async path => text(await owner(path))
  const press = (id,as = owner,init = {}) => as('/app?stop='+id,{method:'POST',...init})

  // One press while agents are paused. The page names the ad, its last read spend and what can still come.
  const a = await buy('first'), other = await buy('other')
  network.deliver(a.networkId,day(0),{spendMicros:usd(12)})
  await read({id:a.id})
  await policy(true)
  assert.match(await page('/app'),/2 ads can run and cost money now\. See or stop them/)
  assert.match(await page('/app?campaigns'),/Stop this ad/)
  assert.match(await page('/agents'),/Pausing agents does not stop an ad.*Stop first/)
  assert.match(await page('/app?stop='+a.id),/Stop this ad\? .*first .*\$12\.00 by the last read, \d{4}-.*Up to \$88\.00 more/)
  assert.equal(stops.length,0)
  const pressed = await press(a.id)
  assert.deepEqual([pressed.status,pressed.headers.get('location')],[303,'/app?stop='+a.id])
  assert.equal(network.campaign(a.networkId).status,'stopped')
  assert.equal(network.campaign(other.networkId).status,'active')
  assert.match(await page('/app?stop='+a.id),/This ad is stopped .*The network said so, last \d{4}-/)
  await press(a.id)
  await hour()
  assert.deepEqual([stops.length,mails.length],[1,0])

  // The agent reads who stopped it, cannot change it, and cannot buy it again without a person's yes.
  await policy()
  const seen = await read({id:a.id})
  assert.deepEqual([seen.campaign.status,seen.stoppedByPerson[0].role,seen.stoppedByPerson[0].confirmed],['stopped','owner',true])
  assert.equal((await read({})).stoppedByPerson.length,1)
  const resumed = await apply({op:'resume',id:a.id,idempotency_key:'resume'})
  assert.deepEqual([resumed.code,resumed.stopped_by],['campaign_stopped','owner'])
  const count = network.count()
  const twin = await apply(create('first-again',{name:' First '}))
  assert.deepEqual([twin.code,twin.stopped_campaign,network.count()],['stopped_by_person',a.id,count])
  assert.equal((await owner(`/app?stop=${a.id}&again`,{method:'POST'})).status,303)
  assert.equal((await apply(create('first-yes',{name:'First'}))).state,'applied')

  // The answer is lost after the network stopped the ad, and then before. The read tells which, and one more request ends it.
  const b = await buy('second'), c = await buy('third')
  stop = 'after'
  await press(b.id)
  assert.match(await page('/app?stop='+b.id),/This ad is stopped/)
  stop = 'before'
  await press(c.id)
  assert.match(await page('/app?stop='+c.id),/This ad may still be running .*To be sure now: Sign in on the website of the ad company .* at broker\.invalid\. .*third.* and stop it there\. Its number at that company is cmp-\d+\. If you cannot sign in there, call or write/)
  assert.match(await page('/app'),/third may still be running\. A stop was asked for, and the network has not confirmed it\. See what to do now .*2 other ads can run and cost money now/)
  assert.match(await page('/app?campaigns='+c.id),/ third third Find a garden centre\. May still be running /)
  assert.match(await page('/agents'),/third: stop asked for, not confirmed yet/)
  assert.doesNotMatch(await page('/app?campaigns='+c.id),/third Stopped/)
  const sent = stops.filter(([id]) => id === c.networkId)
  assert.deepEqual([sent.length,new Set(sent.map(([,request]) => request)).size],[2,1])
  // Nobody can change or resume it meanwhile, and one mail says that it may still run.
  assert.equal((await apply({op:'pause',id:c.id,idempotency_key:'pause'})).code,'campaign_unconfirmed')
  await hour(); await hour()
  assert.deepEqual(mails.map(mail => mail.subject),['The ad may still be running'])
  assert.match(JSON.stringify(mails[0]),new RegExp('/app\\?stop='+c.id))
  // Hours later, after a restart and with agents paused, the job stops it and one mail says so.
  await policy(true); clock.move(5*36e5); await restart()
  stop = null
  await hour(); await hour()
  assert.equal(network.campaign(c.networkId).status,'stopped')
  assert.deepEqual(mails.map(mail => mail.subject),['The ad may still be running','The ad is stopped'])
  assert.match(await page('/app?stop='+c.id),/This ad is stopped/)

  // The network takes the stop but cannot be read: not called stopped yet.
  await policy()
  const d = await buy('fourth')
  reads = false
  await press(d.id)
  assert.match(await page('/app?stop='+d.id),/This ad may still be running/)
  reads = true
  assert.equal((await read({id:d.id})).campaign.network_state.status,'stopped')
  assert.match(await page('/app?stop='+d.id),/This ad is stopped/)

  // A purchase without an answer is stopped as soon as the network names it.
  network.failNext('create')
  const lost = await apply(create('fifth'))
  assert.equal(lost.state,'unknown')
  await press(lost.campaign.id)
  assert.match(await page('/app?stop='+lost.campaign.id),/This ad is stopped/)

  // A pending change of the agent does not undo the stop.
  const f = await buy('sixth')
  const [change] = await Promise.all([apply({op:'change',id:f.id,revision:1,set:{dailyBudgetMicros:usd(6)},idempotency_key:'same-second'}),press(f.id),press(f.id)])
  assert.ok(change)
  assert.equal(network.campaign(f.networkId).status,'stopped')
  await hour()
  assert.match(await page('/app?stop='+f.id),/This ad is stopped/)
  // Only the fourth, which the page could not confirm at the press, needed a mail.
  assert.deepEqual([mails.length,/fourth/.test(mails[2].text)],[3,true])

  // A yes to buy a stopped ad again shows that a person stopped it.
  await policy(false,held)
  const waiting = await apply(create('sixth-again',{name:'sixth'}))
  const path = '/agents/api/approvals/'+waiting.approval.id, {approval:{revision,summary_sha256,summary}} = await (await owner(path)).json()
  assert.match(summary.items.join('\n'),/The owner told Trivet to stop the ad "sixth" on .* This request asks for a new copy of it/)
  assert.match(await page('/agents/approvals/'+waiting.approval.id),/Only a yes from the owner buys a new copy of .sixth.\..*After a yes · the campaign is bought/)
  // A declined one still says what was asked, and no longer what a yes does.
  const second = await apply(create('sixth-declined',{name:'sixth',startDate:day(1)})), answer = '/agents/api/approvals/'+second.approval.id, asked = (await (await owner(answer)).json()).approval
  assert.equal((await (await owner(answer+'/reject',{method:'POST',body:JSON.stringify({revision:asked.revision,summary_sha256:asked.summary_sha256})})).json()).approval.state,'rejected')
  const [declined] = (await page('/agents/approvals/'+second.approval.id)).split(' Turn on JavaScript ')
  assert.match(declined,/The owner told Trivet to stop the ad .*This request asks for a new copy of it.*Hard lifetime cap · USD 100\.00/)
  assert.doesNotMatch(declined,/\ba yes\b/i)
  const {approval:carried} = await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
  assert.equal(carried.state,'executed')
  // The finished request leads a person to the ad. For an agent a page is no record to read, so the answer names none.
  assert.match(await (await owner('/agents/approvals/'+waiting.approval.id)).text(),/<a href="\/app\?campaigns=([a-f0-9]{64})#\1">The ad on the Campaigns page<\/a>/)
  assert.deepEqual(carried.links ?? [],[])

  // Only an owner or admin, from Trivet's own page. A link in a mail keeps its ad through the sign-in.
  await (await database()).prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague','colleague@example.invalid','Colleague','member','active',1)").run()
  const colleague = await operator('colleague'), refused = await press(other.id,colleague)
  assert.deepEqual([refused.status,/Only an owner or admin/.test(await refused.text())],[403,true])
  assert.equal((await unsigned('/app?stop='+other.id)).headers.get('location'),'/signin?returnTo='+encodeURIComponent('/app?stop='+other.id))
  assert.equal(network.campaign(other.networkId).status,'active')

  // An admin stops an ad too. A new copy of an ad that the owner stopped stays the owner's to allow.
  await (await database()).prepare("UPDATE oa_operators SET role='admin' WHERE id='colleague'").run()
  const admin = await operator('colleague')
  assert.match(await text(await admin('/app?stop='+b.id)),/Only .+ or the owner can allow a new copy/)
  await admin(`/app?stop=${b.id}&again`,{method:'POST'})
  assert.match(await page('/app?stop='+b.id),/Allow agents to buy a new copy/)
  // Amounts are rounded for people, and one that is too small for that is not shown as zero.
  network.deliver(other.networkId,day(0),{spendMicros:1234})
  await read({id:other.id})
  assert.match(await page('/app?campaigns='+other.id),/other other Find a garden centre\. Running · less than \$0\.01 spent of a \$100\.00 cap/)
  await press(other.id,admin)
  assert.match(await page('/app?stop='+other.id),/This ad is stopped .*Asked for by Colleague \(admin\)/)

  // The network takes back what it said. The page and one mail say so, and the job stops the ad again.
  await policy()
  const g = await buy('seventh')
  network.deliver(g.networkId,day(0),{spendMicros:usd(9)})
  await read({id:g.id}); await press(g.id)
  // A lower cost is a correction, and the ad stays stopped.
  network.deliver(g.networkId,day(0),{spendMicros:usd(8)})
  await read({id:g.id})
  assert.match(await page('/app?stop='+g.id),/This ad is stopped/)
  network.revise(g.networkId,{status:'active'})
  await read({id:g.id})
  assert.match(await page('/app?stop='+g.id),/This ad may still be running .*had said that it was stopped, but its latest answers do not agree/)
  stop = 'before'
  let last = mails.length
  await hour(); await hour()
  assert.deepEqual(mails.slice(last).map(mail => [mail.subject,/had said that it was stopped/.test(mail.text)]),[['The ad may still be running',true]])
  stop = null
  await hour(); await hour()
  assert.deepEqual([network.campaign(g.networkId).status,mails.slice(last+1).map(mail => mail.subject)],['stopped',['The ad is stopped']])

  // An answer that says stopped to the agent's own request does not end the owner's stop while a read says otherwise.
  // Whoever asked first is told of the end, also when someone else pressed again.
  const i = await buy('ninth')
  stop = 'before'
  await press(i.id,admin)
  last = mails.length
  await hour()
  stop = 'untrue'
  await apply({op:'stop',id:i.id,idempotency_key:'agent-stop'})
  await hour()
  assert.match(await page('/app?stop='+i.id),/This ad may still be running/)
  stop = null
  await press(i.id)
  assert.match(await page('/app?stop='+i.id),/This ad is stopped/)
  await hour()
  assert.deepEqual(mails.slice(last).map(mail => [mail.subject,mail.to[0]]),[['The ad may still be running','colleague@example.invalid'],['The ad is stopped','colleague@example.invalid']])

  // Two stopped ads share a tag. A yes to a copy of one is no yes to a copy of the other.
  const pair = [await buy('tenth',{key:'pair'}),await buy('eleventh',{key:'pair'})]
  for (const ad of pair) await press(ad.id)
  const allow = id => owner(`/app?stop=${id}&again`,{method:'POST'})
  await allow(pair[1].id)
  const copy = await apply(create('tenth-again',{key:'pair',name:'tenth'}))
  assert.deepEqual([copy.code,copy.stopped_campaign],['stopped_by_person',pair[0].id])
  await allow(pair[0].id)
  assert.equal((await apply(create('tenth-allowed',{key:'pair',name:'tenth'}))).state,'applied')

  // The network refuses a purchase that the owner stopped on its way. No ad is left, and the hourly job goes on.
  let open
  gate = new Promise(resolve => { open = resolve })
  const refusing = apply(create('refused',{creative:{...campaign.creative,headline:'Guaranteed result'}}))
  let way
  for (let turn = 0; !way && turn < 500; turn++) way = await (await database()).prepare("SELECT id FROM trivet_campaigns WHERE spec LIKE '%Guaranteed result%'").first('id')
  await press(way)
  open(); gate = null
  assert.equal((await refusing).code,'network_refused')
  assert.match(await page('/app?stop='+way),/refused it, so no ad was bought/)
  assert.equal((await hour()).outcome,'ok')

  // A request that waited as its ad was stopped says that a yes buys nothing. A new one says that the old ad may still run.
  const j = await buy('twelfth')
  await policy(false,held)
  const early = (await apply(create('twelfth-early',{name:'twelfth'}))).approval.id
  stop = 'before'
  await press(j.id)
  assert.match(await page('/agents/approvals/'+early),/stop the ad .twelfth. on .*, after this request was made\. .*a yes ends it and buys nothing/)
  const later = (await apply(create('twelfth-later',{name:'twelfth'}))).approval.id
  assert.match(await page('/agents/approvals/'+later),/The network has not confirmed that .twelfth. is stopped\. It may still be running, and then both ads cost money/)
  const bought = network.count(), before = (await (await owner('/agents/api/approvals/'+early)).json()).approval
  await owner('/agents/api/approvals/'+early+'/approve',{method:'POST',body:JSON.stringify({revision:before.revision,summary_sha256:before.summary_sha256})})
  assert.equal(network.count(),bought)
  // An ad that is paused is not called running.
  stop = null
  await policy()
  await apply({...create('thirteenth'),launch:false})
  assert.match(await page('/app'),/thirteenth does not run now, but is not stopped\./)
})
