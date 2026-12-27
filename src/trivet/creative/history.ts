import type { Binding, Destination } from './evidence.ts'

export function textOnly({ creative }: Binding): boolean {
  return creative.dimensions === null && creative.assets.length === 0
}

const copyFields = ['revision', 'variation', 'goal', 'text', 'offer'] as const

export function sameAddress(binding: Binding, read: Destination) {
  return new URL(read.requestedUrl).href === new URL(binding.creative.finalUrl).href
}

// A dated note can list the offers even when it contains no HTTP details.
export function offerListed(binding: Binding, read: Destination | null): boolean | null {
  if (!read || !sameAddress(binding, read)) return null
  if (read.status !== null && (read.status < 200 || read.status >= 300)) return null
  if (!read.offers.length && (read.status === null || read.resolvedUrl === null)) return null
  return read.offers.includes(binding.creative.offer)
}

// Reordering the same set of offers or filing a second reference isn't a page edit.
function offers(page: Destination) {
  return JSON.stringify([...new Set(page.offers)].sort())
}

function changes(before: Binding, after: Binding) {
  const changed: string[] = copyFields.filter(key => before.creative[key] !== after.creative[key])
  const a = before.destination, b = after.destination
  if (!a || !b) {
    if (a !== b) changed.push('destination')
    return changed
  }
  // A gap in the record cannot establish that a revision or offer changed.
  if (!sameAddress(before, a) || !sameAddress(after, b)) return changed
  if (a.revision && b.revision && a.revision !== b.revision) changed.push('pageRevision')
  if (offerListed(before, a) !== null && offerListed(after, b) !== null && offers(a) !== offers(b)) {
    changed.push('offers')
  }
  return changed
}

type Latest = { at: string, value: string, conflict: boolean }
type Scope = {
  copy?: Latest
  page?: Latest
  lastAt?: string
  last?: Binding
  previous?: Binding
}

export interface TextVersion {
  binding: Binding
  previous: string | null
  changed: string[]
  pageIssue?: 'destination_read_superseded' | 'destination_read_conflict'
  copyIssue?: 'creative_read_superseded' | 'creative_read_conflict'
}

function observe(last: Latest | undefined, at: string, value: string): Latest {
  if (!last || at > last.at) return { at, value, conflict: false }
  if (at === last.at && value !== last.value) last.conflict = true
  return last
}

// Keep the two observation clocks separate. A later filing is evidence of neither
// a later text nor a later page, and a sibling's capture can never fill a gap.
export function textVersions(bindings: Binding[], reads: ReadonlyMap<string, { observation: Destination }>) {
  const scopes = new Map<string, Scope>()
  const rows = bindings.filter(textOnly).map(binding => {
    const { creative, observed, destination } = binding
    const url = new URL(creative.finalUrl).href
    const key = JSON.stringify([creative.target, url])
    const scope: Scope = scopes.get(key) ?? {}
    scopes.set(key, scope)
    const copy = JSON.stringify(copyFields.map(field => creative[field]))
    scope.copy = observe(scope.copy, observed.at, copy)
    const read = reads.get(binding.id)?.observation
    for (const page of [destination, read]) {
      if (!page || new URL(page.requestedUrl).href !== url) continue
      const resolved = page.resolvedUrl && new URL(page.resolvedUrl).href
      const value = JSON.stringify([page.status, resolved, page.revision, offers(page)])
      scope.page = observe(scope.page, page.evidence.at, value)
    }
    const inScope = read && new URL(read.requestedUrl).href === url
    return { binding, scope, copy, read: inScope ? read : null, at: destination?.evidence.at ?? observed.at }
  })
  rows.sort((a, b) => a.at === b.at ? (a.binding.id < b.binding.id ? -1 : 1) : a.at < b.at ? -1 : 1)
  const versions = new Map<string, TextVersion>()
  for (const { binding, scope, copy, read, at } of rows) {
    // IDs order the display only. The next group has no unique predecessor after a tie.
    if (scope.lastAt !== at) {
      scope.previous = scope.last
      scope.lastAt = at
      scope.last = binding
    } else scope.last = undefined
    const { previous, page } = scope
    const version: TextVersion = {
      binding, previous: previous?.id ?? null, changed: previous ? changes(previous, binding) : [],
    }
    if (read && page) {
      if (read.evidence.at < page.at) version.pageIssue = 'destination_read_superseded'
      else if (page.conflict) version.pageIssue = 'destination_read_conflict'
      if (scope.copy?.conflict) version.copyIssue = 'creative_read_conflict'
      else if (scope.copy?.value !== copy) version.copyIssue = 'creative_read_superseded'
    }
    versions.set(binding.id, version)
  }
  return versions
}
