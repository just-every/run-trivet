import { ToolRefusal } from '../../modules/agent-door/index.ts'

const day = {type: 'string', format: 'date'}
const tag = {type: 'string', maxLength: 200}

/** Results the company holds, one row per inquiry. Trivet joins and returns them without saving them as records. */
export const resultsSchema = {
  type: 'object', additionalProperties: false, required: ['through', 'inquiries'],
  description: 'First-party results to set beside spend. One row per inquiry from every source, paid or not. Send the full current set each time: nothing is kept from an earlier read, so a changed row corrects the figures and is never added twice. Dates use the same calendar as the spend read.',
  properties: {
    through: {...day, description: 'Last day your inquiry records are complete for. Later days read as unknown.'},
    inquiries: {type: 'array', maxItems: 5000, items: {type: 'object', additionalProperties: false, required: ['id', 'day'], properties: {
      id: {type: 'string', minLength: 1, maxLength: 200, description: 'Your own opaque ID, unique per inquiry. Use the deal ID when your CRM keeps one deal for a customer who asked twice. No names or addresses.'},
      day: {...day, description: 'Day the inquiry arrived.'},
      source: {...tag, description: 'utm_source recorded on it. Use google for a Google Ads read. Omit if none was recorded.'},
      campaign: {...tag, description: 'utm_campaign recorded on it. Use the numeric campaign ID for a Google Ads read. Omit if none was recorded.'},
      outcome: {type: 'string', enum: ['open', 'funded', 'lost', 'refunded'],
        description: 'Where it stands now. funded: won and still standing, a part refund included. refunded: won, then given back in full or cancelled. open: undecided, or reopened. Omit when unknown.'},
      contributionMicros: {type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER,
        description: 'Funded or refunded only: what the job left after its own costs and before advertising, in millionths. Negative when costs exceed what was kept, as after a full refund with costs already paid. Omit when the value or the cost is unknown.'},
      currency: {type: 'string', pattern: '^[A-Z]{3}$', description: 'Currency of contributionMicros.'},
    }}},
  },
}

interface Inquiry {
  id: string; day: string; source?: string; campaign?: string
  outcome?: 'open' | 'funded' | 'lost' | 'refunded'; contributionMicros?: number; currency?: string
}
export interface Results { through: string; inquiries: Inquiry[] }

export interface PaidSource {
  source: string; campaign: string; name?: string | null
  /** Part or none when some spend under this tag is not in the answer, so its cost is not the full cost. */
  coverage: 'whole' | 'part' | 'none'
  /** Currencies the network reports in, so silence can read as a zero where the network allows it. */
  currencies: string[]
  days: {day: string; currency: string; micros: bigint}[]
}
export interface PaidSpend {
  from: string; to: string
  /** First day the spend read does not reach, or null when it returned no figures. */
  countedTo: string | null
  /** Days before this one are final at the network. */
  finalThrough: string
  /** Days the provider returned nothing for. */
  missingDays: string[]
  /** True while the network has sent no figure for some finished day that is not final. */
  notReported?: boolean
  /** Days whose campaigns do not add up to the account. A campaign absent on one has unknown cost, not zero. */
  untiedDays: string[]
  /** False when the campaigns do not add up to the account's own total for the window. */
  tied: boolean
  sources: PaidSource[]
}

const later = (value: string, days: number) => new Date(Date.parse(value) + days * 864e5).toISOString().slice(0, 10)
const real = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && later(value, 0) === value

export function parseResults(value: unknown): Results | null {
  if (value === undefined) return null
  const results = value as Results
  const refuse = (message: string, field: string): never => { throw new ToolRefusal('invalid_arguments', message, {field: 'results.' + field}) }
  // The account's local calendar can be ahead of UTC by up to 14 hours.
  if (!real(results.through) || results.through > new Date(new Date().getTime() + 14 * 36e5).toISOString().slice(0, 10))
    refuse('through must be a real date that is not in the future.', 'through')
  const seen = new Set<string>()
  results.inquiries.forEach((item, index) => {
    const at = (field: string) => `inquiries[${index}].${field}`
    if (seen.has(item.id)) refuse('Each inquiry ID appears once. Combine its jobs into one row.', at('id'))
    seen.add(item.id)
    if (!real(item.day) || item.day > results.through) refuse('day must be a real date on or before through.', at('day'))
    if (item.contributionMicros === undefined) return
    if (item.outcome !== 'funded' && item.outcome !== 'refunded') refuse('Contribution belongs to a funded or refunded inquiry.', at('contributionMicros'))
    if (!item.currency) refuse('Contribution needs its currency.', at('currency'))
  })
  return results
}

