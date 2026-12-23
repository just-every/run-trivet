import type { googleMonth } from '../adbuy/google.ts'
import { NetworkFailure, type AdNetwork, type SpendReport } from '../adbuy/network.ts'
import { closedAsLost, highestCap, isStopped, pastEnd, type Campaign } from '../adbuy/store.ts'
import { calendar } from '../history/rows.ts'
import { outlook, type Running } from './outlook.ts'
import { toldOutside } from './outside.ts'

const later = (day: string, days: number) => new Date(Date.parse(day)+days*864e5).toISOString().slice(0,10)
const add = (into: Map<string,number>, day: string, micros: number) => into.set(day,(into.get(day) ?? 0)+micros)
const total = (days: Map<string,number>, counts: (day: string) => boolean) => [...days].reduce((sum,[day,micros]) => counts(day) ? sum+micros : sum,0)

/** The widest first and last day of the saved, requested and network settings. Nothing is spent before it was bought here. */
export function dates(c: Campaign) {
  const settings = [c.spec,c.observed,c.observed?.pendingChange?.set].flatMap(set => set ? [set] : []), created = c.created.slice(0,10)
  const starts = settings.flatMap(set => set.startDate === undefined ? [] : [set.startDate ?? created]).sort()
  const ends = settings.flatMap(set => set.endDate === undefined ? [] : [set.endDate])
  return {from:starts[0] > created ? starts[0] : created,until:ends.includes(null) ? null : ends.sort().at(-1)!}
}
type Dated = {c: Campaign; from: string; until: string|null}

/** Saved records say what a campaign cost in all, not in which month. One bought in an earlier month then counts too much, never too little. */
const fromSaved = (rows: Dated[], first: string, today: string) => {
  const ended = ({c}: Dated) => isStopped(c) || !c.pending && pastEnd(c)
  return {
    most:rows.reduce((sum,row) => sum+(ended(row) ? row.c.observed!.spentMicros : highestCap(row.c)),0),
    exact:rows.every(row => row.from >= first && (ended(row) || !(row.until && row.until < today))),
  }
}

async function readDays(network: AdNetwork, rows: Dated[], today: string) {
  const placed = rows.filter(({c}) => c.networkId)
  if (network.missing.length) return 'network_not_connected'
  if (!placed.length) return 'campaign_unconfirmed'
  if (placed.some(({c}) => c.network !== network.name || c.source !== network.source)) return 'network_mismatch'
  const days = new Map(placed.map(({c}) => [c.networkId!,new Map<string,number>()])), end = later(today,1)
  let last: SpendReport
  // From the purchase on, because what was spent before this month takes from the cap but not from the month. One read covers 366 days.
  for (let from = [today,...placed.map(row => row.from)].sort()[0];;) {
    const to = [end,later(from,366)].sort()[0]
    try { last = await network.spend([...days.keys()],from,to) }
    catch (error) {
      if (error instanceof NetworkFailure) return error.kind === 'refused' ? 'network_refused' : 'network_unavailable'
      throw error
    }
    for (const row of last.days) {
      const campaign = days.get(row.campaign)
      if (!campaign || row.day < from || row.day >= to || campaign.has(row.day)) return 'invalid_spend_row'
      campaign.set(row.day,row.spendMicros)
    }
    if (to === end) return {days,asOf:last.asOf,finalThrough:last.finalThrough}
    from = to
  }
}

/**
 * What is left of this month beside the campaigns bought here. It counts what they were charged this month and what
 * their caps still allow this month. The network interface reports UTC days, so the month is a UTC month too.
 * Without a network the saved records answer as far as they can. With a currency the latest draft in it counts.
 */
