import type { Attempt, ChangeRecord, ChangeTransport, Entry, Line, Preview, Request, Scope } from './types.ts'
import { observationOf } from './input.ts'
import { lineOf, matches, observationKey, observedParent, prepare } from './plan.ts'
import { evidenceOf, receiptOf, reconcile } from './readback.ts'
import { check, json, stable } from './validate.ts'

export type ChangeResult =
  | { key: string; state: 'blocked' | 'stale' | 'waiting' | 'read_failed' | 'unchanged'; detail: string; current?: Line }
  | { key: string; state: Entry['readback']['state']; entry: Entry }

async function confirm(entry: Entry, transport: ChangeTransport): Promise<void> {
  const { request, attempt, receipt } = entry
  const item = request.items.find(item => item.key === attempt.key)
  check(item, 'Missing journaled item')
  try {
    const gate = await transport.authorize({ phase: 'readback', request, item, attempt })
    if (!gate.allowed) {
      entry.readback = { state: 'unknown', detail: gate.reason }
      return
    }
    const evidence = evidenceOf(json(await transport.readback(attempt, receipt)))
    entry.readback = reconcile(attempt, evidence, receipt)
  } catch {
    entry.readback = { state: 'unknown', detail: 'Readback unavailable or invalid' }
  }
}

async function apply(entry: Entry, line: Line, transport: ChangeTransport): Promise<void> {
  const { request, attempt } = entry
  let refusal: string | null = null
  try {
    const gate = await transport.authorize({ phase: 'submit', request, item: line.item, current: line.before, attempt })
    if (!gate.allowed) refusal = gate.reason
  } catch {
    refusal = 'Write authority unavailable'
  }
  if (refusal !== null) {
    entry.readback = { state: 'unapplied', evidenceId: 'local:no-submission', detail: refusal }
    return
  }

  try {
    entry.receipt = receiptOf(json(await transport.submit(attempt)))
  } catch {
    entry.receipt = { state: 'unknown', detail: 'Submission outcome unavailable' }
  }
  const receipt = entry.receipt
  if (receipt.state === 'rejected' && receipt.providerRequestId && !receipt.resourceId) {
    entry.readback = { state: 'unapplied', evidenceId: receipt.providerRequestId }
  }
}

async function refresh(request: Request, line: Line, ids: ReadonlyMap<string, string>,
  transport: ChangeTransport): Promise<Line | ChangeResult> {
  const item = line.item
  const { key } = item
  const parent = observedParent(request, item, ids)
  if (line.blocked) return { key, state: 'blocked', detail: line.blocked }
  const bound = lineOf(request, item, line.before, ids)
  if (!bound.mutation) {
    return { key, state: 'waiting', detail: 'Waiting for confirmed provider IDs' }
  }
  try {
    const gate = await transport.authorize({ phase: 'observe', request, item })
    if (!gate.allowed) return { key, state: 'blocked', detail: gate.reason }
    const before = observationOf(json(await transport.observe(request, item, { parent, desired: bound.desired })))
    const current = lineOf(request, item, before, ids)
    if (current.blocked) return { key, state: 'blocked', detail: current.blocked, current }
    const newParent = item.action === 'create' && item.parent && 'change' in item.parent && !line.before.parent && parent
    if (!newParent && observationKey(line.before) !== observationKey(before)) {
      return { key, state: 'stale', detail: 'Provider settings changed since preview', current }
    }
    if (item.target && matches(before, current.desired)) {
      return { key, state: 'unchanged', detail: 'Requested settings are already configured', current }
    }
    return current
  } catch {
    return { key, state: 'read_failed', detail: 'Current provider observation unavailable or invalid' }
  }
}

export async function executeChange(input: Pick<Preview, 'request' | 'observations'>,
  transport: ChangeTransport): Promise<{ id: string; revision: number; results: ChangeResult[] }> {
  const preview = prepare(json(input.request), json(input.observations))
  const { request } = preview
  const { id, revision, provider, account, currency } = request
  const scope: Scope = { provider, account, currency }
  const identity = stable(json({ scope, items: request.items.map(({ fields, ...identity }) => identity) }))
  const fingerprint = stable(json({ request, observations: preview.observations }))
  return transport.exclusive(scope, id, async journal => {
    const stored = await journal.load()
    check(!stored || stored.identity === identity, 'Change identity conflict')
    check(!stored || revision > stored.revision || (revision === stored.revision && stored.preview === fingerprint),
      'Change revision conflict')
    for (const item of request.items) {
      const history = stored && Object.hasOwn(stored.entries, item.key) ? stored.entries[item.key] : []
      const prior = history.at(-1)
      if (prior && prior.readback.state !== 'unapplied') {
        const old = prior.request.items.find(candidate => candidate.key === item.key)
        check(old && stable(old.fields) === stable(item.fields), 'Cannot revise an applied or unconfirmed item')
      }
    }
    const entries = Object.assign(Object.create(null) as ChangeRecord['entries'], stored?.entries)
    const record: ChangeRecord = { revision, identity, preview: fingerprint, entries }
    await journal.save(record)
    const ids = new Map<string, string>()
    const results: ChangeResult[] = []
    for (const line of preview.lines) {
      const { key, kind, target } = line.item
      const history = Object.hasOwn(record.entries, key) ? record.entries[key] : (record.entries[key] = [])
      let entry = history.at(-1)
      if (entry?.readback.state === 'unknown') {
        await confirm(entry, transport)
        await journal.save(record)
      }
      if (!entry || (entry.readback.state === 'unapplied' && entry.attempt.revision < revision)) {
        const current = await refresh(request, line, ids, transport)
        if ('state' in current) {
          results.push(current)
          continue
        }
        check(current.mutation, 'Expected resolved mutation')
        const attempt: Attempt = {
          requestId: stable([id, revision, key]), revision, scope, key, kind, target,
          parent: current.before.parent, expectedVersion: current.before.version,
          desired: current.desired, mutation: current.mutation,
        }
        entry = { request, attempt, readback: { state: 'unknown', detail: 'Submission is unconfirmed' } }
        history.push(entry)
        await journal.save(record)
        await apply(entry, current, transport)
        await journal.save(record)
        if (entry.readback.state === 'unknown') {
          await confirm(entry, transport)
          await journal.save(record)
        }
      }
      if (entry.readback.state === 'applied' && entry.readback.observation.target) {
        ids.set(key, entry.readback.observation.target)
      }
      results.push({ key, state: entry.readback.state, entry })
    }
    return { id, revision, results }
  })
}
