import type { AdNetwork, CampaignSpec } from './network.ts'
import { currencyDigits, historyCost, minorUnits, publicUrl } from './spec.ts'
import type { Campaign } from './store.ts'
import { quote } from '../quote.ts'
export { quote }

export type Intent =
  | {op: 'create'; network: AdNetwork; key: string; spec: CampaignSpec; launch: boolean}
  | {op: 'change'; network: AdNetwork; row: Campaign; set: Partial<CampaignSpec>; next: CampaignSpec}
  | {op: 'pause' | 'resume' | 'stop'; network: AdNetwork; row: Campaign}
  | {op: 'close'; network: AdNetwork; row: Campaign}

export const statuses = {pause: 'paused', resume: 'active', stop: 'stopped'} as const

/** What a yes does to the ads, for an owner who knows no ad terms. */
const outcome = (i: Exclude<Intent, {op: 'close'}>, ended: string | null) => i.op === 'create' ? i.launch ? 'the campaign is bought and its ads run once the network accepts them' : 'the campaign is bought paused, so no ads run yet'
  : i.op === 'change' ? ended ? `its ads run again${i.next.endDate ? ' through '+i.next.endDate : ''}` : `the campaign stays ${i.row.status}`
  : {pause: 'its ads pause', resume: 'its ads run again', stop: 'its ads stop for good'}[i.op]

const names: Record<string, string> = {name: 'name', dailyBudgetMicros: 'daily budget', capMicros: 'lifetime cap', startDate: 'start date', endDate: 'end date',
  audience: 'audience', creative: 'ad words, image and address'}

/** Micros the currency's own smallest unit cannot say, zero for an amount a person can pay exactly. */
const beyondMinor = (micros: number, currency: string) => micros % 10 ** (6 - currencyDigits(currency))
/** Always the exact amount. Micros are named only where it is finer than the currency, because a long run of digits beside
 * the amount misleads whoever decides and does not stay on the record of a decided request. */
export const money = (micros: number, currency: string) =>
  `${currency} ${historyCost(micros, currency)}${beyondMinor(micros, currency) ? ` (${micros} ${micros === 1 ? 'micro' : 'micros'})` : ''}`
const list = (values?: string[]) => values ? '[' + values.map(quote).join(', ') + ']' : 'not set'

// A previous edition accepted private image URLs. A corrective replacement
// can show that a value is being removed without disclosing it.
const address = (value: string) => publicUrl(value) ? quote(value) : 'private or invalid URL withheld'

function fields({name, creative, audience, startDate, endDate, currency, dailyBudgetMicros, capMicros}: CampaignSpec) {
  return {
    'Campaign name': quote(name),
    Headline: quote(creative.headline),
    Body: quote(creative.body),
    'Tagged destination': address(creative.destination),
    'Image URL': creative.imageUrl === undefined ? 'none' : address(creative.imageUrl),
    'Daily budget': money(dailyBudgetMicros, currency),
    'Hard lifetime cap': money(capMicros, currency),
    'Start date': startDate ?? 'not set',
    'End date': endDate ?? 'not set',
    Locations: list(audience.locations),
    'Minimum age': audience.ageMin ?? 'not set',
    'Maximum age': audience.ageMax ?? 'not set',
    Languages: list(audience.languages),
    Keywords: list(audience.keywords),
    Interests: list(audience.interests),
  }
}

// Only a confirmed, strictly lower cap alone may overlap a resume. Show it
// explicitly while leaving the commitment pending for independent readback.
export function pendingReduction(row: Campaign) {
  const set = row.observed?.pendingChange?.set
  return row.pending === 'change' && set?.capMicros && set.capMicros < row.spec.capMicros &&
    Object.keys(set).length === 1 ? set.capMicros : undefined
}

/** The day an ended campaign was over, when this change makes its ads run again. Both what was asked for and what the
 * network last said count, because either can hold the earlier last day. Network days are UTC. */
export function restarts(i: Intent, today: string, observed: Pick<CampaignSpec, 'endDate'> | null = i.op === 'create' ? null : i.row.observed) {
  if (i.op !== 'change' || i.row.status !== 'active' || i.set.endDate === undefined || i.set.endDate !== null && i.set.endDate < today) return null
  return [i.row.spec.endDate, observed?.endDate].find(day => day && day < today) ?? null
}

/** Bind only normalized intent and public routing identifiers. Never include
 * the request envelope, broker configuration, responses or review notes. */