function exact(value: bigint) {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount)) throw new ToolRefusal('amount_out_of_range', 'A total exceeds safe integer millionths. Narrow the window.')
  return amount
}

function byCurrency(items: {currency: string; micros: bigint}[]) {
  const found = new Map<string, bigint>()
  for (const {currency, micros} of items) found.set(currency, (found.get(currency) ?? 0n) + micros)
  return found
}

function tally(inquiries: Inquiry[]) {
  const count = (outcome?: string) => inquiries.filter(item => item.outcome === outcome).length
  const known = inquiries.filter(item => item.contributionMicros !== undefined)
  const contribution = byCurrency(known.map(item => ({currency: item.currency!, micros: BigInt(item.contributionMicros!)})))
  return {
    counts: {inquiries: inquiries.length, funded: count('funded'), open: count('open'), lost: count('lost'), refunded: count('refunded'), outcomeUnknown: count(),
      contributionUnknown: count('funded') + count('refunded') - known.length},
    contribution,
  }
}

export function resultsOnly(inquiries: Inquiry[]) {
  const {counts, contribution} = tally(inquiries)
  return {...counts, contribution: [...contribution].map(([currency, micros]) => ({currency, contributionMicros: exact(micros)}))}
}

const noCounts = {inquiries: null, funded: null, open: null, lost: null, refunded: null, outcomeUnknown: null, contributionUnknown: null}

/** One line per currency. A null is unknown, and nothing is converted or netted across currencies. */
function figures(spend: Map<string, bigint> | null, inquiries: Inquiry[] | null, spendComplete: boolean) {
  const {counts, contribution} = inquiries ? tally(inquiries) : {counts: noCounts, contribution: null}
  // An inquiry without an outcome, or funded or refunded without its contribution, may have earned or cost something.
  const unsettled = Boolean(counts.contributionUnknown || counts.outcomeUnknown)
  const money = [...new Set([...spend?.keys() ?? [], ...contribution?.keys() ?? []])].sort().map(currency => {
    const cost = spend && (spend.get(currency) ?? 0n), earned = contribution && (contribution.get(currency) ?? (unsettled ? null : 0n))
    return {currency, spendMicros: cost === null ? null : exact(cost), contributionMicros: earned === null ? null : exact(earned),
      contributionLessSpendMicros: cost === null || earned === null || !spendComplete || unsettled ? null : exact(earned - cost)}
  })
  return {...counts, money}
}

function weeksOf(from: string, to: string) {
  const weeks: {from: string; to: string}[] = []
  for (let start = from; start < to; start = later(start, 7)) weeks.push({from: start, to: later(start, 7) < to ? later(start, 7) : to})
  return weeks
}

const definition = 'Each inquiry counts once, in the week it arrived, under the paid source whose exact source and campaign tag it carries. '
  + 'A later funding or refund updates that week on the next read. Weeks run seven days from the first day of the window, and only weeks '
  + 'with spend or an inquiry are listed. toDate runs from the start of the window to the end of that week. '
  + 'A refunded job is not counted as funded, and what it cost stays in contribution. Contribution is what the caller supplied. A tag records exposure and does not prove the ad caused the job. null is unknown.'

