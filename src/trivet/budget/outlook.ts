import { amount } from '../close/format.ts'
import { calendar } from '../history/rows.ts'

/** A campaign that is running now. `spent` is what it was charged by day. An absent day that was reported is a zero. */
export interface Running {
  id: string
  from: string // its first day that can hold spend
  until?: string | null // its last day
  headroomMicros?: number // what its hard cap still allowed after the last reported day
  spent: Map<string, number>
}
const paceDays = 7, fewest = 3

/**
 * Carries the recent daily pace to the end of the month. It is an estimate for whoever decides and changes nothing.
 * `reported` are the days of this month that are over and that the network has reported. `spent` also holds what is
 * known so far of the other days. `availableMicros` is all this spending may cost in the month, null if nobody said.
 * `told` is the last day of the money elsewhere that was taken off it.
 */
export function outlook({month, currency, availableMicros, reported, spent, running, told}: {
  month: string; currency: string; availableMicros: number | null; reported: string[]; spent: Map<string, number>; running: Running[]; told?: string
}) {
  const days = calendar(month), end = days.at(-1)!, basedOn = reported.slice(-paceDays), known = new Set(reported)
  const noLimit = availableMicros === null ? ' No limit for the month is recorded. Save one in outside.limitMicros of a trivet.budget.save draft.' : ''
  if (basedOn.length < fewest) return {status: 'not_enough_to_say' as const, basedOn,
    says: `Not enough to say how long the money lasts. ${basedOn.length} finished ${basedOn.length === 1 ? 'day' : 'days'} of ${month} ${basedOn.length === 1 ? 'is' : 'are'} reported and an estimate needs ${fewest}.${noLimit}`}
  const lines = running.map(line => {
    const own = basedOn.filter(day => day >= line.from)
    return {...line, own: own.length, pace: own.length ? own.reduce((sum, day) => sum + (line.spent.get(day) ?? 0), 0) / own.length : null, left: line.headroomMicros ?? Infinity}
  })
  if (lines.length && lines.every(line => line.pace === null)) return {status: 'not_enough_to_say' as const, basedOn,
    says: `Not enough to say how long the money lasts. No running campaign has a finished day that is reported.${noLimit}`}
  const last = basedOn.at(-1)!, paced = lines.filter(line => line.pace !== null && !(line.until && line.until <= last))
  let total = 0, lastsThrough: string | null = null, over = false
  for (const day of days) {
    total += spent.get(day) ?? 0
    // On a day that is not reported in full each campaign costs its pace, or what is already known of it if that is more.
    if (!known.has(day)) for (const line of paced) {
      const charged = line.spent.get(day) ?? 0, runs = day >= line.from && (!line.until || day <= line.until)
      const cost = Math.max(charged, runs ? Math.min(line.pace!, line.left) : 0)
      line.left -= cost
      total += cost - charged
    }
    if (availableMicros !== null && !over) {
      if (Math.round(total) > availableMicros) over = true
      else lastsThrough = day
    }
  }
  const micros = (value: number) => Math.round(value), text = (value: number) => amount(currency)(Math.round(value / 1e4) * 1e4)
  const dailyPaceMicros = micros(paced.reduce((sum, line) => sum + line.pace!, 0)), monthEndSpendMicros = micros(total)
  const difference = availableMicros === null ? null : availableMicros - monthEndSpendMicros
  const noPace = lines.filter(line => line.pace === null).map(line => line.id), short = paced.filter(line => line.own < fewest).map(line => line.id)
  const capped = paced.some(line => line.left <= 0)
  const pace = `At about ${text(dailyPaceMicros)} a day, the pace of ${basedOn[0]} to ${last},${capped ? ' until a campaign reaches its cap,' : ''}`
  const without = [
    ...(told ? [` Money elsewhere counts as told through ${told}.`] : []),
    ...(noPace.length ? [` It leaves out ${noPace.length} running ${noPace.length === 1 ? 'campaign' : 'campaigns'} with no finished day reported yet.`] : []),
    ...(reported[0] > days[0] ? [` Nothing is reported for the days before ${reported[0]} and nothing is counted for them.`] : []),
  ].join('')
  return {
    status: 'estimate' as const, basedOn, dailyPaceMicros, monthEndSpendMicros,
    lastsThrough: availableMicros === null ? null : lastsThrough, monthEndLeftMicros: difference,
    // Running campaigns whose pace is not in the estimate yet, and those it knows from one or two days only.
    ...(noPace.length ? {noPaceYet: noPace} : {}), ...(short.length ? {fewDays: short} : {}),
    says: (difference === null ? `${pace} the month ends at ${text(monthEndSpendMicros)}.${noLimit}`
      : difference >= 0 ? `${pace} the money lasts through ${end} and ${text(difference)} is left at the end of the month.`
      : `${pace} the money ${lastsThrough === null ? 'is used up on the first day of the month' : lastsThrough <= last ? `was used up after ${lastsThrough}` : `lasts through ${lastsThrough}`} and the month ends ${text(-difference)} over.`) + without,
  }
}
export type Outlook = ReturnType<typeof outlook>
