import { csvEvidence, file } from './transfer/csv-evidence.ts'
import { evidence, readback, request } from './transfer/records.ts'
import { validate, verify } from './transfer/state.ts'
import type { State } from './transfer/state.ts'
import { id, invalid, literal, object, shape } from './transfer/validate.ts'

const archive = shape({ version: literal(1), state: validate })

function workStatus(state: State, item: State['work'][number]) {
  const dependencies = state.dependencies.filter(entry => entry.request.workId === item.id)
  const waitingFor = dependencies.filter(entry => entry.readback?.effective !== 'granted')
    .map(entry => entry.request.id)
  const status = item.status === 'closed' ? 'closed' : waitingFor.length ? 'waiting' : 'ready'
  return { ...item, status, waitingFor, dependencies }
}

function inspect(state: State, accountId: string, campaignId: string) {
  const campaign = state.campaigns.find(item => item.id === campaignId && item.accountId === accountId)
    ?? invalid('campaignId')
  const account = state.accounts.find(item => item.id === accountId) ?? invalid('accountId')
  const changes = state.changes.filter(item => item.campaignId === campaignId)
  const verified = changes.filter(item => item.verifiedAt !== null)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id))
  const linked = new Set(campaign.assets.flatMap(item => [item.creativeId, item.pageId]))
  const work = state.work.filter(item => item.campaignId === campaignId)
    .map(item => workStatus(state, item))
  const historicalChanges = state.evidence.flatMap(item => item.kind === 'changelog' ?
    item.rows.filter(row => row.campaignId === campaignId).map(row => ({
      ...row, evidenceId: item.id, source: item.source, verifiedAt: null,
    })) : [])
  return {
    account, campaign, assets: state.assets.filter(item => linked.has(item.id)),
    rules: state.rules.filter(item => item.accountId === accountId),
    permissions: state.permissions.filter(({ scope }) => scope.accountId === accountId &&
      (scope.kind === 'account' || (scope.kind === 'campaign' && scope.resourceId === campaignId) ||
        (scope.kind === 'asset' && linked.has(scope.resourceId)))),
    totals: state.totals.filter(item => item.campaignId === campaignId),
    changes, historicalChanges, lastVerifiedChange: verified[0] ?? null,
    cases: state.cases.filter(item => item.campaignId === campaignId),
    work, nextAction: work.find(item => item.status === 'ready') ??
      work.find(item => item.status === 'waiting') ?? null,
  }
}

function addEvidence(state: State, input: unknown) {
  const item = evidence(input, 'file')
  const previous = state.evidence.find(entry => entry.id === item.id)
  if (previous && JSON.stringify(previous) !== JSON.stringify(item)) invalid('file.id conflict')
  return { state: previous ? state : validate({ ...state, evidence: [...state.evidence, item] }, 'state') }
}

export function runTransfer(input: unknown): unknown {
  switch (object(input, 'input').op) {
    case 'inventory': {
      const { state } = shape({ op: literal('inventory'), state: validate })(input, 'input')
      return { state }
    }
    case 'inspect': {
      const { state, accountId, campaignId } = shape({
        op: literal('inspect'), state: validate, accountId: id, campaignId: id,
      })(input, 'input')
      return inspect(state, accountId, campaignId)
    }
    case 'import': {
      const { state, file: incoming } = shape({
        op: literal('import'), state: validate, file: object,
      })(input, 'input')
      if (incoming.kind !== 'csv') return addEvidence(state, incoming)
      const source = file(incoming, 'file')
      return import('./csv.ts').then(({ parseCsv }) => {
        let rows: string[][]
        try {
          rows = parseCsv(source.csv)
        } catch {
          return invalid('file.csv')
        }
        return addEvidence(state, csvEvidence(source, rows))
      })
    }
    case 'export': {
      const { state } = shape({ op: literal('export'), state: validate })(input, 'input')
      return { version: 1, state }
    }
    case 'restore': {
      const { state, package: handover } = shape({
        op: literal('restore'), state: validate, package: archive,
      })(input, 'input')
      if (Object.values(state).some(items => items.length)) invalid('restore destination must be empty')
      return { state: handover.state }
    }
    case 'request': {
      const { state, dependency } = shape({
        op: literal('request'), state: validate, dependency: request,
      })(input, 'input')
      const previous = state.dependencies.find(item => item.request.id === dependency.id)
      if (previous && JSON.stringify(previous.request) !== JSON.stringify(dependency)) {
        invalid('dependency.id conflict')
      }
      if (previous) return { state }
      if (!state.work.some(item => item.id === dependency.workId && item.status === 'open')) {
        invalid('dependency.workId')
      }
      const dependencies = [...state.dependencies, { request: dependency, readback: null }]
      return { state: validate({ ...state, dependencies }, 'state') }
    }
    case 'resume': {
      const { state, dependencyId, observation } = shape({
        op: literal('resume'), state: validate, dependencyId: id, observation: readback,
      })(input, 'input')
      const entry = state.dependencies.find(item => item.request.id === dependencyId)
        ?? invalid('dependencyId')
      verify(entry.request, observation)
      if (entry.readback && observation.observedAt <= entry.readback.observedAt &&
          JSON.stringify(entry.readback) !== JSON.stringify(observation)) invalid('stale readback')
      const updated = {
        ...state, dependencies: state.dependencies.map(item => item === entry ?
          { request: entry.request, readback: observation } : item),
      }
      const work = updated.work.find(item => item.id === entry.request.workId) ?? invalid('workId')
      return { state: updated, work: workStatus(updated, work) }
    }
    default: return invalid('op')
  }
}
