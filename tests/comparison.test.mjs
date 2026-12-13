import { test } from 'node:test'
import assert from 'node:assert/strict'
import { month } from './month.mjs'
import { submission } from '../src/trivet/period.ts'
import { reconcile } from '../src/trivet/store.ts'
import { exportComparison } from '../src/trivet/decision.ts'

test('a closed period reconciles two campaigns, shared invoice, late refund and unresolved cash', () => {
  const report = reconcile(submission(month))
  assert.equal(report.history.variance,0)
  assert.equal(report.history.spend,725000000)
  assert.equal(report.unmatchedSpend,225000000)
  const paid = report.campaigns.find(c => c.campaign === '321')
  assert.deepEqual([paid.qualified,paid.won,paid.net,paid.costPerQualified,paid.returnOnSpend],[5,2,800000000,100000000,1.6])
  assert.equal(report.evidence.unresolved[0].totals.net,180000000)
  assert.ok(report.recommendation && report.reasons.length)
  assert.ok(exportComparison({id:'d',recorded:'2025-08-02',actor:'Analyst',report}).includes('Payroll integrations'))
  const revision = reconcile(submission({...month,evidenceCsv:month.evidenceCsv.replace('620,-20','620,-35')}))
  assert.equal(revision.campaigns.find(c=>c.campaign==='321').net,785000000)
  assert.equal(paid.net,800000000)
})
