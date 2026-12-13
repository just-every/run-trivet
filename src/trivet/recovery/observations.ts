import { integer, invalid, list, object, oneOf, text, time, unique, url } from './json.ts'

const kinds = ['budget', 'campaign', 'destination', 'review'] as const
const keys = 'id at revision kind resourceId campaigns value readbackFor'

export function target(item: Record<string, unknown>) {
  return { kind: oneOf(item.kind, kinds), resourceId: text(item.resourceId) }
}

export type Target = ReturnType<typeof target>

export function sameTarget(left: Target, right: Target) {
  return left.kind === right.kind && left.resourceId === right.resourceId
}

export function observation(raw: unknown) {
  const item = object(raw, `${keys} effective statusCode finalUrl issue reason status appeal`)
  const { kind, resourceId } = target(item)
  const extra = {
    budget: '', campaign: 'effective', destination: 'statusCode finalUrl issue', review: 'reason status appeal',
  }
  object(raw, `${keys} ${extra[kind]}`)
  const campaigns = unique(list(item.campaigns, text), value => value).sort()
  if (!campaigns.length || (kind === 'campaign' && (campaigns.length !== 1 || campaigns[0] !== resourceId))) {
    invalid('Expected affected native campaign IDs')
  }
  const base = {
    resourceId, campaigns, id: text(item.id), at: time(item.at), revision: text(item.revision),
    readbackFor: item.readbackFor === undefined ? null : text(item.readbackFor),
  }
  switch (kind) {
    case 'budget':
      return { ...base, kind, value: integer(item.value) }
    case 'campaign':
      return {
        ...base, kind, value: oneOf(item.value, ['enabled', 'paused', 'removed']),
        effective: oneOf(item.effective, ['delivering', 'paused', 'limited', 'stopped', 'unknown']),
      }
    case 'destination': {
      const statusCode = item.statusCode === null ? null : integer(item.statusCode, 100)
      if (statusCode !== null && statusCode > 599) invalid('Invalid HTTP status')
      return {
        ...base, kind, value: url(item.value), statusCode, finalUrl: item.finalUrl === null ? null : url(item.finalUrl),
        issue: item.issue === null ? null : oneOf(item.issue, ['unreachable', 'wrong-offer', 'missing-tracking']),
      }
    }
    case 'review': {
      const status = oneOf(item.status, ['disapproved', 'pending', 'approved'])
      const reason = item.reason === null ? null : text(item.reason)
      if (status === 'disapproved' && reason === null) invalid('Provider disapproval requires its reason')
      return { ...base, kind, value: text(item.value), status, reason, appeal: appeal(item.appeal) }
    }
  }
}

function appeal(raw: unknown) {
  if (raw === null) return null
  const item = object(raw, 'id decision')
  return { id: text(item.id), decision: oneOf(item.decision, ['pending', 'approved', 'rejected']) }
}

export type Observation = ReturnType<typeof observation>

export function latest(rows: Observation[], ref: Target, at: string, exclusive = false) {
  return rows.filter(row => sameTarget(row, ref) && (exclusive ? row.at < at : row.at <= at)).at(-1) ?? null
}

export function exposure(raw: unknown) {
  const row = object(raw, 'id at from through campaignId costMicros pendingMicros impressions purchases expiredOpportunities')
  const at = time(row.at)
  const from = time(row.from)
  const through = time(row.through)
  if (from > through || through > at) invalid('Invalid spend observation period')
  return {
    id: text(row.id), at, from, through, campaignId: text(row.campaignId),
    costMicros: row.costMicros === null ? null : integer(row.costMicros, Number.MIN_SAFE_INTEGER),
    pendingMicros: row.pendingMicros === null ? null : integer(row.pendingMicros),
    impressions: row.impressions === null ? null : integer(row.impressions),
    purchases: row.purchases === null ? null : integer(row.purchases),
    expiredOpportunities: row.expiredOpportunities === null ? null : integer(row.expiredOpportunities),
  }
}
