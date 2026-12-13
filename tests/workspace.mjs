// Use the emitted production Worker and the installation's native signed owner
// claim. Route only this browser's synthetic origin to the isolated Worker.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { month } from './month.mjs'
import manifest from '../rer-setup.json' with {type:'json'}

const claim = manifest.steps.find(s => s.type === 'owner-claim')
const email = 'analyst@example.invalid'
const keys = await ownerKeys(process.cwd(), {}, {email,sub:'analyst'})
const hosted = await serveHosted(process.cwd(),{
  bindings:ownerBindings(keys,{claim,native:{},email}),
  outboundService:async () => { throw Error('Unexpected network request') },
})
let browser
try {
  const { origin } = hosted
  const { path,claimToken } = await ownerClaim({claim,hosted,keys,email})
  browser = await chromium.launch()
  const page = await browser.newPage()
  await page.route('**/*',async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    const headers = await request.allHeaders()
    delete headers['accept-encoding']
    const response = await hosted.fetch(url.pathname.slice(1)+url.search,{
      method:request.method(),headers,body:request.postDataBuffer() ?? undefined,
    })
    const returned = Object.fromEntries(response.headers)
    delete returned['content-encoding']
    delete returned['content-length']
    await route.fulfill({status:response.status,headers:returned,body:Buffer.from(await response.arrayBuffer())})
  })
  await page.goto(origin+'/app')
  assert.equal(new URL(page.url()).pathname,'/signin')
  const status = await page.evaluate(async ({path,claimToken}) => {
    const res = await fetch(path,{redirect:'manual',method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({token:claimToken,displayName:'Analyst',returnTo:'/app'})})
    return res.type
  },{path,claimToken})
  assert.equal(status,'opaqueredirect')
  await page.goto(origin+'/app')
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
  await page.locator('[href*="revise"]').click()
  await page.locator('[name=evidenceCsvText]').fill(month.evidenceCsv.replace('620,-20','620,-35'))
  await page.locator('form button').click()
  await page.waitForURL(url => url.searchParams.has('id') && !url.searchParams.has('revise') && url.href !== first)
  assert.ok((await page.locator('tbody').innerText()).includes('$785.00'))
  await page.goto(first)
  assert.ok((await page.locator('tbody').innerText()).includes('$800.00'))
  console.log('Signed owner, month close, mobile readback and independent revisions passed.')
} finally {
  await browser?.close()
  await hosted.close()
}
