import { afterReceipt, assetKey, readDestination, readEvidence, readRights } from './evidence.ts'
import type { Binding, Checkpoint, Destination, Rights } from './evidence.ts'
import { offerListed, sameAddress, textOnly, textVersions, type TextVersion } from './history.ts'
import { choice, invalid, list, record, string, through, unique } from './read.ts'

interface Finding {
  code: string
  asset?: Binding['creative']['assets'][number]
  parameter?: string
  status?: number
}

function destinationFindings(binding: Binding, read: Destination | null): Finding[] {
  if (!read) return [{ code: 'destination_unobserved' }]
  if (!sameAddress(binding, read)) return [{ code: 'destination_scope_mismatch' }]
  if (read.status !== null && (read.status < 200 || read.status >= 300)) {
    return [{ code: 'destination_http_status', status: read.status }]
  }

  const findings: Finding[] = []
  if (textOnly(binding) && read.evidence.at < binding.observed.at) {
    findings.push({ code: 'destination_before_creative' })
  }
  if (read.status === null || !read.resolvedUrl) {
    if (read.status === null && !textOnly(binding)) return [{ code: 'destination_unreachable' }]
    if (read.status === null) findings.push({ code: 'destination_status_unknown' })
    if (!read.resolvedUrl) findings.push({ code: 'destination_resolution_missing' })
    if (textOnly(binding) && offerListed(binding, read) === false) findings.push({ code: 'offer_missing' })
    return findings
  }
  const resolved = new URL(read.resolvedUrl)
  if (!read.offers.includes(binding.creative.offer)) {
    findings.push({ code: resolved.href === new URL(read.requestedUrl).href ? 'offer_missing' : 'redirect_wrong_offer' })
  }
  // One pass over the address. Asking it for each parameter in turn reads all of it every time.
  const supplied = new Map<string, string[]>()
  for (const [parameter, value] of resolved.searchParams) {
    const values = supplied.get(parameter)
    if (values) values.push(value)
    else supplied.set(parameter, [value])
  }
  for (const [parameter, required] of Object.entries(binding.creative.tracking)) {
    // A reader expecting one label can discard even identical copies.
    const actual = supplied.get(parameter) ?? []
    if (actual.length === 0) findings.push({ code: 'tracking_missing', parameter })
    else if (actual.some(value => value !== required)) findings.push({ code: 'tracking_incorrect', parameter })
    else if (actual.length > 1) findings.push({ code: 'tracking_duplicate', parameter })
  }
  return findings
}

function grantValue(right: Binding['rights'][number]): string {
  return JSON.stringify([right.grant, right.revision, [...right.scopes].sort(), right.expiresAt])
}

export function assess(
  binding: Binding, checkpoint: Checkpoint | null, read: Destination | null, rights: Rights,
  capturedRights = binding.rights, version?: TextVersion,
) {
  const findings: Finding[] = []
  const knownFailures: Finding[] = []
  const asOf = checkpoint?.asOf ?? binding.at
  // Text versions already compare the read with every scoped capture, including their own.
  const saved = checkpoint && !version ? binding.destination : null
  if (version?.pageIssue) {
    findings.push({ code: version.pageIssue })
  } else if (read && saved && read.evidence.at < saved.evidence.at) {
    findings.push({ code: 'destination_read_superseded' })
  } else if (read && saved && read.evidence.at === saved.evidence.at && JSON.stringify(read) !== JSON.stringify(saved)) {
    findings.push({ code: 'destination_read_conflict' })
  } else {
    // A fresh page can still be compared with an older promise without reviving it.
    if (version?.copyIssue) findings.push({ code: version.copyIssue })
    const page = destinationFindings(binding, read)
    const incomplete = page.some(f => [
      'destination_unobserved', 'destination_scope_mismatch', 'destination_before_creative',
      'destination_status_unknown', 'destination_resolution_missing',
    ].includes(f.code))
    if (version?.copyIssue || incomplete) findings.push(...page)
    else knownFailures.push(...page)
    if (checkpoint && read && read.evidence.at < checkpoint.since) {
      findings.push({ code: 'destination_not_rechecked' })
    }
  }

  for (const asset of binding.creative.assets) {
    const key = assetKey(asset)
    const right = rights.get(key)
    if (!right) {
      findings.push({ code: 'rights_unobserved', asset })
      continue
    }
    const previous = checkpoint ? capturedRights.filter(saved => assetKey(saved) === key) : []
    if (previous.some(saved => right.evidence.at < saved.evidence.at)) {
      findings.push({ code: 'rights_read_superseded', asset })
      continue
    }
    if (previous.some(saved => right.evidence.at === saved.evidence.at && grantValue(right) !== grantValue(saved))) {
      findings.push({ code: 'rights_read_conflict', asset })
      continue
    }
    if (checkpoint && (right.checkpoint !== checkpoint.id || right.evidence.at < checkpoint.since)) {
      findings.push({ code: 'rights_not_rechecked', asset })
    }
    if (right.revision !== asset.revision) knownFailures.push({ code: 'asset_revision_changed', asset })
    if (!right.scopes.includes('paid')) knownFailures.push({ code: 'paid_scope_missing', asset })
    if (right.expiresAt !== null && right.expiresAt <= asOf) knownFailures.push({ code: 'rights_expired', asset })
  }

  return {
    binding: binding.id,
    target: binding.creative.target,
    destination: read,
    rights: binding.creative.assets.flatMap(asset => {
      const right = rights.get(assetKey(asset))
      return right ? [right] : []
    }),
    findings: [...findings, ...knownFailures],
    stopReasons: knownFailures,
    launchReady: checkpoint !== null && findings.length === 0 && knownFailures.length === 0,
  }
}

