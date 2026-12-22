// The owner has 30 days, or as long as the company's policy says, to answer a held campaign purchase.
// On the built Worker: the signer, the store and the Worker share one moved clock, and only the ad network is simulated.
import assert from 'node:assert/strict'
import { create, desk, held, movedClock } from './campaign-review.mjs'

const MINUTE = 6e4, HOUR = 60*MINUTE, DAY = 24*HOUR
const failure = 'com.runeditrun/error', receiptOf = 'com.runeditrun/receipt'
const blocked = {...held,rules:[...held.rules.filter(rule => rule.id !== 'money'),{id:'money',class:'money',do:'blocked'}]}
const waiting = wait => ({...held,rules:held.rules.map(rule => rule.do === 'approval' ? {...rule,wait} : rule)})

export async function proveLongApproval(t) {
  const clock = movedClock(t)
  const worker = await desk(t,undefined,clock.instant)
  const {policy,renew,credential,operator,raw,restart,writes,unsigned,database,freshConsent,stop} = worker
  const ownerId = await (await database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id')
  let owner = worker.owner
  // Every bearer lasts five minutes and carries a consent of its own, as Business issues them.
  const bearer = async agent => { freshConsent(); return credential('campaigns:write campaigns:read',undefined,agent) }
  const get = async id => (await (await owner('/agents/api/approvals/'+id)).json()).approval
  const post = (row,action='approve') => owner('/agents/api/approvals/'+row.id+'/'+action,
    {method:'POST',body:JSON.stringify({revision:row.revision,summary_sha256:row.summary_sha256})})
  const decide = async (row,action) => {
    const answer = await (await post(row,action)).json()
    return answer.approval ?? answer
  }
  const state = async (row,action) => { const found = await decide(row,action); return [found.state,found.code] }
  const call = async (key,client) => (await client('tools/call',{name:'trivet.campaign.apply',arguments:create(key)})).json()
  const poll = async (key,agent) => (await call(key,await bearer(agent))).result
  const ask = async (key,client,agent) => {
    client ??= await bearer(agent)
    const asked = Date.now()
    const reply = (await call(key,client)).result
    const {code,approval} = reply._meta[failure]
    assert.equal(code,'approval_required',key)
    return {...await get(approval.id),key,client,asked}
  }
  // Move the whole clock and renew the adopted policy: only time has passed.
  const at = async (elapsed,{stale=false}={}) => {
    clock.move(elapsed)
    await restart()
    owner = await operator(ownerId)
    if (!stale) await renew()
  }
  // The POST requests the broker received are the purchases.
  const bought = () => writes.filter(write => write.method === 'POST').length
  const once = async (row,expected) => {
    const answers = await Promise.all([post(row),post(row)])
    assert.equal((await get(row.id)).state,'executed',row.key)
    assert.ok(answers.some(answer => answer.status === 200),row.key)
    assert.equal(bought(),expected,row.key+' is bought once')
    assert.equal((await decide(row)).state,'executed',row.key)
    assert.equal(bought(),expected,row.key+' stays bought once')
  }
  const receipts = async (row,expected) => {
    const first = await poll(row.key), second = await poll(row.key)
    assert.equal(first._meta[receiptOf].approval_id,row.id,row.key)
    assert.equal(second._meta[receiptOf].id,first._meta[receiptOf].id,row.key)
    assert.equal(bought(),expected)
    return first._meta[receiptOf]
  }

  const metadata = await (await unsigned('/.well-known/oauth-protected-resource/mcp')).json()
  assert.equal(metadata.bearer_max_lifetime_seconds,86400)

  // A company that chose a shorter wait still gets it.
  await policy(false,waiting('PT1H'))
  const short = await ask('short')
  assert.ok(Math.abs(Date.parse(short.expires_at)-short.asked-HOUR) < MINUTE)

  await policy(false,waiting('P30D'))
  const six = await ask('six'), day = await ask('day'), month = await ask('month'), late = await ask('late')
  for (const row of [six,day,month,late]) assert.ok(Math.abs(Date.parse(row.expires_at)-row.asked-30*DAY) < MINUTE,row.key)
  const rejected = await ask('rejected'), forbidden = await ask('forbidden')
  assert.equal((await decide(rejected,'reject')).state,'rejected')
  assert.equal((await decide(rejected)).state,'rejected')
  assert.equal((await poll('rejected'))._meta[failure].code,'approval_rejected')

  // Six minutes: the asking bearer and the policy envelope have expired. A late envelope is no decision.
  await at(6*MINUTE,{stale:true})
  assert.equal((await six.client('tools/list')).status,401)
  const unanswered = await post(six)
  assert.deepEqual([unanswered.status,(await unanswered.json()).code],[409,'policy_unavailable'])
  await renew()
  assert.equal((await get(six.id)).state,'pending')
  assert.equal((await poll('six'))._meta[failure].approval.id,six.id,'the same key under a later bearer is the same request')
  assert.equal(bought(),0)
  await once(six,1)
  const receipt = await receipts(six,1)

  // A revoked bearer, agent or consent ends its request at once, also after the bearer has expired.
  const retired = await ask('retired')
  const revokedConsent = await ask('consent')
  const revokedAgent = await ask('agent',undefined,'other-planner')
  await at(25*HOUR)
  await retired.client.retire()
  assert.deepEqual([(await get(retired.id)).state,(await get(retired.id)).code],['refused','approval_authority_lost'])
  assert.equal((await owner('/agents/api/agents/other-planner/revoke',{method:'POST',body:'{}'})).status,200)
  assert.equal((await decide(revokedAgent)).state,'refused')
  // Business never drops a revocation, so every later policy carries it.
  const gone = {agents:[],consents:[revokedConsent.client.consent]}
  await policy(false,waiting('P30D'),gone)
  assert.deepEqual(await state(revokedConsent),['refused','approval_authority_lost'])
  assert.equal(bought(),1)
  await once(day,2)
  await receipts(day,2)

  // A policy that now forbids the purchase stops it at the yes.
  await policy(false,blocked,gone)
  assert.deepEqual(await state(forbidden),['refused','policy_blocked'])
  assert.equal(bought(),2)
  await policy(false,waiting('P30D'),gone)
  assert.equal((await get(month.id)).state,'pending','a later policy that still asks leaves the request waiting')

  await at(29*DAY)
  assert.equal((await poll('month'))._meta[failure].approval.id,month.id)
  await once(month,3)
  await receipts(month,3)
  assert.equal((await poll('six'))._meta[receiptOf].id,receipt.id,'the one receipt stays with the key')
  assert.equal(bought(),3)

  await at(31*DAY)
  assert.equal((await get(late.id)).state,'expired')
  const expired = await post(late)
  assert.deepEqual([expired.status,(await expired.json()).code],[409,'approval_expired'])
  assert.equal((await poll('late'))._meta[failure].code,'approval_expired')
  assert.equal((await get(short.id)).state,'expired')
  assert.equal(bought(),3)

  // Pause, Stop and unpairing end what waits.
  const paused = await ask('paused')
  await policy(true,waiting('P30D'),gone)
  assert.deepEqual(await state(paused),['refused','approval_authority_lost'])
  await policy(false,waiting('P30D'),gone)
  const stopped = await ask('stopped')
  const stopSwitch = async value => {
    await (await database()).prepare('UPDATE bs_settings SET stopped=? WHERE singleton=1').bind(value).run()
    await restart()
  }
  await stopSwitch(1)
  assert.deepEqual(await state(stopped),['refused','sponsor_unavailable'])
  await stopSwitch(0)
  assert.equal((await decide(stopped)).state,'refused')
  const unpaired = await ask('unpaired')
  await stop()
  assert.equal((await decide(unpaired)).state,'refused')
  assert.equal(bought(),3)
}
