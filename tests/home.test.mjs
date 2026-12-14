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

  for (const [width, region] of [[1440, 'banner'], [390, 'main']]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(site.url)
    const table = page.getByRole('table')
    const name = await table.getByRole('rowheader').innerText()
    const campaign = campaigns.find(row => row.name === name)
    assert.ok(campaign)
    const values = await table.getByRole('cell').allInnerTexts()
    assert.deepEqual(values.map(value => value.trim().split(/\s+/).at(-1)),
      [campaign.conversions, campaign.qualified, campaign.won].map(String))

    await page.getByRole(region).locator('a[href="/run"]').click()
    assert.equal(page.url(), site.url + '/run')
    const command = await page.locator('pre code:visible').first().innerText()
    assert.ok(command.includes(new URL(run.repository).pathname.slice(1)))
  }
})
