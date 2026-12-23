import { validateSchema } from '../../modules/agent-door/json-schema.ts'
import { audienceSchema, campaignSchema, creativeSchema, publicUrl } from './spec.ts'
import { longestNote, longNote, NetworkFailure, tokenRefused, withheldNote, type AdNetwork, type CampaignSpec, type NetworkCampaign, type SpendDay, type SpendReport } from './network.ts'

const statuses = ['active', 'paused', 'stopped', 'in_review', 'rejected']
const day = /^\d{4}-\d{2}-\d{2}$/
type Row = Record<string, unknown>

function malformed(): never {
  throw new NetworkFailure('unavailable', 'The ad network answered with a malformed body.')
}
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : malformed()
const string = (value: unknown) => typeof value === 'string' ? value : malformed()
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : malformed()

function campaign(value: unknown): NetworkCampaign {
  const c = row(value), creative = row(c.creative), audience = row(c.audience)
  if (!string(c.id) || !string(c.version) || !statuses.includes(c.status as string)) malformed()
  return {
    id: string(c.id), status: c.status as NetworkCampaign['status'], review: typeof c.review === 'string' ? c.review : null,
    version: string(c.version), spentMicros: count(c.spentMicros), name: string(c.name), currency: string(c.currency),
    dailyBudgetMicros: count(c.dailyBudgetMicros), capMicros: count(c.capMicros),
    startDate: typeof c.startDate === 'string' ? c.startDate : null, endDate: typeof c.endDate === 'string' ? c.endDate : null,
    audience: audience as unknown as CampaignSpec['audience'], creative: creative as unknown as CampaignSpec['creative'],
  }
}

// A tagged destination can grow through percent encoding and UTM parameters.
// Validate without re-tagging, trimming, sorting or otherwise rewriting evidence.
const observedCreative = {...creativeSchema, properties: {...creativeSchema.properties,
  destination: {...creativeSchema.properties.destination, maxLength: 32768},
}}

// Text that gives the connection away: the token, the query, the broker's address with its path, or the path alone
// when a part of it can be a key. A path like /ads or /v1 alone is ordinary text that an ad's own page can hold.
function connection(base: URL, token: string) {
  const path = base.pathname.replace(/\/$/, ''), keyed = path.split('/').some(part => part.length >= (/\d/.test(part) ? 8 : 16))
  const details = [token, base.search, path && (keyed ? path : base.host + path)].filter(Boolean)
  return (text: string) => details.some(detail => text.includes(detail))
}

function inspection(value: unknown, base: URL, token: string) {
  const raw = row(value)
  const c = campaign(raw)
  if (!c.version.trim() || !c.id.trim() || c.version.length > 256 || c.id.length > 256 || (c.review?.length ?? 0) > longestNote
    || (raw.review != null && typeof raw.review !== 'string')) malformed()
  // A request lookup can settle a lost create. Validate the budget before
  // accepting that evidence or exposing headroom.
  if (c.dailyBudgetMicros < 1 || c.dailyBudgetMicros > c.capMicros) malformed()
  if (!validateSchema(observedCreative, c.creative) || !validateSchema(audienceSchema, c.audience)
    || !validateSchema(campaignSchema.properties.name, c.name)
    || !publicUrl(c.creative.destination) || (c.creative.imageUrl && !publicUrl(c.creative.imageUrl))
    || (c.audience.ageMin ?? 13) > (c.audience.ageMax ?? 65)) malformed()
  if ([raw.startDate, raw.endDate].some(date => date !== null && !validateSchema(campaignSchema.properties.startDate, date))
    || (c.startDate && c.endDate && c.startDate > c.endDate)) malformed()
  // Reject reflected connection details even in an otherwise valid ad field.
  const repeats = connection(base, token)
  function check(item: unknown) {
    if (typeof item === 'string') {
      if (repeats(item)) malformed()
    } else if (item && typeof item === 'object') {
      for (const field of Object.values(item)) check(field)
    }
  }
  check(c)
  return c
}

