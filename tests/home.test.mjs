import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { sitePreview } from '../node_modules/@runeditrun/rer/cli/site-preview.mjs'
import run from '../src/site/run.json' with { type: 'json' }
import { comparison, matchSales, measures } from '../src/trivet/close/evidence.ts'
import { choices } from '../src/trivet/model.ts'
import { submission } from '../src/trivet/period.ts'
import { reconcile } from '../src/trivet/store.ts'
import { month } from './month.mjs'

test('a visitor sees the figures the workspace shows and reaches local run instructions from either action', async t => {
  const site = await sitePreview('dist/site', { ports: [0] })
  t.after(() => site.close())
  const browser = await chromium.launch({ executablePath: process.env.CHROME })
  t.after(() => browser.close())
  const page = await browser.newPage()
  // The homepage's example, with a click on the sale that names no campaign.
  const input = submission({...month,evidenceCsv:month.evidenceCsv.replace('A6,D5,P3,,','A6,D5,P3,G6,')})
  const decision = { id:'example', report:reconcile(input) }
  // The page's decision is recorded days after the month ends, while late sales can still arrive.
  const early = reconcile(submission({...month,asOf:'2025-05-10'}))
  const workspace = await browser.newPage()
  await workspace.setContent(comparison(decision)+matchSales(decision,8))
  const shown = {}
  for (const line of await workspace.locator('table').first().locator('tbody tr').all()) {
    const cell = label => line.locator(`td[data-label="${label}"]`).innerText()
    shown[await line.locator('th').innerText()] = await Promise.all(
      ['Spend','Reported conversions','Qualified','Won','Net','Cost per lead'].map(cell))
  }
  assert.equal(shown['Free templates'][2],'—')

  for (const width of [1440,390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(site.url)
    assert.equal(await page.locator('footer a[href="https://justevery.com/"]').innerText(),'Part of JustEvery')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const receipts = page.locator('.receipt')
    assert.equal(await receipts.count(),Object.keys(shown).length)
    for (const [name,values] of Object.entries(shown)) {
      const receipt = receipts.filter({hasText:name})
      assert.deepEqual(await receipt.locator('dd').evaluateAll(cells=>cells.map(el=>el.innerText.trim().split(/\s+/)[0])),values)
    }
    const calls = await page.locator('.choice').evaluateAll(lines=>lines.map(el=>[el.firstChild.textContent,el.lastChild.textContent]))
    assert.deepEqual(calls.map(([,text])=>text.split(' · ')[0]),Object.keys(shown))
    for (const [choice] of calls) assert.ok(choices.includes(choice))
    assert.equal(await page.locator('.advice span').innerText(),early.recommendation)
    const share = await page.locator('.tie dl div').filter({hasText:'Of known cash'}).locator('dd').innerText()
    assert.ok(measures(decision.report).includes(`${share} of known net cash`))
    const reason = await page.locator('.tie mark').innerText()
    assert.ok((await workspace.locator('#source').innerText()).includes(reason))
    const line = await page.locator('.tape code').textContent()
    const actions = page.locator('a[href="/run"]')
    assert.equal(await actions.count(),2)
    for (const action of await actions.all()) {
      await action.click()
      assert.equal(page.url(),site.url+'/run')
      const command = await page.locator('pre code:visible').first().innerText()
      assert.ok(command.includes(new URL(run.repository).pathname.slice(1)))
      assert.equal(line,command)
      await page.goBack()
    }
    await page.locator('header a[href="/docs"]').press('Enter')
    await page.locator('article a[href="/docs/exports"]').click()
    await page.waitForURL(site.url+'/docs/exports')
    await page.reload()
    assert.ok((await page.locator('article pre').first().innerText()).includes(month.historyCsv.split('\n')[0]))
    // The guide's filled-in rows give the sale of the homepage and leave one row open.
    const {evidence} = reconcile(submission({...month,month:'2026-11',extracted:'2026-12-02',asOf:'2026-12-03',
      evidenceCsv:await page.locator('article pre').filter({hasText:'A1,D1,P1'}).innerText()}))
    assert.deepEqual(evidence.matches.filter(m=>m.campaign===null&&m.reason).map(m=>m.net),[180e6])
    assert.equal(evidence.matches.filter(m=>m.campaign!==null).reduce((sum,m)=>sum+m.net,0),80e6)
  }
})