/** What each paid source has cost beside what the supplied inquiries say it brought back. */
export function sourceResults(spend: PaidSpend, results: Results, knownTags: {source: string; campaign: string}[]) {
  const {from, to, countedTo} = spend
  const key = (source: string, campaign: string) => JSON.stringify([source, campaign])
  const paid = new Map(spend.sources.map(item => [key(item.source, item.campaign), item]))
  const known = new Set(knownTags.map(item => key(item.source, item.campaign)))
  const matched = new Map<string, Inquiry[]>([...paid.keys()].map(id => [id, []]))
  const loose = new Map<string, {reason: string; source: string | null; campaign: string | null; inquiries: Inquiry[]}>()
  const outside: Inquiry[] = []
  for (const item of results.inquiries) {
    if (item.day < from || item.day >= to) { outside.push(item); continue }
    const source = item.source?.trim() || null, campaign = item.campaign?.trim() || null
    const id = key(source ?? '', campaign ?? '')
    if (paid.has(id) || known.has(id)) matched.set(id, matched.get(id) ?? []).get(id)!.push(item)
    else {
      const group = loose.get(id) ?? {reason: source || campaign ? 'tag_not_matched' : 'no_tag', source, campaign, inquiries: []}
      group.inquiries.push(item)
      loose.set(id, group)
    }
  }

  const weeks = weeksOf(from, to)
  const resultsReach = (week: {from: string; to: string}) =>
    results.through < week.from ? 'unknown' : results.through < later(week.to, -1) ? 'partial' : 'complete'
  const whole = (item: PaidSource, start: string, end: string) => item.coverage === 'whole'
    && !spend.missingDays.some(date => date >= start && date < end)
    && !spend.untiedDays.some(date => date >= start && date < end && !item.days.some(entry => entry.day === date))
  function cost(item: PaidSource | undefined, start: string, end: string) {
    if (!item || item.coverage === 'none' || !countedTo || start >= countedTo) return null
    const days = item.days.filter(entry => entry.day >= start && entry.day < end)
    // Silence is a zero only where nothing is missing.
    if (!days.length && !whole(item, start, end)) return null
    return byCurrency([...item.currencies.map(currency => ({currency, micros: 0n})), ...days])
  }
  function spendReach(week: {from: string; to: string}, item: PaidSource | undefined) {
    if (!item || !countedTo || !cost(item, week.from, week.to)) return 'unknown'
    if (!whole(item, week.from, week.to)) return 'partial'
    return week.to <= countedTo && week.to <= spend.finalThrough ? 'final' : 'provisional'
  }

  const sources = [...matched].map(([id, inquiries]) => {
    const item = paid.get(id)
    const [source, campaign] = JSON.parse(id) as string[]
    const complete = (start: string, end: string) => item !== undefined && whole(item, start, end)
    const arrived = (start: string, end: string) => inquiries.filter(entry => entry.day >= start && entry.day < end)
    return {
      source, campaign, ...(item?.name ? {name: item.name} : {}),
      ...figures(cost(item, from, to), results.through < from ? null : inquiries, complete(from, to)),
      weeks: weeks.filter(week => arrived(week.from, week.to).length || item?.days.some(entry => entry.day >= week.from && entry.day < week.to))
        .map(week => {
          const reach = resultsReach(week)
          return {...week, spendStatus: spendReach(week, item), resultsStatus: reach,
            ...figures(cost(item, week.from, week.to), reach === 'unknown' ? null : arrived(week.from, week.to), complete(week.from, week.to)),
            toDate: figures(cost(item, from, week.to), reach === 'unknown' ? null : arrived(from, week.to), complete(from, week.to))}
        }),
    }
  }).sort((a, b) => key(a.source, a.campaign) < key(b.source, b.campaign) ? -1 : 1)

  const attributed = [...matched.values()].flat(), unattributed = [...loose.values()]
  const daysMissing = spend.missingDays.length > 0 || spend.untiedDays.length > 0
  const spendUnknown = !countedTo || countedTo <= from || !spend.tied || [...matched.keys()].some(id => paid.get(id)?.coverage !== 'whole')
  const everything = tally([...attributed, ...unattributed.flatMap(group => group.inquiries)]).counts
  const gaps = [
    ...(spendUnknown ? ['spend_unknown'] : []),
    ...(daysMissing ? ['spend_days_missing'] : []),
    ...(spend.notReported ? ['spend_days_not_reported'] : []),
    ...(countedTo && results.through < later(countedTo < to ? countedTo : to, -1) ? ['results_behind_spend'] : []),
    ...(everything.open ? ['inquiries_open'] : []),
    ...(everything.outcomeUnknown ? ['outcome_unknown'] : []),
    ...(everything.contributionUnknown ? ['contribution_unknown'] : []),
    ...(unattributed.length ? ['results_unattributed'] : []),
  ]
  const costs = [...paid.values()].map(item => cost(item, from, to)).filter(item => item !== null)
  const total = costs.length ? byCurrency(costs.flatMap(item => [...item].map(([currency, micros]) => ({currency, micros})))) : null
  return {
    definition, window: {from, to, end: 'exclusive'}, resultsThrough: results.through, gaps, sources,
    totals: figures(total, results.through < from ? null : attributed, !spendUnknown && !daysMissing),
    unattributed: unattributed.map(({inquiries, ...group}) => ({...group, ...resultsOnly(inquiries)})),
    outsideWindow: resultsOnly(outside),
  }
}
