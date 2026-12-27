import type { Bindings } from '../../auth.server'

// Visits and requests by utm tag, read with the Stats API v2 query Plausible documents and Vane answers.
const sourcesRead = 10

export interface Visits {
  visits: Map<string, number>
  /** Null when no goal is set, or the goal was not counted once in the window, so it may not exist. */
  requests: Map<string, number> | null
  /** Sources where an absent tag means zero visits or zero requests, respectively. */
  covered: Set<string>
  requestsCovered: Set<string>
  timeZone: string | null
}
export const tagKey = (source: string | null, campaign: string | null) => JSON.stringify([source, campaign])

function settings(env: Bindings) {
  let url: URL | null = null
  try { url = new URL(env.TRIVET_VISITS_URL ?? '') } catch {}
  if (url && url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) url = null
  const missing = [...(url ? [] : ['TRIVET_VISITS_URL']), ...(env.TRIVET_VISITS_KEY ? [] : ['TRIVET_VISITS_KEY']), ...(env.TRIVET_VISITS_SITE ? [] : ['TRIVET_VISITS_SITE'])]
  return {url, key: env.TRIVET_VISITS_KEY, site: env.TRIVET_VISITS_SITE, goal: env.TRIVET_VISITS_GOAL?.trim() || null, missing}
}
export const visitsMissing = (env: Bindings) => settings(env).missing
export const visitsGoal = (env: Bindings) => settings(env).goal

/** Null when the analytics tool gave no usable answer, and 'none' when it counted nobody at all. `last` is included. */
export async function readVisits(env: Bindings, from: string, last: string, wanted: string[]): Promise<Visits | 'none' | null> {
  const {url, key, site, goal, missing} = settings(env)
  if (missing.length) return null
  let timeZone: string | null = null
  const pageSize = 10_000
  async function query(dimension: string | null, filters: unknown[], offset = 0) {
    const response = await fetch(new URL('/api/v2/query', url!), {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
      body: JSON.stringify({site_id: site, metrics: ['visits'], date_range: [from, last], filters,
        ...(dimension ? {dimensions: [dimension], include: {total_rows: true}} : {}),
        ...(offset ? {pagination: {limit: pageSize, offset}} : {})}),
    })
    if (!response.ok) { await response.body?.cancel(); throw Error('refused') }
    const answer = await response.json() as {results?: {dimensions?: unknown[]; metrics?: unknown[]}[]; meta?: {time_zone?: unknown; total_rows?: unknown}}
    if (!Array.isArray(answer?.results)) throw Error('malformed')
    if (typeof answer.meta?.time_zone === 'string') timeZone = answer.meta.time_zone
    const rows = answer.results.map(row => {
      const count = row.metrics?.[0]
      if (!Number.isSafeInteger(count) || (count as number) < 0) throw Error('malformed')
      return {value: row.dimensions?.[0], count: count as number}
    })
    const total = answer.meta?.total_rows
    // Compatible unpaged answers omit the total. A full default page alone cannot prove absence.
    const whole = total === undefined ? rows.length < pageSize : rows.length === total
    return {rows, total, complete: whole && new Set(rows.map(row => row.value)).size === rows.length}
  }
  const isGoal = ['is', 'event:goal', [goal]]
  try {
    const sources = await query('visit:utm_source', [])
    if (sources.complete && !sources.rows.some(row => row.count > 0) && !(await query(null, [])).rows.some(row => row.count > 0)) return 'none'
    const found = sources.rows.flatMap(row => row.count > 0 && typeof row.value === 'string' && row.value ? [{source: row.value, count: row.count}] : [])
    const others = found.filter(row => !wanted.includes(row.source)).sort((a, b) => b.count - a.count).map(row => row.source)
    const selected = [...new Set([...wanted, ...others])].slice(0, sourcesRead)
    // Query a wanted source directly if it could be beyond the first source page.
    const toRead = selected.filter(source => !sources.complete || found.some(row => row.source === source))
    const goals = goal === null ? null : await query(null, [isGoal]).catch(() => null)
    const byTag = async (filters: unknown[]) => {
      const tags = new Map<string, number>(), covered = new Set(selected)
      // Reserve one read per source. Use only spare reads for a single follow-up per breakdown.
      let spare = sourcesRead - toRead.length
      for (const source of toRead) {
        const where = [['is', 'visit:utm_source', [source]], ...filters]
        const first = await query('visit:utm_campaign', where).catch(() => null)
        if (!first) {
          covered.delete(source)
          continue
        }
        let {rows, complete} = first
        if (!complete && rows.length && spare > 0) {
          spare--
          const next = await query('visit:utm_campaign', where, rows.length).catch(() => null)
          if (next) {
            rows = rows.concat(next.rows)
            // A provider can ignore the offset and repeat the first page.
            complete = first.total === next.total && first.total === rows.length
              && new Set(rows.map(row => row.value)).size === rows.length
          }
        }
        if (!complete) covered.delete(source)
        for (const {value, count} of rows)
          tags.set(tagKey(source, typeof value === 'string' && value && value !== '(not set)' ? value : null), count)
      }
      return {tags, covered}
    }
    const visits = await byTag([]), requests = goals?.rows.some(row => row.count > 0) ? await byTag([isGoal]) : null
    // A refused goal query says nothing about the measured visits or whether this goal was ever seen.
    return {visits: visits.tags, requests: requests?.tags ?? (goal && !goals ? new Map() : null), covered: visits.covered, requestsCovered: requests?.covered ?? new Set(), timeZone}
  } catch { return null }
}
