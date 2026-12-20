import type { Bindings } from '../../auth.server'
import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { csvLimit, reviewLimit } from '../period.ts'
import type { Period } from '../model.ts'
import { writeRows } from '../csv.ts'
import { reconcileCosts } from '../history/rollup.ts'

const version = 'v26'
const customerFields = 'customer.id, customer.currency_code, customer.time_zone'
const accountId = /^\d{10}$/

class ReadFailure extends Error {}

function integer(value: unknown): string {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new ReadFailure('invalid_integer')
  return value
}

// Admission covers the tool call. Recheck during pagination and before returning data.
async function authority(ctx: ToolContext) {
  const state = await ctx.db.prepare(`SELECT s.local_revision, json_extract(s.envelope,'$.seq') AS seq
    FROM agent_door_state s JOIN agent_door_agents a ON a.id=? JOIN oa_operators o ON o.id=a.sponsor
    WHERE s.id=1 AND a.revoked=0 AND o.id=? AND o.status='active' AND o.role IN ('owner','admin')
      AND s.local_paused=0 AND (s.envelope IS NULL OR (
        json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')>unixepoch()
        AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)
        AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
        AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)))`)
    .bind(ctx.agent.id, ctx.person.id, ctx.consent ?? null).first()
  if (!state) throw new ReadFailure('authority_changed')
  return JSON.stringify(state)
}

interface Row {
  customer: {id: string; currencyCode: string; timeZone: string}
  campaign: {id: string; status: string; resourceName: string; name?: unknown}
  metrics: {costMicros: string; clicks?: unknown; impressions?: unknown; conversions?: unknown}
}
interface Page {results: Row[]; totalResultsCount: string; nextPageToken?: string}

interface Campaign {
  id: string
  status: string
  costMicros: string
  name?: string
  clicks?: string
  impressions?: string
  conversions?: number
}

// Google reports conversions as doubles. Expand small fractions for the decimal-only importer.
function conversionCell(value?: number) {
  if (value === undefined) return ''
  const [digits, exponent] = String(Math.abs(value)).split('e-')
  if (!exponent) return String(value)
  return (value < 0 ? '-' : '') + '0.' + '0'.repeat(Number(exponent)-1) + digits.replace('.', '')
}

// The decision importer accepts decimal units in CSV and a safe integer control.
// Never pass a prefix of a month or round micros through floating point.
function comparisonFields(period: Pick<Period,'account'|'month'|'currency'|'timeZone'|'extracted'>,
  campaigns: Campaign[], control: bigint, spend: bigint) {
  const comparisonReasons: string[] = []
  if (control !== spend) comparisonReasons.push('control_difference')
  if (control > Number.MAX_SAFE_INTEGER || spend > Number.MAX_SAFE_INTEGER) comparisonReasons.push('unsafe_micros')
  if (campaigns.length > reviewLimit) comparisonReasons.push('review_campaign_limit')
  if (period.extracted > new Date().toISOString().slice(0,10)) comparisonReasons.push('extraction_ahead_of_utc')
  if (comparisonReasons.length) return {comparisonReasons}

  const historyCsv = writeRows([
    ['Campaign ID','Campaign','Cost','Clicks','Impressions','Conversions','Campaign status','Customer ID','Month','Currency','Time zone','Extraction date'],
    ...campaigns.map(({id,name,costMicros,clicks,impressions,conversions,status}) => {
      const digits = costMicros.padStart(7,'0')
      return [id, name ?? '', digits.slice(0,-6) + '.' + digits.slice(-6), clicks ?? '', impressions ?? '',
        conversionCell(conversions), status, period.account, period.month, period.currency, period.timeZone, period.extracted]
    }),
  ])
  if (historyCsv.length > csvLimit) return {comparisonReasons:['history_csv_limit']}
  return {comparisonReasons, comparison:{...period, controlMicros:Number(control), historyCsv}}
}