export function readController(value: unknown, path: string) {
  const r = record(value, path)
  const mode = choice(r.mode, `${path}.mode`, ['managed', 'external'])
  return {
    mode,
    tool: string(r.tool, `${path}.tool`),
    custodian: string(r.custodian, `${path}.custodian`),
    restriction: mode === 'external' ? string(r.restriction, `${path}.restriction`) : null,
  }
}

function readPlacement(value: unknown, path: string, asOf: string) {
  const r = record(value, path)
  const controller = readController(r.controller, `${path}.controller`)
  const stopRequest = r.stopRequest == null ? null : readEvidence(r.stopRequest, `${path}.stopRequest`)
  if (stopRequest) through(stopRequest.at, asOf, `${path}.stopRequest.at`)
  const observations = list(r.observations, `${path}.observations`, (value, at) => {
    const row = record(value, at)
    const evidence = readEvidence(row.evidence, `${at}.evidence`)
    through(evidence.at, asOf, `${at}.evidence.at`)
    return { evidence, state: choice(row.state, `${at}.state`, ['live', 'stopped', 'unknown']) }
  })
  unique(observations, row => row.evidence.at, `${path}.observations`)
  observations.sort((a, b) => a.evidence.at < b.evidence.at ? -1 : 1)
  const latest = observations.at(-1) ?? invalid(`${path}.observations`, 'must include a placement observation')
  return {
    id: string(r.id, `${path}.id`),
    binding: string(r.binding, `${path}.binding`),
    controller, stopRequest, observations, latest,
  }
}

export function checkDestinations(input: Record<string, unknown>, checkpoint: Checkpoint, bindings: Binding[]) {
  const latest = list(input.destinations, 'destinations', (value, path) => {
    const row = record(value, path)
    const observation = readDestination(row.observation, `${path}.observation`)
    through(observation.evidence.at, checkpoint.asOf, `${path}.observation.evidence.at`)
    return { binding: string(row.binding, `${path}.binding`), observation }
  })
  const reads = unique(latest, row => row.binding, 'destinations')
  const rights = readRights(input.rights, 'rights', checkpoint.asOf)
  const placements = list(input.placements, 'placements', (value, path) => readPlacement(value, path, checkpoint.asOf))
  const capturedRights = bindings.flatMap(binding => binding.rights)
  const versions = textVersions(bindings, reads)
  const checks = bindings.map(binding =>
    assess(binding, checkpoint, reads.get(binding.id)?.observation ?? null, rights, capturedRights, versions.get(binding.id)))
  const byId = unique(checks, row => row.binding, 'bindings')
  for (const id of reads.keys()) {
    if (!byId.has(id)) invalid('destinations', 'contains an unknown binding')
  }
  const assets = new Set(bindings.flatMap(binding => binding.creative.assets.map(assetKey)))
  for (const key of rights.keys()) {
    if (!assets.has(key)) invalid('rights', 'contains an unrelated asset')
  }
  const scoped = placements.map(placement => {
    const check = byId.get(placement.binding) ?? invalid('placements', 'contains an unknown binding')
    return { ...placement, target: check.target, check }
  })
  unique(scoped, p => JSON.stringify([p.binding, p.id]), 'placements')

  const stops = scoped.flatMap(({ check, ...placement }) => {
    if (!placement.stopRequest && !check.findings.length) return []
    const { latest, stopRequest, controller } = placement
    const confirmed = latest.state === 'stopped' && (!stopRequest || afterReceipt(latest.evidence, stopRequest))
    let state = 'awaiting-evidence'
    if (confirmed) state = 'confirmed-stopped'
    else if (stopRequest) state = 'awaiting-readback'
    else if (latest.state === 'live' && latest.evidence.at >= checkpoint.since && check.stopReasons.length) {
      state = controller.mode === 'managed' ? 'stop-via-tool' : 'request-custodian-stop'
    }
    return [{ ...placement, state, findings: check.findings }]
  })
  const textHistory = Array.from(versions.values(), ({ binding, previous, changed }) => ({
    binding: binding.id, observedAt: binding.observed.at, capturedAt: binding.destination?.evidence.at ?? null,
    previous, changed, offerListed: offerListed(binding, binding.destination),
    findings: destinationFindings(binding, binding.destination),
  }))
  return { checkpoint, bindings, checks, stops, textHistory }
}
