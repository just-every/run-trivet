import type { Fields, Item, Json, Kind, Line, Observation, Preview, Ref, Request } from './types.ts'
import { google } from './google.ts'
import { observationOf, requestOf } from './input.ts'
import { meta } from './meta.ts'
import { microsoft } from './microsoft.ts'
import { check, list, nativeId, parentKind, stable } from './validate.ts'

export function parentType(request: Request, item: Item): Kind | null {
  return request.provider === 'meta' && item.kind === 'ad' ? 'adSet' : parentKind(item.kind)
}

export function resolveRef(request: Request, item: Item, reference: Ref, kind: Kind,
  ids: ReadonlyMap<string, string>): string | null {
  if ('id' in reference) return nativeId(request, kind, reference.id)
  const index = request.items.indexOf(item)
  const source = request.items.findIndex(candidate => candidate.key === reference.change)
  check(source >= 0 && source < index && request.items[source].kind === kind &&
    request.items[source].action === 'create', 'Reference must name an earlier ' + kind + ' creation')
  return ids.get(reference.change) ?? null
}

export function observedParent(request: Request, item: Item, ids: ReadonlyMap<string, string>): string | null {
  const kind = parentType(request, item)
  check(!!item.parent === !!kind, 'Unexpected or missing ' + item.kind + ' parent')
  return kind && item.parent ? resolveRef(request, item, item.parent, kind, ids) : null
}

export function lineOf(request: Request, item: Item, before: Observation, ids: ReadonlyMap<string, string>): Line {
  const parent = observedParent(request, item, ids)
  if (!parent && before.parent) {
    const kind = parentType(request, item)
    if (kind) nativeId(request, kind, before.parent)
  }
  if (item.action !== 'create') {
    check(!item.parent || 'id' in item.parent, 'An edit requires its existing parent ID')
    const target = nativeId(request, item.kind, item.target)
    if (request.provider === 'google' && parent && target.includes('~')) {
      check(target.split('/').at(-1)?.split('~')[0] === parent.split('/').at(-1), 'Target does not belong to its parent')
    }
  }
  for (const campaign of before.affectedCampaigns) nativeId(request, 'campaign', campaign.id)

  const payload = request.provider === 'google'
    ? google(request, item, parent, (ref, kind) => resolveRef(request, item, ref, kind, ids))
    : request.provider === 'microsoft' ? microsoft(request, item, parent) : meta(request, item, parent)
  const unresolvedParent = !parent && item.parent && 'change' in item.parent
  let blocked = null
  if (before.key !== item.key || before.target !== item.target || (!unresolvedParent && before.parent !== parent)) {
    blocked = 'Observed target or parent differs'
  } else if (before.owner !== 'trivet' || before.affectedCampaigns.some(campaign => campaign.owner !== 'trivet')) {
    blocked = 'Scope includes a delegated or unverified resource'
  } else if (!before.impactComplete || (item.kind === 'negative' && parent &&
    !before.affectedCampaigns.some(campaign => campaign.id === parent))) blocked = 'Campaign impact has not been verified'
  if (!blocked && item.target && Object.keys(payload.desired).some(key =>
    key === 'status' ? before.configuredStatus === null : !Object.hasOwn(before.values, key))) {
    blocked = 'An edited setting is missing from the observation'
  }
  for (const [start, end] of [['startDate', 'endDate'], ['startTime', 'endTime']]) {
    if (Object.hasOwn(payload.desired, start) || Object.hasOwn(payload.desired, end)) {
      const first = payload.desired[start] ?? before.values[start]
      const last = payload.desired[end] ?? before.values[end]
      if (typeof first === 'string' && typeof last === 'string') {
        check(start === 'startTime' ? first < last : first <= last, 'Schedule dates are reversed')
      }
    }
  }
  return { item, before, ...payload, blocked }
}

export function prepare(requestInput: Json | undefined, currentInput: Json | undefined): Preview {
  const request = requestOf(requestInput)
  const observations = list(currentInput, 'observations').map(observationOf)
  const byKey = new Map(observations.map(observation => [observation.key, observation]))
  check(byKey.size === request.items.length && observations.length === byKey.size, 'Provide one observation for each item')
  const targets = request.items.filter(item => item.target).map(item => item.kind + '/' + item.target)
  check(new Set(targets).size === targets.length, 'Use one item per existing target in a revision')
  const lines = request.items.map(item => {
    const before = byKey.get(item.key)
    check(before, 'Missing observation for ' + item.key)
    return lineOf(request, item, before, new Map())
  })
  return { request, observations: lines.map(line => line.before), lines }
}

export function observationKey(row: Observation): string {
  return stable({
    target: row.target, parent: row.parent, version: row.version, owner: row.owner, values: row.values,
    status: row.configuredStatus, affectedCampaigns: row.affectedCampaigns, impactComplete: row.impactComplete,
  })
}

export function matches(observation: Observation, desired: Fields): boolean {
  return Object.entries(desired).every(([key, value]) => {
    const actual = key === 'status' ? observation.configuredStatus : observation.values[key]
    return actual !== undefined && stable(actual) === stable(value)
  })
}
