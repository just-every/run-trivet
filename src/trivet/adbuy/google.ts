import type { Bindings } from '../../auth.server'
import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { csvLimit, reviewLimit } from '../period.ts'
import type { Period } from '../model.ts'
import { writeRows } from '../csv.ts'
import { reconcileCosts } from '../history/rollup.ts'
import { calendar } from '../history/rows.ts'
import { currentSpend, dailyBreakdown, type Campaign, type Observation } from './google-daily.ts'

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
  segments?: {date?:string}
  customer: {id: string; currencyCode: string; timeZone: string}
  campaign: {id: string; status: string; resourceName: string; name?: unknown}
  metrics: {costMicros: string; clicks?: unknown; impressions?: unknown; conversions?: unknown}
}
interface Page {results: Row[]; totalResultsCount: string; nextPageToken?: string}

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
  campaigns: Campaign[], control: bigint, spend: bigint, daily?: ReturnType<typeof dailyBreakdown>) {
  const comparisonReasons: string[] = [...(daily?.reasons ?? [])]
  if (control !== spend) comparisonReasons.push('control_difference')
  if (control > Number.MAX_SAFE_INTEGER || spend > Number.MAX_SAFE_INTEGER) comparisonReasons.push('unsafe_micros')
  if (campaigns.length > reviewLimit) comparisonReasons.push('review_campaign_limit')
  if (period.extracted > new Date().toISOString().slice(0,10)) comparisonReasons.push('extraction_ahead_of_utc')
  if (comparisonReasons.length) return {comparisonReasons}

  const historyCsv = writeRows([
    ['Campaign ID','Campaign','Cost','Clicks','Impressions','Conversions','Campaign status','Customer ID','Month','Currency','Time zone','Extraction date', ...(daily ? ['Day'] : [])],
    ...(daily?.rows ?? campaigns).map(row => {
      const {id,name,costMicros,clicks,impressions,conversions,status} = row
      const digits = costMicros.padStart(7,'0')
      return [id, name ?? '', digits.slice(0,-6) + '.' + digits.slice(-6), clicks ?? '', impressions ?? '',
        conversionCell(conversions), status, period.account, period.month, period.currency, period.timeZone, period.extracted,
        ...('day' in row ? [String(row.day)] : [])]
    }),
  ])
  if (historyCsv.length > csvLimit) return {comparisonReasons:['history_csv_limit']}
  return {comparisonReasons, comparison:{...period, controlMicros:Number(control), historyCsv}}
}

type GooglePeriod = {currentMonth:true} | {month:string, daily:boolean}

