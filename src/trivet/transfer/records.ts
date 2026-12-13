import type { Outcomes } from '../model.ts'
import type { Read } from './validate.ts'
import {
  count, currency, day, https, id, invalid, label, list, literal, micros, month,
  nullable, object, sha256, shape, timestamp,
} from './validate.ts'

const account = shape({
  id, nativeId: id, provider: literal('google', 'microsoft', 'meta'),
  holder: label, billingOwner: label, managerIds: list(id), conversionActionIds: list(id),
})
const campaign = shape({
  id, accountId: id, nativeId: id, name: label,
  assets: list(shape({ creativeId: id, pageId: id })),
})
const asset = shape({
  id, accountId: id, kind: literal('creative', 'page'), revision: label, reference: https,
})
const rule = shape({
  id, accountId: id, name: label, source: label,
  status: literal('active', 'inactive', 'unknown'),
  classification: literal('executable', 'described-only', 'missing'),
})
const change = shape({
  id, campaignId: id, actor: label, occurredAt: timestamp, summary: label,
  source: label, verifiedAt: nullable(timestamp),
})
const externalCase = shape({
  id, campaignId: id, providerUrl: https, status: label, updatedOn: day,
})
const commitment = shape({
  id, campaignId: id, owner: label, nextAction: label, dueOn: day,
  status: literal('open', 'closed'), currency, amountMicros: count,
})
export const scope = shape({
  accountId: id, kind: literal('account', 'campaign', 'asset'),
  resourceId: id, principal: label, right: id,
})
const permission = shape({ scope, source: https, observedAt: timestamp })
export const request = shape({
  id, workId: id, scope, administrator: label, providerUrl: https,
  reason: label, requestedBy: label, requestedAt: timestamp,
})
export const readback = shape({
  scope, observedBy: label, observedAt: timestamp, source: https,
  effective: literal('granted', 'missing'),
  grantedBy: nullable(label), grantedAt: nullable(timestamp),
})
const dependency = shape({ request, readback: nullable(readback) })
const outcomes: Read<Outcomes> = shape({ qualified: count, won: count, booked: count, net: micros })
const total = shape({
  campaignId: id, month, currency, spendMicros: count, outcomes,
})

export const evidenceFields = {
  id, accountId: id, source: literal('optmyzr', 'opteo', 'adalysis', 'agency'),
  filename: label, dated: day,
}
export const reportRow = shape({ campaignId: id, month, currency, spendMicros: count })
export const changelogRow = shape({
  campaignId: id, changeId: id, occurredOn: day, actor: label, summary: label,
})
const document = shape({
  ...evidenceFields, kind: literal('document'), reference: https, sha256,
})
const report = shape({ ...evidenceFields, kind: literal('report'), rows: list(reportRow) })
const changelog = shape({ ...evidenceFields, kind: literal('changelog'), rows: list(changelogRow) })

export function evidence(value: unknown, field: string) {
  switch (object(value, field).kind) {
    case 'document': return document(value, field)
    case 'report': {
      const item = report(value, field)
      return item.source !== 'opteo' && item.rows.length ? item : invalid(field)
    }
    case 'changelog': {
      const item = changelog(value, field)
      return item.source === 'opteo' && item.rows.length ? item : invalid(field)
    }
    default: return invalid(field)
  }
}

export const state = shape({
  accounts: list(account), campaigns: list(campaign), assets: list(asset), rules: list(rule),
  totals: list(total), changes: list(change), cases: list(externalCase), work: list(commitment),
  permissions: list(permission), dependencies: list(dependency), evidence: list(evidence),
})