export function summary(i: Intent, today: string, figures: string[] = []) {
  // Only the first empty lookup is named. The later ones move by the hour and would end a request that waits.
  if (i.op === 'close') return {target: {name: `Close purchase ${quote(i.row.spec.name)} as lost`, id: i.row.id}, items: [
    `Broker host ${quote(i.network.source)} (${i.network.name}) · Campaign tag ${quote(i.row.key)}`,
    `Asked for at ${i.row.created.slice(0, 16).replace('T', ' ')} UTC. The answer was lost.`,
    ...(i.row.search ? [`Lookups since ${i.row.search.first.slice(0, 16).replace('T', ' ')} UTC found nothing at the network.`] : []),
    `Hard lifetime cap · ${money(i.row.spec.capMicros, i.row.spec.currency)}. It no longer counts as committed, so more is left for other ads.`,
    'What it cost stays unknown. Trivet looks once more first and goes on looking every hour. If the purchase turns up, its cap counts again at once and the owner is told.',
    'Nothing is sent to buy, change or stop, and nothing is bought again.',
  ]}
  const row = i.op === 'create' ? undefined : i.row
  const spec = i.op === 'create' ? i.spec : i.op === 'change' ? i.next : i.row.spec
  const ended = restarts(i, today)
  const items = [
    'The answer of the ad network can get lost. The campaigns page then says that this is not confirmed until the agent has checked it there.',
    `Broker host ${quote(i.network.source)} (${i.network.name}) · Campaign tag ${quote(i.op === 'create' ? i.key : i.row.key)}`,
    ...(row ? [`Campaign revision ${row.revision} · Broker ID ${row.networkId ? quote(row.networkId) : 'unconfirmed'}`,
      `Now · ${row.status}${row.pending ? `, and a ${row.pending} is not confirmed yet` : ''}`] : []),
    `After a yes · ${outcome(i, ended)}`,
  ]
  // The approver can answer weeks after the dates were proposed. The first line is true on any day. The second one changes
  // the request once there is nothing left to run, so an old yes no longer buys it.
  if (i.op === 'create' && spec.startDate) items.push(`A yes after ${spec.startDate} still asks the ad network for these dates. The network starts it late or refuses it. If it refuses, nothing is bought.`)
  if (i.op === 'create' && spec.endDate && spec.endDate < today) items.push(`The end date ${spec.endDate} is over, so there is nothing left to run.`)
  const target = {name: `${i.op[0].toUpperCase() + i.op.slice(1)} campaign ${quote(spec.name)}`, ...(row ? {id: row.id} : {})}
  if (i.op === 'pause' || i.op === 'stop') return {target, items}
  if (ended) items.push(`This campaign ended on ${ended}. The later end date makes its ads run again.`)

  const increase = i.op === 'create' ? spec.capMicros : i.op === 'change' ? spec.capMicros - i.row.spec.capMicros : 0
  // The door formats amount to currency precision. Never headline a real
  // increase as zero, even if only one micro is being committed.
  const digits = currencyDigits(spec.currency)
  const rounded = increase > 0 ? Math.round(increase / 10 ** (6 - digits)) / 10 ** digits : 0
  if (increase > 0) {
    const finer = beyondMinor(increase, spec.currency)
    items.push(`Exact ${row ? 'cap increase' : 'commitment'} · ${money(increase, spec.currency)}.${finer && rounded ? ' Amount above is rounded.' : ''}`)
    if (finer) {
      const units = minorUnits(increase, spec.currency)
      items.push(`Policy counts it as ${spec.currency} ${(units / 10 ** digits).toFixed(digits)}, rounded up (${units.toLocaleString('en')} minor units).`)
    }
  }
  items.push(...figures)
  if (i.op === 'change') items.push('Changes · ' + Object.keys(i.set).sort().map(field => names[field] ?? field).join(', '))
  const cap = i.op === 'resume' && pendingReduction(i.row)
  // Neither request commits new money, but ads that run again spend. A later end date carries the last read spend among its figures.
  if (ended || i.op === 'resume') items.push(`The ads can spend what is left of the hard lifetime cap of ${money(cap || spec.capMicros, spec.currency)}.${figures.length ? '' : ' The campaigns page shows what is spent.'}`)
  if (cap) items.push('Resume only at the lower broker cap. Reserve the full commitment until readback.')
  const before = row && fields(row.spec)
  const after = fields(cap ? {...spec, capMicros: cap} : spec)
  for (const label of Object.keys(after) as (keyof typeof after)[]) {
    if (before && before[label] !== after[label]) {
      items.push(`${label} (current) · ${before[label]}`, `${label} (proposed) · ${after[label]}`)
    } else items.push(`${label}${before ? ' (unchanged)' : ''} · ${after[label]}`)
  }
  // The words of the ad come first for whoever decides. The lines below still name every setting.
  const words = i.op !== 'change' || i.set.creative ? {text: `Headline ${quote(spec.creative.headline)}\nBody ${quote(spec.creative.body)}`} : {}
  return {target, items, ...words,
    ...(rounded ? {amount: {value: rounded, currency: spec.currency}} : {})}
}