export async function monthLeft(db: D1Database, bought: Campaign[], now: number, network?: AdNetwork, inCurrency?: string) {
  const campaigns = bought.filter(c => !closedAsLost(c))
  const today = new Date(now).toISOString().slice(0,10), month = today.slice(0,7), first = month+'-01', end = calendar(month).at(-1)!
  const drafts = await toldOutside(db,month,inCurrency)
  if (!drafts) return null
  const {told,...others} = drafts, {limitMicros} = told
  const rows = campaigns.filter(c => c.spec.currency === told.currency).map((c): Dated => {
    return {c,...dates(c)}
  }).filter(({c,from,until}) => from <= end && !(until && until < first) && !(isStopped(c) && c.observedAt! < first))
  const otherCurrencies = [...new Set(campaigns.map(c => c.spec.currency))].filter(code => code !== told.currency)
  // Their caps are in no figure here. Each counts again as soon as the network names it.
  const lost = bought.filter(c => closedAsLost(c) && c.spec.currency === told.currency).map(c => c.id)
  const shared = {month,timeZone:'UTC',...told,...others,...(otherCurrencies.length ? {otherCurrencies} : {}),...(lost.length ? {closedAsLost:lost} : {})}
  const free = limitMicros === undefined ? null : limitMicros-told.spentMicros-told.promisedMicros
  const left = (micros: number|null) => free === null || micros === null ? null : free-micros
  if (!rows.length) return {...shared,here:{status:'no_campaigns' as const,spentMicros:0},committedHereMicros:0,leftMicros:left(0),outlook:null}
  const read = network ? await readDays(network,rows,today) : 'not_read', saved = fromSaved(rows,first,today)
  if (typeof read === 'string') return {...shared,here:{status:read,spentMicros:null},committedHereMicros:saved.exact ? saved.most : null,
    leftMicros:saved.exact ? left(saved.most) : null,...(saved.exact ? {} : {leftAtLeastMicros:left(saved.most)}),outlook:null}

  const inMonth = (day: string) => day >= first, spent = new Map<string,number>()
  // An absent day before finalThrough was reported as zero.
  const reported = calendar(month).filter(day => day < today && day < read.finalThrough), known = new Set(reported)
  let committed = 0, notByDay = 0
  const running = [], notRunning = [], mayStillBeCharged = []
  for (const {c,from,until} of rows) {
    const days = read.days.get(c.networkId ?? '') ?? new Map<string,number>(), here = total(days,inMonth), before = total(days,day => day < first)
    for (const [day,micros] of days) if (inMonth(day)) add(spent,day,micros)
    const seen = c.observedAt?.slice(0,10) ?? '', o = c.observed
    if (isStopped(c)) {
      // The last read of a campaign can be ahead of the report by day.
      const late = seen < read.finalThrough ? 0 : Math.max(0,o!.spentMicros-before-here)
      committed += here+late
      notByDay += late
      if (seen >= read.finalThrough) mayStillBeCharged.push(c.id)
    // An ended campaign gives its cap back once its last day is final.
    } else if (c.networkId && until && until < today && until < read.finalThrough) committed += here
    else {
      committed += Math.max(here,highestCap(c)-before)
      // The saved status can be old. A charge after it shows that the campaign runs.
      if (o && c.networkId && (o.status === 'active' || [...days].some(([day,micros]) => day > seen && micros > 0)))
        running.push({id:c.id,from,until,spent:days,headroomMicros:o.capMicros-before-total(days,day => known.has(day))})
      else notRunning.push(c.id)
    }
  }
  const unconfirmed = rows.filter(({c}) => !c.networkId).map(({c}) => c.id)
  return {...shared,
    here:{status:'read' as const,spentMicros:total(spent,() => true),asOf:read.asOf,finalThrough:read.finalThrough,
      ...(unconfirmed.length ? {unconfirmed} : {}),...(notRunning.length ? {notRunning} : {}),
      ...(mayStillBeCharged.length ? {mayStillBeCharged} : {})},
    committedHereMicros:committed,leftMicros:left(committed),outlook:outlook({month,currency:told.currency,
      availableMicros:free === null ? null : free-notByDay,reported,spent,running,told:told.through})}
}
export type MonthLeft = NonNullable<Awaited<ReturnType<typeof monthLeft>>>

type GoogleReport = Awaited<ReturnType<typeof googleMonth>>
/** The same question for one Google Ads account, in its own time zone, from the finished days Google reported. */
export async function googleMonthLeft(db: D1Database, report: GoogleReport) {
  if (!('coverage' in report)) return null
  const {currency,timeZone,extracted} = report, month = extracted.slice(0,7), drafts = await toldOutside(db,month,currency), told = drafts?.told ?? null
  const spent = new Map(report.days.map(row => [row.day,Number(row.controlMicros ?? row.spendMicros)])), reported = [...spent.keys()].sort()
  const spentMicros = total(spent,() => true), {missingDays} = report.coverage
  if (!Number.isSafeInteger(spentMicros)) return null
  const running: Running[] = report.campaigns.filter(c => c.status === 'ENABLED').map(c => {
    const days = new Map(c.days.map(row => [row.day,Number(row.costMicros)]))
    return {id:c.id,from:[...days.keys()].sort()[0],spent:days}
  })
  // What the account was charged beyond the campaigns Google named goes on at its own pace.
  const unnamed = new Map([...spent].map(([day,micros]) =>
    [day,Math.max(0,micros-report.campaigns.reduce((sum,c) => sum+Number(c.days.find(row => row.day === day)?.costMicros ?? 0),0))]))
  if (total(unnamed,() => true)) running.push({id:'unnamed',from:reported[0],spent:unnamed})
  const known = reported.length > 0 && !missingDays.length && report.days.every(row => row.controlMicros !== null)
  const against = (availableMicros: number|null, through?: string) => ({
    // A missing day or account total is unknown, never zero, so what is left is only known to be at most this.
    leftMicros:known && availableMicros !== null ? availableMicros-spentMicros : null,
    ...(known || availableMicros === null ? {} : {leftAtMostMicros:availableMicros-spentMicros}),
    outlook:outlook({month,currency,availableMicros,reported,spent,running,told:through}),
  })
  const limit = told?.limitMicros ?? null, elsewhere = told ? told.spentMicros+told.promisedMicros : 0
  return {month,timeZone,currency,spentMicros:known ? spentMicros : null,...(known ? {} : {spentAtLeastMicros:spentMicros}),
    through:reported.at(-1) ?? null,unreportedDays:missingDays,limitMicros:limit,...drafts,
    // Nobody but the author of the draft knows whether the money it names went through this account.
    ...(limit !== null && elsewhere ? {ifToldIsThisAccount:against(limit),ifToldIsOtherMoney:against(limit-elsewhere,told!.through)} : against(limit))}
}
