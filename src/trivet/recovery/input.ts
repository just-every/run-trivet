import { integer, invalid, list, object, oneOf, text, time, unique, url } from './json.ts'
import { exposure, observation, target } from './observations.ts'

const actions = ['pause', 'restore', 'appeal'] as const

function change(raw: unknown) {
  const item = object(raw, 'id at actor kind resourceId before after')
  const ref = target(item)
  const read = ref.kind === 'budget' ? integer : ref.kind === 'destination' ? url : text
  return {
    ...ref, id: text(item.id), at: time(item.at), actor: item.actor === null ? null : text(item.actor),
    before: read(item.before), after: read(item.after),
  }
}

function support(raw: unknown) {
  const item = object(raw, 'id at action kind resourceId supported')
  if (typeof item.supported !== 'boolean') invalid('Expected a support observation')
  return { ...target(item), id: text(item.id), at: time(item.at), action: oneOf(item.action, actions), supported: item.supported }
}

function receipt(raw: unknown) {
  const item = object(raw, 'controlId externalId at actor outcome')
  return {
    controlId: text(item.controlId), externalId: item.externalId === null ? null : text(item.externalId),
    at: time(item.at), actor: text(item.actor), outcome: oneOf(item.outcome, ['accepted', 'failed', 'unknown']),
  }
}

function request(raw: unknown, asOf: string) {
  const item = object(raw, 'action kind resourceId plannedAt correctionEvidence receipt')
  const action = oneOf(item.action, actions)
  const plannedAt = item.plannedAt === undefined ? asOf : time(item.plannedAt)
  const correctionEvidence = item.correctionEvidence === undefined ? [] : unique(list(item.correctionEvidence, text), id => id).sort()
  const descriptor = item.receipt === undefined ? null : receipt(item.receipt)
  if (plannedAt > asOf || (descriptor && (descriptor.at < plannedAt || descriptor.at > asOf))) {
    invalid('Recovery timestamps are out of order')
  }
  if (action !== 'appeal' && correctionEvidence.length) invalid('Corrective evidence belongs to an appeal')
  return { action, target: target(item), plannedAt, correctionEvidence, receipt: descriptor }
}

export type Request = ReturnType<typeof request>

export function job(raw: unknown) {
  const item = object(raw, 'operation account asOf incident observations exposure support request')
  const operation = oneOf(item.operation, ['incident.inspect', 'campaign.recover'])
  const account = object(item.account, 'provider id currency')
  const currency = text(account.currency)
  if (!/^[A-Z]{3}$/.test(currency)) invalid('Expected an account currency code')
  const asOf = time(item.asOf)
  const incident = object(item.incident, 'id signalId change')
  const observations = unique(list(item.observations, observation), row => row.id)
  unique(observations, row => JSON.stringify([row.kind, row.resourceId, row.at]))
  observations.sort((left, right) => left.at < right.at ? -1 : Number(left.at > right.at))
  const signalId = text(incident.signalId)
  const signal = observations.find(row => row.id === signalId && row.at <= asOf)
  if (!signal || signal.kind === 'campaign') invalid('Expected an observed incident signal')
  const capabilities = item.support === undefined ? [] : unique(list(item.support, support), row => row.id)
  unique(capabilities, row => JSON.stringify([row.action, row.kind, row.resourceId, row.at]))
  capabilities.sort((left, right) => left.at < right.at ? -1 : Number(left.at > right.at))
  if (operation === 'incident.inspect' && item.request !== undefined) invalid('Inspection takes no recovery request')
  return {
    account: { provider: oneOf(account.provider, ['google', 'microsoft', 'meta']), id: text(account.id), currency },
    asOf, id: text(incident.id), signal, observations, capabilities,
    change: incident.change === undefined ? null : change(incident.change),
    exposure: unique(list(item.exposure, exposure), row => row.id),
    request: operation === 'campaign.recover' ? request(item.request, asOf) : null,
  }
}

export type Job = ReturnType<typeof job>