function spend(value: unknown): SpendReport {
  const r = row(value)
  if (!Array.isArray(r.days) || !day.test(string(r.finalThrough)) || !Number.isFinite(Date.parse(string(r.asOf)))) malformed()
  const days = (r.days as unknown[]).map((item): SpendDay => {
    const d = row(item)
    if (!day.test(string(d.day))) malformed()
    return { campaign: string(d.campaign), day: d.day as string, spendMicros: count(d.spendMicros),
      impressions: count(d.impressions ?? 0), clicks: count(d.clicks ?? 0), conversions: count(d.conversions ?? 0) }
  })
  return { asOf: new Date(Date.parse(r.asOf as string)).toISOString(), finalThrough: r.finalThrough as string, days }
}

/** The documented HTTP form of the ad-network edge (docs/campaigns.md#the-network-interface). */
export function httpNetwork(base: URL, token: string): AdNetwork {
  const root = base.href.replace(/\/$/, '')
  async function call(method: string, path: string, body?: unknown): Promise<Row | null> {
    let response: Response
    try {
      response = await fetch(root + path, {
        method, redirect: 'manual', signal: AbortSignal.timeout(20000),
        headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
    } catch {
      throw new NetworkFailure('unavailable', 'The ad network did not answer.')
    }
    let parsed: unknown = null
    try { parsed = await response.json() } catch { parsed = null }
    if (response.status === 404 && method === 'GET') return null
    if (response.status === 401) throw new NetworkFailure('refused', tokenRefused.message, { code: 'token_refused', needs: tokenRefused.needs })
    // 408 is a timeout. The work may have been done, so it is read back like any other timeout.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      const error = parsed && typeof parsed === 'object' ? (parsed as { error?: Row }).error : undefined
      const message = typeof error?.message === 'string' && error.message ? error.message.slice(0, 500) : `The ad network refused the request (HTTP ${response.status}).`
      throw new NetworkFailure('refused', message, {
        ...(typeof error?.code === 'string' ? { code: error.code.slice(0, 80) } : {}),
        ...(typeof error?.field === 'string' ? { field: error.field.slice(0, 80) } : {}),
      })
    }
    if (!response.ok) throw new NetworkFailure('unavailable', `The ad network gave no usable answer (HTTP ${response.status}).`)
    return row(parsed)
  }
  const one = async (method: string, path: string, body?: unknown, purpose?: 'inspection') => {
    const answer = await call(method, path, body)
    if (!answer) throw new NetworkFailure('refused', 'The ad network has no such campaign.', { code: 'not_found' })
    if (purpose === 'inspection') return inspection(answer.campaign, base, token)
    // The write may have happened, so keep the answer and drop only a note that repeats the connection or is too long.
    const found = campaign(answer.campaign)
    const repeats = connection(base, token)
    if (repeats(found.id) || repeats(found.version)) malformed()
    if (found.review === null) return found
    return { ...found, review: repeats(found.review) ? withheldNote : found.review.length > longestNote ? longNote : found.review }
  }
  return {
    name: 'http', source: base.hostname, missing: [],
    create: (requestId, spec, status) => one('POST', '/campaigns', { requestId, status, spec }),
    async find(requestId) {
      const answer = await call('GET', '/campaigns?requestId=' + encodeURIComponent(requestId))
      const list: unknown[] = answer && Array.isArray(answer.campaigns) ? answer.campaigns : malformed()
      if (!list.length) return null
      try { return list.length === 1 ? inspection(list[0], base, token) : malformed() }
      catch (error) {
        if (!(error instanceof NetworkFailure)) throw error
        const named = list.some(item => typeof (item as Row | null)?.id === 'string' && (item as Row).id !== '')
        throw new NetworkFailure(error.kind, error.message, {...error.details, named})
      }
    },
    read: (id, purpose) => one('GET', '/campaigns/' + encodeURIComponent(id), undefined, purpose),
    update: (id, requestId, expectedVersion, set) => one('PATCH', '/campaigns/' + encodeURIComponent(id), { requestId, expectedVersion, set }),
    setStatus: (id, requestId, status) => one('POST', '/campaigns/' + encodeURIComponent(id) + '/status', { requestId, status }),
    async spend(ids, from, to) {
      const query = new URLSearchParams({ campaigns: ids.join(','), from, to })
      const answer = await call('GET', '/spend?' + query)
      return answer ? spend(answer) : malformed()
    },
  }
}