export async function googleMonth(env: Bindings, ctx: ToolContext, account: string, month: string) {
  const login = env.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID
  const developer = env.TRIVET_GOOGLE_DEVELOPER_TOKEN
  const access = env.TRIVET_GOOGLE_ACCESS_TOKEN
  if (env.TRIVET_AD_NETWORK?.trim() !== 'google' || !accountId.test(env.TRIVET_GOOGLE_CUSTOMER_ID ?? '') ||
      !developer?.trim() || !access?.trim() || (login !== undefined && !accountId.test(login))) {
    return {status:'no_source', reasons:['network_not_connected'], needs:[
      'TRIVET_AD_NETWORK=google, TRIVET_GOOGLE_CUSTOMER_ID (10 digits)',
      'TRIVET_GOOGLE_DEVELOPER_TOKEN and a current TRIVET_GOOGLE_ACCESS_TOKEN with adwords consent',
      'TRIVET_GOOGLE_LOGIN_CUSTOMER_ID (10 digits) only for manager access',
    ]}
  }
  if (account !== env.TRIVET_GOOGLE_CUSTOMER_ID) throw new ToolRefusal('forbidden', 'Account is not connected.')
  const url = `https://googleads.googleapis.com/${version}/customers/${account}/googleAds:search`
  const source = {provider:'google', version, account, month}
  let phase = 'metadata', pages = 0
  try {
    let admitted: string | undefined
    const headers = {'Content-Type':'application/json', Authorization:'Bearer ' + access,
      'developer-token':developer, ...(login ? {'login-customer-id':login} : {})}
    async function check() {
      const current = await authority(ctx)
      admitted ??= current
      if (current !== admitted) throw new ReadFailure('authority_changed')
    }
    async function search(query: string, pageToken?: string) {
      await check()
      const response = await fetch(url, {
        method:'POST', redirect:'manual', signal:AbortSignal.timeout(15000),
        headers,
        body:JSON.stringify({query, searchSettings:{returnTotalResultsCount:true}, pageToken}),
      })
      if (response.status !== 200) throw new ReadFailure(response.status === 401 || response.status === 403 ? 'access_denied' : 'provider_error')
      const page = await response.json<Page>()
      if ('error' in page) throw new ReadFailure('provider_error')
      if (!Array.isArray(page.results) || !page.results.length) throw new ReadFailure('missing_rows')
      integer(page.totalResultsCount)
      return page
    }
    async function customer(query: string) {
      const page = await search(query)
      if (page.totalResultsCount !== '1' || page.results.length !== 1 || page.nextPageToken !== undefined ||
          page.results[0].customer?.id !== account) throw new ReadFailure('invalid_customer')
      return page.results[0]
    }
    const metadata = await customer(`SELECT ${customerFields} FROM customer`)
    const {currencyCode:currency, timeZone} = metadata.customer
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || typeof timeZone !== 'string' || !timeZone)
      throw new ReadFailure('invalid_metadata')
    const extracted = new Intl.DateTimeFormat('sv-SE', {timeZone, dateStyle:'short'}).format(new Date())
    if (!/^\d{4}-\d\d-\d\d$/.test(extracted)) throw new ReadFailure('invalid_calendar')
    if (month >= extracted.slice(0,7)) throw new ReadFailure('month_not_closed')
    function cost(row: Row) {
      if (row.customer?.id !== account || row.customer.currencyCode !== currency || row.customer.timeZone !== timeZone)
        throw new ReadFailure('customer_mismatch')
      return integer(row.metrics?.costMicros)
    }
    const period = `WHERE segments.month = '${month}-01'`
    phase = 'control'
    const controlMicros = cost(await customer(`SELECT ${customerFields}, metrics.cost_micros FROM customer ${period}`))
    phase = 'campaigns'
    const query = `SELECT ${customerFields}, campaign.resource_name, campaign.id, campaign.status, campaign.name, ` +
      `metrics.clicks, metrics.impressions, metrics.conversions, metrics.cost_micros FROM campaign ${period} ` +
      "AND campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED') ORDER BY campaign.id"
    const campaigns: Campaign[] = []
    const unavailable = {name:0, clicks:0, impressions:0, conversions:0}
    const ids = new Set<string>(), tokens = new Set<string>()
    let token: string | undefined, count: string | undefined
    do {
      const page = await search(query, token)
      count ??= page.totalResultsCount
      if (count !== page.totalResultsCount) throw new ReadFailure('count_changed')
      for (const row of page.results) {
        const id = integer(row.campaign?.id)
        const {status, resourceName} = row.campaign
        if (id === '0' || ids.has(id) || resourceName !== `customers/${account}/campaigns/${id}` ||
            !['ENABLED','PAUSED','REMOVED'].includes(status)) throw new ReadFailure('invalid_campaign')
        ids.add(id)
        const campaign: Campaign = {id, status, costMicros:cost(row)}
        const {name} = row.campaign
        if (typeof name === 'string' && name.trim() && !/^(--|—|n\/a)$/i.test(name.trim()) &&
            !name.includes('\0') && !name.includes(access.trim()) && !name.includes(developer.trim()) && !tokens.has(name)) campaign.name = name
        else unavailable.name++
        for (const field of ['clicks','impressions'] as const) {
          const value = row.metrics[field]
          if (typeof value === 'string' && /^(0|[1-9]\d{0,15})$/.test(value) && Number.isSafeInteger(Number(value)))
            campaign[field] = value
          else unavailable[field]++
        }
        const conversions = row.metrics.conversions
        if (typeof conversions === 'number' && Math.abs(conversions) <= Number.MAX_SAFE_INTEGER)
          campaign.conversions = conversions
        else unavailable.conversions++
        campaigns.push(campaign)
      }
      pages++
      token = page.nextPageToken
      if (token !== undefined) {
        if (typeof token !== 'string' || !token || tokens.has(token) || BigInt(ids.size) >= BigInt(count))
          throw new ReadFailure('invalid_pagination')
        tokens.add(token)
      }
    } while (token)
    if (String(ids.size) !== count) throw new ReadFailure('missing_rows')
    await check()
    const {spend, variance} = reconcileCosts(BigInt(controlMicros), campaigns.map(row => BigInt(row.costMicros)))
    return {...source, currency, timeZone, extracted, asOf:new Date().toISOString(), pages, campaigns, unavailable,
      ...comparisonFields({account, month, currency, timeZone, extracted}, campaigns, BigInt(controlMicros), spend),
      controlMicros, spendMicros:String(spend), varianceMicros:String(variance),
      status:variance ? 'partial' : 'complete', reasons:variance ? ['control_difference'] : []}
  } catch (error) {
    // Never propagate provider bodies, pagination tokens or transport exceptions.
    return {...source, status:'read_failed', phase, pages, reasons:[error instanceof ReadFailure ? error.message : 'unusable_response']}
  }
}
