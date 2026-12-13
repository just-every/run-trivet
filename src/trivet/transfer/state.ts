import { state } from './records.ts'
import type { readback, request } from './records.ts'
import { invalid } from './validate.ts'

export type State = ReturnType<typeof state>
type Request = ReturnType<typeof request>
type Readback = ReturnType<typeof readback>

function unique<T>(items: T[], key: (item: T) => string, field: string) {
  const index = new Map<string, T>()
  for (const item of items) {
    const name = key(item)
    if (index.has(name)) invalid(field)
    index.set(name, item)
  }
  return index
}

function get<T>(index: Map<string, T>, key: string, field: string): T {
  return index.get(key) ?? invalid(field)
}

export function verify(request: Request, readback: Readback) {
  if (JSON.stringify(readback.scope) !== JSON.stringify(request.scope) ||
      readback.observedAt <= request.requestedAt) invalid('readback.scope or observedAt')
  if (readback.effective === 'granted') {
    if (readback.grantedBy !== request.administrator || !readback.grantedAt ||
        readback.grantedAt < request.requestedAt || readback.grantedAt > readback.observedAt) {
      invalid('readback grant')
    }
  } else if (readback.grantedBy !== null || readback.grantedAt !== null) invalid('readback grant')
}

export function validate(value: unknown, field: string): State {
  const data = state(value, field)
  const accounts = unique(data.accounts, item => item.id, 'accounts.id')
  const campaigns = unique(data.campaigns, item => item.id, 'campaigns.id')
  const assets = unique(data.assets, item => item.id, 'assets.id')
  const work = unique(data.work, item => item.id, 'work.id')
  unique(data.accounts, item => JSON.stringify([item.provider, item.nativeId]), 'accounts.nativeId')
  unique(data.campaigns, item => JSON.stringify([item.accountId, item.nativeId]), 'campaigns.nativeId')
  unique(data.totals, item => JSON.stringify([item.campaignId, item.month, item.currency]), 'totals')
  unique(data.rules, item => item.id, 'rules.id')
  unique(data.changes, item => item.id, 'changes.id')
  unique(data.cases, item => item.id, 'cases.id')
  unique(data.dependencies, item => item.request.id, 'dependencies.id')
  unique(data.evidence, item => item.id, 'evidence.id')
  unique(data.permissions, item => JSON.stringify(item.scope), 'permissions.scope')

  for (const account of data.accounts) {
    if (new Set(account.managerIds).size !== account.managerIds.length ||
        new Set(account.conversionActionIds).size !== account.conversionActionIds.length) {
      invalid('account managers or conversion actions')
    }
  }
  for (const item of [...data.rules, ...data.assets, ...data.campaigns, ...data.evidence]) {
    get(accounts, item.accountId, 'accountId')
  }
  for (const item of [...data.totals, ...data.changes, ...data.cases, ...data.work]) {
    get(campaigns, item.campaignId, 'campaignId')
  }
  for (const campaign of data.campaigns) {
    unique(campaign.assets, item => JSON.stringify(item), 'campaign.assets')
    for (const binding of campaign.assets) {
      const creative = get(assets, binding.creativeId, 'creativeId')
      const page = get(assets, binding.pageId, 'pageId')
      if (creative.kind !== 'creative' || page.kind !== 'page' ||
          creative.accountId !== campaign.accountId || page.accountId !== campaign.accountId) {
        invalid('campaign.assets')
      }
    }
  }
  for (const change of data.changes) {
    if (change.verifiedAt !== null && change.verifiedAt < change.occurredAt) invalid('change.verifiedAt')
  }
  for (const item of data.evidence) {
    if (item.kind === 'document') continue
    for (const row of item.rows) {
      if (get(campaigns, row.campaignId, 'evidence.campaignId').accountId !== item.accountId) {
        invalid('evidence.campaignId')
      }
    }
    if (item.kind === 'report') {
      unique(item.rows, row => JSON.stringify([row.campaignId, row.month, row.currency]), 'report.rows')
    } else {
      unique(item.rows, row => JSON.stringify([row.campaignId, row.changeId]), 'changelog.rows')
    }
  }
  for (const { scope } of [...data.permissions, ...data.dependencies.map(item => item.request)]) {
    get(accounts, scope.accountId, 'scope.accountId')
    const targetAccount = scope.kind === 'account' ? scope.resourceId :
      scope.kind === 'campaign' ? get(campaigns, scope.resourceId, 'scope.resourceId').accountId :
        get(assets, scope.resourceId, 'scope.resourceId').accountId
    if (targetAccount !== scope.accountId) invalid('scope.resourceId')
  }
  for (const { request, readback } of data.dependencies) {
    const { scope } = request
    const item = get(work, request.workId, 'dependency.workId')
    const campaign = get(campaigns, item.campaignId, 'work.campaignId')
    if (scope.accountId !== campaign.accountId ||
        (scope.kind === 'campaign' && scope.resourceId !== campaign.id) ||
        (scope.kind === 'asset' && !campaign.assets.some(binding =>
          binding.creativeId === scope.resourceId || binding.pageId === scope.resourceId))) {
      invalid('dependency.scope')
    }
    if (readback) verify(request, readback)
  }
  return data
}
