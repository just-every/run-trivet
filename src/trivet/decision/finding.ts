import { amount, monthLabel } from '../close/format.ts'
import type { Report } from '../model.ts'
import { cohortDates } from './reasons.ts'

/** What the page of a month says first. Nobody asked for advice on an imported month, so it states what its files show, with the amount. */
export function headline(report: Report): string {
  const { imported, review, period, history, evidence } = report, money = amount(period.currency)
  if (!imported || review) return report.recommendation
  const doubtful = (evidence.exceptions ?? []).filter(({ kind }) => kind === 'net'), { immature, completeOn } = cohortDates(period)
  if (history.incompleteSpend) return `Some campaign costs are missing. The rows that have one add up to ${money(history.spend)} of ${money(period.controlMicros)}.`
  if (history.variance) return `The campaigns cost ${money(history.spend)}, ${money(Math.abs(history.variance))} ${history.variance > 0 ? 'less' : 'more'} than the account total.`
  if (doubtful.some(item => item.pendingCampaign !== undefined)) return 'A receipt is incomplete. Check its payment date, signed amount and currency before comparing returns.'
  if (doubtful.length) {
    // One row can name the same payment with two amounts. Only the larger one can be missing.
    const micros = doubtful.reduce((sum, { amounts }) => sum + Math.max(0, ...amounts.filter(item => item.currency === period.currency).map(item => item.micros)), 0)
    return `${doubtful.length === 1 ? 'One payment is' : doubtful.length + ' payments are'} in doubt and not counted${micros ? `, up to ${money(micros)}` : ''}.`
  }
  return immature ? `The costs match the account total. New leads can still count until ${completeOn}.` : `The costs of ${monthLabel(period.month)} match the account total, ${money(period.controlMicros)}.`
}
