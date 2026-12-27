// Use the emitted production Worker and the installation's native signed owner
// claim. The loopback endpoint forwards to the Worker's declared origin.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { serveBrowser } from './hosted-browser.mjs'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { paired, person, proposal } from './paired.mjs'
import { month } from './month.mjs'
import manifest from '../rer-setup.json' with {type:'json'}

const claim = manifest.steps.find(s => s.type === 'owner-claim')
const {email} = person
const keys = await ownerKeys(process.cwd(), {}, person)
const hosted = await serveHosted(process.cwd(),{
  bindings:ownerBindings(keys,{claim,native:{},email}),
  outboundService:async () => { throw Error('Unexpected network request') },
})
let browser, bridge
try {
  bridge = await serveBrowser(hosted)
  const { origin } = bridge
  const { path,claimToken } = await ownerClaim({claim,hosted,keys,email})
  browser = await chromium.launch()
  const owner = await browser.newContext()
  const page = await owner.newPage()
  await page.goto(origin+'/app')
  assert.equal(new URL(page.url()).pathname,'/signin')
  const response = await page.request.post(origin+path,{
    maxRedirects:0,headers:{origin},
    data:{token:claimToken,displayName:'Analyst',returnTo:'/app'},
  })
  assert.equal(response.status(),303, response.ok() ? undefined : 'Signed claim status ' + response.status() + ' ' + (await response.json().catch(() => ({}))).error)
  await page.goto(origin+response.headers().location)
  assert.equal(new URL(page.url()).pathname,'/app')
  const agent = paired(async req=>hosted.fetch(new URL(req.url).pathname.slice(1),{
    method:req.method,headers:Object.fromEntries(req.headers),body:await req.text(),
  }),hosted.origin,keys)
  await agent.bind()
  await agent.policy()
  const draft = await agent.call('budgets:write','budget.save',{proposal,idempotency_key:crypto.randomUUID()})
  assert.ok(draft.id)
  const replacement = {...proposal,currency:'USD',newSpendMicros:310000000,rationale:'The service team has confirmed capacity.'}
  const revised = await agent.call('budgets:write','budget.save',{proposal:replacement,previousId:draft.id,idempotency_key:crypto.randomUUID()})
  const guest = await browser.newPage()
  await guest.goto(origin+'/app?budget='+draft.id)
  assert.equal(new URL(guest.url()).pathname,'/signin')
  await guest.close()
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:920})
    await page.goto(origin+'/app')
    await page.locator('a[href="/app?budgets"]').click()
    await page.locator('a[href="/app?budget='+draft.id+'"]').click()
    await page.reload()
    assert.ok((await page.locator('main').innerText()).includes(proposal.rationale))
    await page.locator('a[href="/app?budget='+revised.id+'"]').press('Enter')
    assert.ok((await page.locator('main').innerText()).includes(replacement.rationale))
    await page.locator('a[href="/app?budget='+draft.id+'"]').click()
    assert.ok((await page.locator('main').innerText()).includes(proposal.rationale))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto(origin+'/app?new')
  await page.setViewportSize({width:1440,height:940})
  for (const [key,value] of Object.entries(month)) {
    const name = key.endsWith('Csv') ? key+'Text' : key === 'controlMicros' ? 'control' : key
    const field = page.locator('[name="'+name+'"]')
    if (key.endsWith('Csv')) await field.locator('..').locator('summary').click()
    await field.fill(String(key === 'controlMicros' ? value/1e6 : value))
  }
  await page.locator('form button').click()
  await page.waitForURL(/\/app\?id=[0-9a-f]{64}$/)
  const first = page.url()
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:920})
    await page.reload()
    const cells = await page.locator('tbody tr').filter({hasText:'Payroll integrations'}).locator('td').allTextContents()
    assert.deepEqual([cells[0],cells[2],cells[3],cells[6],cells[7]],['$500.00','5','$100.00','$800.00','1.60×'])
    assert.ok((await page.locator('main').innerText()).includes('$180.00'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const returning = await owner.newPage()
  await returning.setViewportSize({width:390,height:844})
  await returning.goto(first)
  await returning.getByRole('link',{name:'Edit decision'}).click()
  const editLink = returning.url()
  await returning.locator('[name=choice0][value=Retain]').check()
  await returning.locator('[name=choice1][value=Pause]').check()
  await returning.fill('[name=reasons]','The first comparison shows $800.')
  await page.locator('a[href$="revise"]').click()
  await page.locator('[name=evidenceCsvText]').fill(month.evidenceCsv.replace('620,-20','620,-35'))
  await page.locator('form button').click()
  await page.waitForURL(url => url.searchParams.has('id') && !url.searchParams.has('revise') && url.href !== first)
  assert.ok((await page.locator('tbody').innerText()).includes('$785.00'))
  const revision = page.url()
  const [conflict] = await Promise.all([
    returning.waitForResponse(response => response.url().endsWith('action=decision')),
    returning.locator('button[form=decision]').click(),
  ])
  assert.equal(conflict.status(),409)
  assert.match(await returning.getByRole('alert').innerText(),/Nothing was saved/)
  await returning.getByRole('link',{name:'Open current comparison'}).click()
  assert.equal(returning.url(),revision)
  assert.match(await returning.locator('tbody').innerText(),/\$785\.00/)
  assert.equal(await returning.locator('.calls').count(),0)
  await returning.goto(editLink)
  assert.ok(await returning.getByRole('link',{name:'Open current comparison'}).evaluate(link => {
    const {top,bottom} = link.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  }))
  await returning.close()
  await page.locator('a[href$="revise"]').click()
  await page.locator('[name=evidenceCsvText]').fill(month.evidenceCsv)
  await page.locator('form button').click()
  await page.waitForURL(url => url.searchParams.has('id') && !url.searchParams.has('revise') && url.href !== revision)
  const restored = page.url()
  assert.notEqual(restored,first)
  await page.goto(origin+'/app')
  assert.ok((await page.locator('tbody').innerText()).includes('$800.00'))
  assert.equal(await page.locator('aside a[href^="/app?id="]').first().getAttribute('href'),new URL(restored).pathname+new URL(restored).search)
  await page.goto(revision)
  assert.ok((await page.locator('tbody').innerText()).includes('$785.00'))
  await page.goto(first)
  assert.ok((await page.locator('tbody').innerText()).includes('$800.00'))
  assert.equal(await page.locator('h1').innerText(),'Earlier comparison')
  assert.match(await page.locator('aside a[href^="/app?id="]').first().innerText(),/Current/)
  assert.match(await page.locator('aside a[aria-current=page]').innerText(),/Replaced by a newer version/)
  assert.equal(await page.locator('a[href*="edit"],a[href*="revise"],form[action*="remove"]').count(),0)
  await page.getByRole('link',{name:'Open current comparison'}).click()
  assert.equal(page.url(),restored)
  assert.match(await page.locator('.switcher summary').innerText(),/Current/)
  await page.locator('a[href*="edit"]').click()
  await page.locator('[name=choice0][value=Retain]').check()
  await page.locator('[name=choice1][value=Pause]').check()
  const reasons = 'Hold the test until the unmatched receipt clears.'
  await page.fill('[name=reasons]',reasons)
  await page.fill('[name=revisit]','2025-09-15')
  await page.locator('button[form=decision]').click()
  await page.waitForURL(url=>url.searchParams.has('id') && !url.searchParams.has('edit') && url.href!==first)
  await page.reload()
  assert.deepEqual(await page.locator('.calls dd').allTextContents(),['Retain','Pause'])
  assert.equal(await page.locator('.reason').innerText(),reasons)
  const [download] = await Promise.all([page.waitForEvent('download'),page.locator('a[href*="csv"]').click()])
  const data = await readFile(await download.path(),'utf8')
  for (const value of ['Retain','Pause',reasons,'2025-09-15']) assert.ok(data.includes(value))
  await page.goto(first)
  assert.equal(await page.locator('.calls').count(),0)
  console.log('Signed owner, month close, mobile readback and independent revisions passed.')
} finally {
  await browser?.close()
  await bridge?.close()
  await hosted.close()
}
