// The owner of an installation without a Business and without mail lets their own agents in, in a browser on the
// emitted production Worker. Only the ad network is simulated.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import network from './ad-network.mjs'
import { serveBrowser } from './hosted-browser.mjs'

const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const campaign = name => ({key:name.toLowerCase(),name,currency:'USD',dailyBudgetMicros:20_000_000,capMicros:100_000_000,startDate:day(1),endDate:day(20),
  audience:{locations:['US'],languages:['en'],keywords:['garden design']},
  creative:{headline:'A garden plan in a week',body:'Send a photo and get a plan.',destination:'https://example.com/garden'}})

test('an owner without a Business and without mail lets two agents in, says yes, and stops one',async t => {
  const SETUP_TOKEN = randomBytes(24).toString('hex')
  let bought = 0
  const hosted = await serveHosted(process.cwd(),{
    // Without these two the host fills in a mail service that nobody chose.
    bindings:{SETUP_TOKEN,OWNER_EMAIL:'owner@example.com',MAIL_PROVIDER:'none',MAIL_FROM:'',TRIVET_AD_NETWORK:'http',TRIVET_AD_NETWORK_URL:'https://broker.invalid',TRIVET_AD_NETWORK_TOKEN:crypto.randomUUID()},
    async outboundService(request) {
      assert.equal(new URL(request.url).origin,'https://broker.invalid')
      if (request.method === 'POST' && new URL(request.url).pathname === '/campaigns') bought++
      const answer = await network.fetch(request)
      return new Response(await answer.text(),{status:answer.status})
    },
  })
  let bridge, browser
  t.after(async () => { await browser?.close(); await bridge?.close(); await hosted.close() })
  bridge = await serveBrowser(hosted)
  const {origin} = bridge
  browser = await chromium.launch()
  const page = await browser.newPage()

  // Set up as the installer does on this computer: with the setup token, no link by mail and no Business.
  const claimed = await page.request.post(origin+'/auth/bootstrap',{maxRedirects:0,headers:{origin},data:{token:SETUP_TOKEN,displayName:'Lee',returnTo:'/app'}})
  assert.equal(claimed.status(),303)
  await page.goto(origin+'/app')
  const finish = page.getByRole('button',{name:'Finish setup'})
  if (await finish.count()) { await finish.click(); await page.waitForURL(url => url.pathname !== '/setup'); await page.goto(origin+'/app') }

  // The first page says where an agent comes in.
  await page.getByRole('link',{name:'Let your own agent in'}).click()
  assert.equal(new URL(page.url()).pathname,'/agents/keys')
  const guest = await browser.newContext()
  const outside = await guest.newPage()
  await outside.goto(origin+'/agents/keys')
  assert.equal(await outside.locator('#key-name').count(),0)
  assert.match(await outside.locator('main').innerText(),/Sign in to see agent work/)
  await guest.close()

  async function make(name,access) {
    await page.goto(origin+'/agents/keys')
    await page.locator('#key-name').fill(name)
    await page.locator('input[name=access][value='+access+']').check()
    await page.getByRole('button',{name:'Make key'}).click()
    await page.locator('#made-title').waitFor()
    const [address,token,claude,codex] = await Promise.all(['address','token','claude-code','codex'].map(id => page.locator('#key-'+id).innerText()))
    assert.equal(address,hosted.origin+'/mcp')
    assert.ok(claude.includes(address) && !claude.includes(token))
    assert.ok(codex.includes(address) && codex.includes(token))
    await page.locator('[data-own-key-done]').click()
    await page.locator('#key-name').waitFor()
    // It is shown once, and the page lists the agent.
    const list = await page.locator('main').innerText()
    assert.ok(list.includes(name) && !list.includes(token))
    return token
  }
  const look = await make('Reader','look'), work = await make('Buyer','work')

  // An MCP client: the handshake, then calls with the key as its bearer.
  let n = 0
  async function post(token,method,params) {
    const response = await fetch(origin+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:++n,method,params})})
    return {status:response.status,...await response.json()}
  }
  async function call(token,name,args={}) {
    const {status,result,error} = await post(token,'tools/call',{name:'trivet.'+name,arguments:args})
    return {status,...error?.data,...result?._meta?.['com.runeditrun/error'],result:result?.structuredContent}
  }
  for (const token of [look,work]) {
    const {result} = await post(token,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})
    assert.ok(result.serverInfo && result.capabilities.tools)
  }
  const tools = async token => (await post(token,'tools/list')).result.tools
  const [reading,working] = [await tools(look),await tools(work)]
  assert.ok(reading.length && reading.every(tool => tool.annotations.readOnlyHint))
  const names = working.map(tool => tool.name)
  assert.ok(['trivet.campaign.apply','trivet.budget.save','trivet.results.read'].every(name => names.includes(name)))
  // Deleting customers, saving a monthly decision and reaching Google need more than a key.
  assert.ok(!names.some(name => /person\.delete|decision\.record|history\.import|google_(pause|state|inventory)/.test(name)))

  // Look reads and never changes anything.
  assert.deepEqual((await call(look,'campaign.read')).result.campaigns,[])
  const buy = {op:'create',launch:true,campaign:campaign('Garden'),idempotency_key:'garden'}
  assert.equal((await call(look,'campaign.apply',buy)).code,'insufficient_scope')
  assert.equal((await call(look,'budget.save',{proposal:{},idempotency_key:'no'})).code,'insufficient_scope')
  assert.equal(bought,0)

  // Work saves a draft at once. Money waits for the owner's yes in the browser.
  const draft = {month:day(40).slice(0,7),newSpendMicros:50_000_000,currency:'USD',rationale:'One small test.',revisit:day(30)}
  assert.ok((await call(work,'budget.save',{proposal:draft,idempotency_key:'draft'})).result.id)
  const asked = await call(work,'campaign.apply',buy)
  assert.deepEqual([asked.code,bought],['approval_required',0])
  await page.goto(origin+'/agents')
  await page.locator('a[href*="/agents/approvals/'+asked.approval.id+'"]').first().click()
  assert.match(await page.locator('main').innerText(),/Buyer/)
  const answer = page.waitForResponse(response => response.url().endsWith('/approve'))
  await page.locator('[data-approval-action="approve"]').first().click()
  assert.equal((await answer).status(),200)
  assert.equal(bought,1)
  const receipt = await call(work,'campaign.apply',buy)
  assert.deepEqual([receipt.result.state,receipt.result.campaign.name,bought],['applied','Garden',1])
  assert.equal((await call(look,'campaign.read')).result.campaigns.length,1)
  // A key cannot say yes for its owner.
  assert.equal((await fetch(origin+'/agents/api/approvals/'+asked.approval.id,{headers:{authorization:'Bearer '+work}})).status,403)

  // Stop one key: it is refused from now on, and the other goes on.
  await page.goto(origin+'/agents/keys')
  await page.getByRole('button',{name:'Stop Reader'}).click()
  await page.waitForFunction(() => !document.querySelector('[aria-label="Stop Reader"]'))
  assert.equal((await call(look,'campaign.read')).status,401)
  assert.equal((await call(work,'campaign.read')).result.campaigns.length,1)

  // Pause holds the other one until the owner lets agents go on.
  const pause = async (words,then) => {
    await page.goto(origin+'/agents')
    const saved = page.waitForResponse(response => response.url().endsWith('/agents/api/pause'))
    await page.getByRole('button',{name:words}).click()
    assert.equal((await saved).status(),200)
    // The page loads itself again after the press and then offers the opposite.
    await page.getByRole('button',{name:then}).waitFor()
  }
  await pause('Pause agents','Resume agents')
  assert.equal((await call(work,'campaign.read')).code,'agents_paused')
  await pause('Resume agents','Pause agents')
  assert.equal((await call(work,'campaign.read')).result.campaigns.length,1)

  for (const token of ['rerk_'+randomBytes(32).toString('hex'),'rerk_made-up',work.slice(0,-1)])
    assert.equal((await call(token,'campaign.read')).status,401)
})
