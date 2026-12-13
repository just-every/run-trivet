import type { Fields, Item, Json, Observation, Request, Scope } from './types.ts'
import { account, check, date, integer, keyPattern, kinds, list, object, oneOf, owner, provider, ref, str } from './validate.ts'

export function scopeOf(input: Fields): Scope {
  const network = provider(input.provider)
  return { provider: network, account: account(input.account, network), currency: str(input.currency, 'currency', /^[A-Z]{3}$/) }
}

export function requestOf(value: Json | undefined): Request {
  const input = object(value, 'request', ['provider', 'account', 'currency', 'id', 'revision', 'expectedOutcome', 'observeOn', 'context', 'items'])
  const context = object(input.context, 'context', ['targeting', 'creative', 'schedule', 'budget'])
  const items: Item[] = list(input.items, 'items').map(value => {
    const row = object(value, 'item', ['key', 'kind', 'action', 'target', 'parent', 'fields'])
    const action = oneOf(row.action, ['create', 'edit', 'launch', 'pause', 'resume'], 'action')
    check(action !== 'create' || row.target === undefined || row.target === null, 'Create cannot specify a target')
    return {
      key: str(row.key, 'item key', keyPattern),
      kind: oneOf(row.kind, kinds, 'entity kind'),
      action,
      target: action === 'create' ? null : str(row.target, 'target ID'),
      parent: row.parent == null ? null : ref(row.parent),
      fields: object(row.fields, 'fields'),
    }
  })
  check(items.length && new Set(items.map(item => item.key)).size === items.length, 'Specify distinct change items')
  return {
    ...scopeOf(input),
    id: str(input.id, 'change ID', keyPattern),
    revision: integer(input.revision, 'revision'),
    expectedOutcome: str(input.expectedOutcome, 'expectedOutcome'),
    observeOn: date(input.observeOn, 'observeOn'),
    context: {
      targeting: str(context.targeting, 'targeting'),
      creative: str(context.creative, 'creative'),
      schedule: str(context.schedule, 'schedule'),
      budget: str(context.budget, 'budget'),
    },
    items,
  }
}

export function observationOf(value: Json | undefined): Observation {
  const row = object(value, 'observation', ['key', 'version', 'owner', 'target', 'parent', 'values',
    'configuredStatus', 'effectiveStatus', 'reviewStatus', 'affectedCampaigns', 'impactComplete', 'observedAt'])
  const campaigns = list(row.affectedCampaigns, 'affectedCampaigns').map(value => {
    const campaign = object(value, 'affected campaign', ['id', 'owner'])
    return { id: str(campaign.id, 'affected campaign ID'), owner: owner(campaign.owner) }
  }).sort((a, b) => a.id.localeCompare(b.id, 'en'))
  check(new Set(campaigns.map(campaign => campaign.id)).size === campaigns.length, 'Duplicate affected campaign')
  check(typeof row.impactComplete === 'boolean', 'Expected an impact completeness flag')
  const values = object(row.values, 'observed values')
  for (const [key, value] of Object.entries(values)) {
    if (key.endsWith('Micros')) integer(value, key, 0)
  }
  return {
    key: str(row.key, 'observation key', keyPattern), version: str(row.version, 'observed version'), owner: owner(row.owner),
    target: row.target === null ? null : str(row.target, 'observed target'),
    parent: row.parent === null ? null : str(row.parent, 'observed parent'),
    values,
    configuredStatus: row.configuredStatus === null ? null : oneOf(row.configuredStatus, ['paused', 'enabled', 'other'], 'configured status'),
    effectiveStatus: row.effectiveStatus === null ? null : str(row.effectiveStatus, 'effective status'),
    reviewStatus: row.reviewStatus === null ? null : str(row.reviewStatus, 'review status'),
    affectedCampaigns: campaigns, impactComplete: row.impactComplete, observedAt: date(row.observedAt, 'observedAt', true),
  }
}
