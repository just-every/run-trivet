import type { Bindings } from '../../auth.server'

// Visits and requests by utm tag, read with the Stats API v2 query Plausible documents and Vane answers.
const sourcesRead = 10

export interface Visits {
  visits: Map<string, number>
  /** Null when no goal is set, or the goal was not counted once in the window, so it may not exist. */
  requests: Map<string, number> | null
  /** Sources these figures cover. A tag under another source is unknown. */
  covered: Set<string>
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
  async function query(dimension: string | null, filters: unknown[]) {
    const response = await fetch(new URL('/api/v2/query', url!), {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
      body: JSON.stringify({site_id: site, metrics: ['visits'], date_range: [from, last], ...(dimension ? {dimensions: [dimension]} : {}), filters}),
    })
    if (!response.ok) { await response.body?.cancel(); throw Error('refused') }
    const answer = await response.json() as {results?: {dimensions?: unknown[]; metrics?: unknown[]}[]; meta?: {time_zone?: unknown}}
    if (!Array.isArray(answer?.results)) throw Error('malformed')
    if (typeof answer.meta?.time_zone === 'string') timeZone = answer.meta.time_zone
    return answer.results.map(row => {
      const count = row.metrics?.[0]
      if (!Number.isSafeInteger(count) || (count as number) < 0) throw Error('malformed')
      return {value: row.dimensions?.[0], count: count as number}
    })
  }
  const isGoal = ['is', 'event:goal', [goal]]
  try {
    const sources = await query('visit:utm_source', [])
    if (!sources.some(row => row.count > 0) && !(await query(null, [])).some(row => row.count > 0)) return 'none'
    const found = sources.flatMap(row => typeof row.value === 'string' && row.value ? [{source: row.value, count: row.count}] : [])
    const others = found.filter(row => !wanted.includes(row.source)).sort((a, b) => b.count - a.count).map(row => row.source)
    const covered = [...new Set([...wanted, ...others])].slice(0, sourcesRead)
    const counted = goal !== null && (await query(null, [isGoal])).some(row => row.count > 0)
    const byTag = async (filters: unknown[]) => {
      const tags = new Map<string, number>()
      // One source at a time: these reads share the analytics tool's small per-key allowance.
      for (const source of covered) if (found.some(row => row.source === source)) {
        for (const {value, count} of await query('visit:utm_campaign', [['is', 'visit:utm_source', [source]], ...filters]))
          tags.set(tagKey(source, typeof value === 'string' && value && value !== '(not set)' ? value : null), count)
      }
      return tags
    }
    return {visits: await byTag([]), requests: counted ? await byTag([isGoal]) : null, covered: new Set(covered), timeZone}
  } catch { return null }
}
