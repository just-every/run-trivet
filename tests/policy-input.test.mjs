import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { campaignWorker, policySnapshot } from './campaign-worker.mjs'
import { serveBrowser } from './hosted-browser.mjs'
import { proposal } from './paired.mjs'

const path = '/agents/api/policy'
const receipt = 'Rer-Adopted-Policy-Sha256'
const local = t => campaignWorker(t,undefined,undefined,false,{}, {local:true})
const wrap = source => '{"document":'+source+'}'
const save = (owner,source) => owner(path,{method:'PUT',body:wrap(source)})
const invalid = ['1e-400','1.0000000000000000001','8589934591.9999999','24,"amou\\u006et":25']
const exact = ['0','1','250e-1','8589934592']

function document(field,token) {
  const rule = {id:'limit',class:'money',seed:'trivet',do:'blocked',[field]:{amount:null,currency:'USD'}}
  return JSON.stringify({schema:'rer-agent-policy/1',catalogue:'rer-agent-classes/1',
    rules:[rule,{id:'default',class:'*',do:'blocked'}],spend:{none:true}},null,2).replace('"amount": null','"amount": '+token)
}

async function rejection(response,field) {
  assert.equal(response.status,400)
  assert.equal(response.headers.get(receipt),null)
  assert.deepEqual(await response.json(),{code:'policy_document_invalid',path:'$.rules[0].'+field+'.amount'})
}

test('raw owner saves reject lossy or duplicate limits without moving the saved revision',async t=>{
  const {owner,unsigned,database} = await local(t)
  const read = async () => (await owner(path)).json()
  const initial = document('max','9')
  assert.equal((await save(unsigned,initial)).status,401)
  assert.equal((await save(owner,initial)).status,200)
  let revision = (await read()).revision
  for (const field of ['max','max_per_day']) {
    const before = await policySnapshot(database)
    for (const token of invalid) {
      await rejection(await save(owner,document(field,token)),field)
      assert.ok(before===await policySnapshot(database))
    }
    for (const token of exact) {
      const source = document(field,token)
      assert.equal((await save(owner,source)).status,200)
      assert.deepEqual(await read(),{complete:true,revision:++revision,document:JSON.parse(source)})
      if (token==='250e-1') {
        assert.equal((await save(owner,document(field,'25'))).status,200)
        assert.equal((await read()).revision,revision)
      }
    }
  }
})

test('signed source must be exact even with a matching revision digest and a live approval',async t=>{
  const {owner,database,deliverSource,call,policy} = await campaignWorker(t)
  const head = async () => (await (await owner(path+'/head')).json()).head
  const saveDraft = key => call('budgets:write','budget.save',{proposal,idempotency_key:key})
  assert.ok((await saveDraft('saved')).id)
  assert.equal((await save(owner,document('max','9'))).status,409)
  for (const field of ['max','max_per_day']) {
    await policy(false,heldPolicy())
    assert.equal((await saveDraft(field)).code,'approval_required')
    const prior = await head()
    const before = await policySnapshot(database)
    for (const token of invalid) {
      const {response} = await deliverSource(document(field,token))
      await rejection(response,field)
      assert.deepEqual(await head(),prior)
      assert.ok(before===await policySnapshot(database))
    }
    const {response:duplicate} = await deliverSource(document(field,'25'),{duplicateWrapper:true})
    assert.equal(duplicate.status,400)
    assert.equal((await duplicate.json()).code,'policy_invalid')
    assert.equal(duplicate.headers.get(receipt),null)
    assert.ok(before===await policySnapshot(database))
    let seq = prior.seq
    for (const token of exact) {
      const source = document(field,token)
      const {response,digest} = await deliverSource(source)
      assert.equal(response.status,200)
      assert.equal(response.headers.get(receipt),digest)
      const current = await head()
      assert.equal(current.seq,++seq)
      assert.equal(current.policy_sha256,digest)
      const db = await database()
      const stored = JSON.parse(await db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'))
      assert.deepEqual(stored.document,JSON.parse(source))
    }
  }
})

test('built owner editor submits original UTF-8 to the Worker',async t=>{
  const {owner,origin} = await local(t)
  assert.equal((await save(owner,document('max','9'))).status,200)
  const bridge = await serveBrowser({origin,fetch:(url,init)=>{
    if (url==='agents' && init.method==='GET') return owner('/agents')
    if ('/'+url===path && init.method==='PUT' && init.headers.origin===origin) return owner(path,init)
    return new Response(null,{status:403})
  }})
  t.after(()=>bridge.close())
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page = await browser.newPage()
  await page.goto(bridge.origin+'/agents')
  await page.locator('[data-policy-editor] summary').click()
  for (const token of [...invalid,'250e-1']) {
    const source = document('max_per_day',token)
    await page.locator('#policy-document').fill(source)
    const received = page.waitForResponse(r=>r.url()===bridge.origin+path && r.request().method()==='PUT')
    await page.getByRole('button',{name:'Save policy document'}).click()
    const response = await received
    assert.deepEqual(response.request().postDataBuffer(),Buffer.from(wrap(source)))
    assert.equal(response.status(),token==='250e-1'?200:400)
  }
})
