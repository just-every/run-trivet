// A fake ad network at the paid edge, speaking docs/campaigns.md#the-network-interface.
// Tests and agent conformance use it; it never reaches a real provider. Worker-compatible, no imports.
let googleStatus = 'ENABLED'
const campaigns = new Map()
const requests = new Map()
const spend = new Map()
const clock = { asOf: null, finalThrough: null }
const failures = []

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refuse = (status, code, message, field) => json({ error: { code, message, ...(field ? { field } : {}) } }, status)
const spent = id => [...(spend.get(id)?.values() ?? [])].reduce((sum, day) => sum + day.spendMicros, 0)
const view = c => ({ ...c, spentMicros: spent(c.id) })

function bump(c, fields) {
  Object.assign(c, fields, { version: String(Number(c.version) + 1) })
  return c
}

/** Apply first, then fail the answer: the write lands but the caller cannot know. */
function answer(kind, body) {
  const failure = failures.findIndex(item => item === kind)
  if (failure < 0) return json(body)
  failures.splice(failure, 1)
  return json({ error: { message: 'Temporarily unavailable' } }, 503)
}

async function handle(request) {
  if (!/^Bearer \S+$/.test(request.headers.get('authorization') ?? '')) return refuse(401, 'unauthorized', 'Missing bearer token.')
  const url = new URL(request.url), path = url.pathname, method = request.method
  const body = ['POST', 'PATCH'].includes(method) ? await request.json() : null
  if (url.origin === 'https://googleads.googleapis.com') {
    const customer = 'customers/1234567890', resourceName = customer+'/campaigns/71'
    if (method === 'POST' && path === '/v26/'+customer+'/googleAds:search' && body.query.endsWith('WHERE campaign.id = 71'))
      return json({totalResultsCount:'1',results:[{customer:{id:'1234567890',resourceName:customer,status:'ENABLED'},
        campaign:{id:'71',resourceName,status:googleStatus}}]})
    if (method === 'POST' && path === '/v26/'+customer+'/googleAds:search' && body.searchSettings?.returnTotalResultsCount) {
      const client = {id:'1234567890',resourceName:customer,status:'ENABLED',currencyCode:'USD',timeZone:'America/Chicago'}
      if (body.query.endsWith(' FROM customer')) return json({totalResultsCount:'1',results:[{customer:client}]})
      if (body.query.includes("segments.date BETWEEN '2025-05-01' AND '2025-05-02'"))
        return json({totalResultsCount:'1',results:[{customer:client,
          campaign:{id:'71',resourceName,status:googleStatus,name:'Garden'},
          ...(body.query.endsWith('campaign.id, segments.date') ? {segments:{date:'2025-05-01'}} : {}),
          metrics:{costMicros:'5700001',clicks:'4',impressions:'91',conversions:0}}]})
    }
    if (method === 'POST' && path === '/v26/'+customer+'/campaigns:mutate' &&
        JSON.stringify(body) === JSON.stringify({operations:[{update:{resourceName,status:'PAUSED'},updateMask:'status'}]})) {
      googleStatus = 'PAUSED'
      return json({results:[{resourceName}]})
    }
    return refuse(400,'invalid','Unexpected Google request')
  }
  if (method === 'GET' && path === '/spend') {
    if (failures[0] === 'spend') { failures.shift(); return json({ error: { message: 'Reporting is down' } }, 503) }
    const ids = (url.searchParams.get('campaigns') ?? '').split(',').filter(Boolean)
    const from = url.searchParams.get('from'), to = url.searchParams.get('to')
    const days = ids.flatMap(id => [...(spend.get(id)?.entries() ?? [])].filter(([day]) => day >= from && day < to)
      .map(([day, metrics]) => ({ campaign: id, day, ...metrics })))
    const finalThrough = clock.finalThrough ?? new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)
    return json({ asOf: clock.asOf ?? new Date().toISOString(), finalThrough, days })
  }
  if (method === 'POST' && path === '/campaigns') {
    if (requests.has(body.requestId)) return json({ campaign: view(campaigns.get(requests.get(body.requestId))) })
    if (/guaranteed/i.test(body.spec?.creative?.headline ?? '')) return refuse(400, 'ad_policy', 'Ads cannot promise guaranteed results.', 'creative.headline')
    const id = 'cmp-' + (campaigns.size + 1)
    campaigns.set(id, { ...body.spec, id, status: body.status, review: null, version: '1' })
    requests.set(body.requestId, id)
    return answer('create', { campaign: view(campaigns.get(id)) })
  }
  if (method === 'GET' && path === '/campaigns') {
    const id = requests.get(url.searchParams.get('requestId'))
    return json({ campaigns: id ? [view(campaigns.get(id))] : [] })
  }
  const match = /^\/campaigns\/([^/]+)(\/status)?$/.exec(path)
  const c = match && campaigns.get(decodeURIComponent(match[1]))
  if (!c) return refuse(404, 'not_found', 'No such campaign.')
  if (method === 'GET' && !match[2]) return json({ campaign: view(c) })
  if (requests.has(body?.requestId)) return json({ campaign: view(c) })
  if (method === 'PATCH' && !match[2]) {
    if (body.expectedVersion !== c.version) return refuse(409, 'version_conflict', 'The campaign changed since it was read.')
    requests.set(body.requestId, c.id)
    // Changing a rejected ad sends it for review again.
    return answer('change', { campaign: view(bump(c, { ...body.set, ...(c.status === 'rejected' ? { status: 'in_review', review: null } : {}) })) })
  }
  if (method === 'POST' && match[2]) {
    if (c.status === 'stopped') return refuse(409, 'stopped', 'A stopped campaign cannot change.')
    requests.set(body.requestId, c.id)
    return answer('status', { campaign: view(bump(c, { status: body.status })) })
  }
  return refuse(405, 'method_not_allowed', 'Unsupported.')
}

export default {
  fetch: request => handle(request),
  /** Test control: deliver a day's results, stopping at the campaign's hard cap as a network does. */
  deliver(id, day, metrics) {
    const c = campaigns.get(id)
    if (!spend.has(id)) spend.set(id, new Map())
    const room = Math.max(0, c.capMicros - spent(id))
    spend.get(id).set(day, { impressions: 0, clicks: 0, conversions: 0, ...metrics, spendMicros: Math.min(metrics.spendMicros, room) })
  },
  revise(id, fields) { bump(campaigns.get(id), fields) },
  setClock(asOf, finalThrough) { clock.asOf = asOf; clock.finalThrough = finalThrough },
  failNext(kind) { failures.push(kind) },
  campaign: id => campaigns.get(id) && view(campaigns.get(id)),
  count: () => campaigns.size,
}