export async function googleMonth(env: Bindings, ctx: ToolContext, account: string, request: GooglePeriod) {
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
  const provisional = 'currentMonth' in request
  const source = {provider:'google', version, account, month:provisional ? null : request.month,
    ...(provisional ? {provisional:true} : {})}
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
      // Only an explicitly counted empty feed can establish that there were no observations.
      if (provisional && phase !== 'metadata' && page.totalResultsCount === '0' && page.nextPageToken === undefined &&
          (page.results === undefined || Array.isArray(page.results) && !page.results.length)) return {...page, results:[]}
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
    if (!provisional && request.month >= extracted.slice(0,7)) throw new ReadFailure('month_not_closed')
    function cost(row: Row) {
      if (row.customer?.id !== account || row.customer.currencyCode !== currency || row.customer.timeZone !== timeZone)
        throw new ReadFailure('customer_mismatch')
      return integer(row.metrics?.costMicros)
    }
    const fields = `${customerFields}, campaign.resource_name, campaign.id, campaign.status, campaign.name, ` +
      'metrics.clicks, metrics.impressions, metrics.conversions, metrics.cost_micros'
    const statuses = "AND campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED')"
    const tokens = new Set<string>()
    async function collect(query: string, accept: (row:Row) => void) {
      let token: string | undefined, count: string | undefined, seen = 0, completed = 0
      const cursors = new Set<string>()
      do {
        if (provisional && completed >= 10) throw new ReadFailure('page_limit')
        const page = await search(query, token)
        if (provisional && (BigInt(page.totalResultsCount) > 20_000n || page.results.length > 10_000))
          throw new ReadFailure('row_limit')
        count ??= page.totalResultsCount
        if (count !== page.totalResultsCount) throw new ReadFailure('count_changed')
        for (const row of page.results) {
          accept(row)
          seen++
        }
        completed++
        if (phase === 'campaigns' || (provisional && phase === 'daily_campaigns')) pages++
        token = page.nextPageToken
        if (token !== undefined) {
          if (typeof token !== 'string' || !token || cursors.has(token) || BigInt(seen) >= BigInt(count))
            throw new ReadFailure('invalid_pagination')
          cursors.add(token)
          tokens.add(token)
        }
      } while (token)
      if (String(seen) !== count) throw new ReadFailure('missing_rows')
      return completed
    }
    const unavailable = {name:0, clicks:0, impressions:0, conversions:0}
    const parseCampaign = (row:Row, unavailable:Record<string,number>) => {
      const id = integer(row.campaign?.id)
      const {status, resourceName} = row.campaign
      if (id === '0' || resourceName !== `customers/${account}/campaigns/${id}` ||
          !['ENABLED','PAUSED','REMOVED'].includes(status)) throw new ReadFailure('invalid_campaign')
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
      return campaign
    }
    async function readDays(dates:string[]) {
      const range = `WHERE segments.date BETWEEN '${dates[0]}' AND '${dates.at(-1)}'`
      function localDate(row:Row) {
        const day = row.segments?.date
        if (!day || !dates.includes(day) || Object.keys(row.segments!).length !== 1)
          throw new ReadFailure('invalid_day')
        return day
      }
      phase = 'daily_controls'
      const controls = new Map<string,string>()
      const controlPages = await collect(
        `SELECT ${customerFields}, segments.date, metrics.cost_micros FROM customer ${range} ORDER BY segments.date`, row => {
          const day = localDate(row)
          if (controls.has(day)) throw new ReadFailure('duplicate_daily_control')
          controls.set(day,cost(row))
        })
      phase = 'daily_campaigns'
      const rows: Observation[] = []
      const seen = new Set<string>()
      const missing = {name:0, clicks:0, impressions:0, conversions:0}
      const campaignPages = await collect(
        `SELECT ${fields}, segments.date FROM campaign ${range} ${statuses} ORDER BY segments.date, campaign.id`, row => {
          const day = localDate(row)
          const campaign = parseCampaign(row,missing)
          const key = day + '/' + campaign.id
          if (seen.has(key)) throw new ReadFailure('duplicate_daily_campaign')
          seen.add(key)
          rows.push({day,...campaign})
        })
      return {controls,rows,controlPages,campaignPages,unavailable:missing}
    }
    if (provisional) {
      const localMonth = extracted.slice(0,7)
      source.month = localMonth
      const dates = calendar(localMonth).filter(day => day < extracted)
      const data = dates.length ? await readDays(dates) : {
        controls:new Map<string,string>(), rows:[], controlPages:0, campaignPages:0, unavailable,
      }
      const spend = await currentSpend(dates,data.controls,data.rows)
      const result = {...source, currency, timeZone, extracted, asOf:new Date().toISOString(),
        controlPages:data.controlPages, campaignPages:data.campaignPages, unavailable:data.unavailable, ...spend}
      if (new TextEncoder().encode(JSON.stringify(result)).length > 1_800_000)
        throw new ReadFailure('report_limit')
      await check()
      return result
    }
    const {month,daily} = request
    const period = `WHERE segments.month = '${month}-01'`
    phase = 'control'
    const controlMicros = cost(await customer(`SELECT ${customerFields}, metrics.cost_micros FROM customer ${period}`))
    phase = 'campaigns'
    const campaigns: Campaign[] = []
    const ids = new Set<string>()
    await collect(`SELECT ${fields} FROM campaign ${period} ${statuses} ORDER BY campaign.id`, row => {
      const campaign = parseCampaign(row, unavailable)
      if (ids.has(campaign.id) || row.segments?.date !== undefined) throw new ReadFailure('invalid_campaign')
      ids.add(campaign.id)
      campaigns.push(campaign)
    })
    const dates = calendar(month)
    const data = daily ? await readDays(dates) : undefined
    const breakdown = data && {controlPages:data.controlPages,campaignPages:data.campaignPages,unavailable:data.unavailable,
      ...dailyBreakdown(dates,controlMicros,campaigns,data.controls,data.rows)}
    await check()
    const {spend, variance} = reconcileCosts(BigInt(controlMicros), campaigns.map(row => BigInt(row.costMicros)))
    const reasons = [...(variance ? ['control_difference'] : []), ...(breakdown?.reasons ?? [])]
    return {...source, currency, timeZone, extracted, asOf:new Date().toISOString(), pages, campaigns, unavailable,
      ...(breakdown ? {daily:breakdown} : {}),
      ...comparisonFields({account, month, currency, timeZone, extracted}, campaigns, BigInt(controlMicros), spend, breakdown),
      controlMicros, spendMicros:String(spend), varianceMicros:String(variance),
      status:reasons.length ? 'partial' : 'complete', reasons}
  } catch (error) {
    // Never propagate provider bodies, pagination tokens or transport exceptions.
    return {...source, status:'read_failed', phase, pages, reasons:[error instanceof ReadFailure ? error.message : 'unusable_response']}
  }
}
