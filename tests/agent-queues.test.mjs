import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { campaignWorker } from './campaign-worker.mjs'
import { proposal } from './paired.mjs'

const queues = ['approvals','reviews']

test('a named member can reach and decide older work across two invisible windows per queue',async t=>{
  const {database,operator,owner,unsigned,call,rpc,policy,restart} = await campaignWorker(t)
  const discover = async scope => (await rpc(scope,'tools/list')).tools.map(tool=>tool.name)
  assert.deepEqual(await discover('planning:read'),['trivet.operations.plan'])
  assert.deepEqual(await discover('budgets:write'),['trivet.budget.save'])
  assert.equal((await call('planning:read','budget.save',{proposal,idempotency_key:'denied'})).code,'insufficient_scope')

  const db = await database()
  const email = 'reviewer@example.invalid'
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reviewer',?,'Reviewer','member','active',1)").bind(email).run()
  await db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'reviewer',0,'active','assigned','member')").bind(email).run()
  const read = await operator('reviewer')
  const document = heldPolicy()
  document.rules[0].approver = document.reviewers = ['person:assigned']
  await policy(false,document)
  const hold = async key => {
    const result = await call('budgets:write','budget.save',{proposal,idempotency_key:key})
    assert.equal(result.code,'approval_required')
    return result.approval.id
  }
  const draft = await hold('older')
  const changed = await hold('changed')
  const openReview = async () => {
    const snapshot = await rpc('decisions:read','tools/call',{name:'trivet.workspace.snapshot',arguments:{}})
    assert.equal(snapshot.structuredContent.comparisons,0)
    return snapshot._meta['com.runeditrun/review'].id
  }
  const review = await openReview()
  const expected = {approvals:[changed,draft],reviews:[review]}

  // Keep the real decisions below 400 newer rows of distinct other agents, assigned to distinct other people.
  for (const queue of queues) {
    const refs = queue==='approvals' ? 'approvers' : 'reviewers'
    const {meta} = await db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<400)
      INSERT INTO agent_door_${queue}(id,state,saved)
      SELECT 'hidden-'||n,state,json_set(saved,'$.${refs}',json_array('person:other-'||n),'$.principal.agent.id','other-'||n,'$.summary.target.name','hidden-work')
      FROM agent_door_${queue},seq WHERE id=?`).bind(expected[queue][0]).run()
    assert.equal(meta.changes,400)
  }

  const dashboard = async path => {
    const response = await read(path)
    assert.equal(response.status,200)
    const html = await response.text()
    assert.doesNotMatch(html,/hidden-|other-|Nothing is waiting for you/)
    return html
  }
  const follow = async (html,label,positions) => {
    const href = new RegExp(`href="(/agents[^"]*)">${label}</a>`).exec(html)?.[1]
    assert.ok(href,label)
    const path = href.replaceAll('&amp;','&').split('#')[0]
    assert.deepEqual(Object.fromEntries(new URLSearchParams(path.split('?')[1])),positions)
    return dashboard(path)
  }
  const ids = (html,kind) => Array.from(html.matchAll(new RegExp(`data-${kind}-id="([^"]+)"`,'g')),m=>m[1])
  const paths = {approvals:'/agents/api/approvals',reviews:'/agents/api/reviews'}
  const positions = {}
  let newerDraft, newerReview
  let page = await dashboard('/agents')
  assert.doesNotMatch(page,/data-(approval|review)-id=/)
  for (const window of [1,2]) {
    for (const queue of queues) {
      const response = await read(paths[queue])
      assert.equal(response.status,200)
      assert.deepEqual(await response.json(),{[queue]:[]})
      const link = response.headers.get('link')
      const match = /^<(\/agents\/api\/(approvals|reviews)\?after=([1-9]\d*))>; rel="next"$/.exec(link)
      assert.ok(match,queue+' continuation')
      assert.equal(match[2],queue)
      paths[queue] = match[1]
      assert.equal((await unsigned(paths[queue])).status,401)
      positions[queue+'After'] = match[3]
      page = await follow(page,'Older '+queue,positions)
      if (window===1) assert.doesNotMatch(page,/data-(approval|review)-id=/)
    }
    if (window===1) {
      // New arrivals must stay above both saved cursors, even across a restart.
      newerDraft = await hold('newer')
      newerReview = await openReview()
      await restart()
    }
  }
  assert.doesNotMatch(page,/>Older (approvals|reviews)</)
  assert.deepEqual(ids(page,'approval'),expected.approvals)
  assert.deepEqual(ids(page,'review'),expected.reviews)
  assert.ok(page.includes(`href="/agents/approvals/${draft}"`))
  assert.ok(page.includes(`action="/agents/api/reviews/${review}/reviewed"`))
  const first = await follow(page,'Newest approvals',{reviewsAfter:positions.reviewsAfter})
  assert.deepEqual(ids(first,'review'),expected.reviews)
  assert.deepEqual(ids(first,'approval'),[newerDraft])
  const other = await follow(page,'Newest reviews',{approvalsAfter:positions.approvalsAfter})
  assert.deepEqual(ids(other,'approval'),expected.approvals)
  assert.deepEqual(ids(other,'review'),[newerReview])

  const last = async queue => {
    const response = await read(paths[queue])
    assert.equal(response.status,200)
    assert.equal(response.headers.get('link'),null)
    const body = await response.json()
    assert.deepEqual(Object.keys(body),[queue])
    assert.doesNotMatch(JSON.stringify(body),/hidden-|other-/)
    return body[queue]
  }
  for (const queue of queues) {
    assert.deepEqual((await last(queue)).map(item=>item.id),expected[queue])
    assert.equal((await read(paths[queue]+'&after=1')).status,400)
    assert.equal((await read('/agents?'+queue+'After=0')).status,400)
  }

  const post = (path,body={},client=read) => client(path,{method:'POST',body:JSON.stringify(body)})
  const approvalPath = '/agents/api/approvals/'+draft
  const mark = '/agents/api/reviews/'+review+'/reviewed'
  const [pending,original] = await last('approvals')
  const choice = ({revision,summary_sha256}) => ({revision,summary_sha256})
  const evidence = choice(original)
  const detail = await (await read('/agents/approvals/'+draft)).text()
  assert.ok(detail.includes('Rationale: &quot;Confirm parts availability &amp; service capacity'))
  assert.ok(detail.includes(`action="${approvalPath}/approve"`))
  assert.ok(detail.includes(`name="revision" value="${evidence.revision}"`))
  assert.ok(detail.includes(`name="summary_sha256" value="${evidence.summary_sha256}"`))
  const approve = (body=evidence,client=read) => post(approvalPath+'/approve',body,client)
  assert.equal((await read('/agents/api/approvals/hidden-1')).status,403)
  assert.equal((await post('/agents/api/reviews/hidden-1/reviewed')).status,403)
  assert.equal((await approve(evidence,owner)).status,403)
  assert.equal((await approve({...evidence,revision:0})).status,409)
  assert.equal((await approve({...evidence,summary_sha256:'mismatch'})).status,409)

  // A saved link or form must never preserve withdrawn authority.
  const noAccess = async () => {
    for (const queue of queues) assert.deepEqual(await last(queue),[])
    const html = await dashboard('/agents?'+new URLSearchParams(positions))
    assert.doesNotMatch(html,/data-(approval|review)-id=/)
    assert.equal((await approve()).status,403)
    assert.equal((await post(mark)).status,403)
  }
  const store = await database()
  await store.prepare("UPDATE bs_team SET business_id='reassigned' WHERE operator_id='reviewer'").run()
  await noAccess()
  await store.prepare("UPDATE bs_team SET business_id='assigned' WHERE operator_id='reviewer'").run()
  assert.deepEqual(await last('approvals'),[pending,original])
  const {approval} = await (await approve()).json()
  assert.equal(approval.state,'executed')
  assert.equal(approval.decision_id,original.decision_id)
  assert.deepEqual(approval.approvals.map(a=>a.person),['reviewer'])
  assert.deepEqual((await (await approve()).json()).approval,approval)
  // A revision that only asks for less would run this yes. One that names another approver does not.
  const reassigned = heldPolicy()
  reassigned.rules[0].approver = reassigned.reviewers = ['role:owner']
  await policy(false,reassigned)
  const stale = await post('/agents/api/approvals/'+changed+'/approve',choice(pending))
  assert.equal((await stale.json()).approval.code,'approval_evidence_changed')
  await policy()

  // Stop closes even the unseen newer hold. Resume cannot revive its saved form.
  const detailPath = '/agents/api/approvals/'+newerDraft
  const newer = (await (await read(detailPath)).json()).approval
  assert.equal(newer.state,'pending')
  await store.prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
  await restart()
  await noAccess()

  const resumed = await database()
  await resumed.prepare('UPDATE bs_settings SET stopped=0 WHERE singleton=1').run()
  const closed = {...newer,state:'refused',code:'sponsor_unavailable'}
  assert.deepEqual((await (await read(detailPath)).json()).approval,closed)
  assert.deepEqual((await (await post(detailPath+'/approve',choice(newer))).json()).approval,closed)
  assert.deepEqual((await (await approve()).json()).approval,approval)
  const {review:marked} = await (await post(mark)).json()
  assert.deepEqual([marked.id,marked.state,marked.marked_by],[review,'reviewed','reviewer'])

  assert.equal(marked.version,1)
  await restart()
  assert.deepEqual((await last('approvals')).map(a=>[a.id,a.state]),[[changed,'refused'],[draft,'executed']])
  assert.deepEqual(await last('reviews'),[marked])
  const saved = await call('budgets:read','budget.read',{saveKey:'older'})
  assert.deepEqual(saved.proposal,proposal)
  assert.equal((await call('budgets:read','budget.read',{saveKey:'changed'})).committed,false)
  const retained = await database()
  assert.equal(await retained.prepare('SELECT count(*) AS total FROM trivet_budget_drafts').first('total'),1)
})
