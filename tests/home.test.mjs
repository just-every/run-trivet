import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { sitePreview } from '../node_modules/@runeditrun/rer/cli/site-preview.mjs'
import run from '../src/site/run.json' with { type: 'json' }
import { submission } from '../src/trivet/period.ts'
import { reconcile } from '../src/trivet/store.ts'
import { month } from './month.mjs'

test('a visitor can compare campaign outcomes and reach local run instructions from either action', async t => {
  const site = await sitePreview('dist/site', { ports: [0] })
  t.after(() => site.close())
  const browser = await chromium.launch({ executablePath: process.env.CHROME })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const { campaigns } = reconcile(submission(month))

  for (const width of [1440,390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(site.url)
    assert.equal(await page.locator('footer a[href="https://justevery.com/"]').innerText(),'Part of JustEvery')
    const receipts = page.locator('.receipt')
    assert.equal(await receipts.count(),campaigns.length)
    for (const campaign of campaigns) {
      const receipt = receipts.filter({hasText:campaign.name})
      const values = await receipt.locator('dd').evaluateAll(cells=>cells.map(el=>el.innerText.trim().split(/\s+/)[0]))
      const dollars = micros=>new Intl.NumberFormat('en-US',{style:'currency',currency:month.currency}).format(micros/1e6)
      assert.deepEqual(values.slice(0,5),
        [dollars(campaign.cost),String(campaign.conversions),String(campaign.qualified),String(campaign.won),dollars(campaign.net)])
    }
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
  }
})
