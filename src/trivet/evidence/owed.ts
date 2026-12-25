import type { Report } from '../model.ts'
import { withoutAd } from './reconcile.ts'

type Deal = { campaign: string | null; booked: number; paid: number; settled: boolean }

/**
 * What customers have not paid yet on their orders, in the currency of the spend: for each campaign, also one that only the rows name,
 * under null for orders whose ad nobody knows and under "none" for those that no ad brought. null if the sales file has no payments at all.
 * An order that was refunded or whose payment is in doubt is left out, because nobody can tell whether anything is still to come.
 */
export function stillOwed({ period, evidence }: Pick<Report, 'period' | 'evidence'>): Map<string | null, number> | null {
  if (evidence.noPayments) return null
  const deals = new Map<string, Deal>(), dealsOf = new Map<string, Set<string>>()
  const matches = evidence.matches.map(match => ({ ...match, campaign: withoutAd(match) ? 'none' : match.campaign ?? match.names ?? null }))
  for (const { contact, deal, campaign, booked, currency } of matches) {
    if (!deal) continue
    if (contact) dealsOf.set(contact, (dealsOf.get(contact) ?? new Set()).add(deal))
    if (booked) deals.set(deal, { campaign, booked, paid: 0, settled: currency !== period.currency })
  }
  const inDoubt = new Set((evidence.exceptions ?? []).flatMap(({ rows }) => rows)), loose = new Map<string | null, number>()
  for (const { row, contact, deal, campaign, net, currency } of matches) {
    if (!net && !inDoubt.has(row)) continue
    // A payment row can name only the customer. With one order it is clear which one was paid.
    const only = dealsOf.get(contact), order = deals.get(deal || (only?.size === 1 ? [...only][0] : ''))
    if (order) {
      order.paid += net
      if (net < 0 || inDoubt.has(row) || currency !== period.currency) order.settled = true
    } else if (net > 0 && currency === period.currency) loose.set(campaign, (loose.get(campaign) ?? 0) + net)
  }
  const owed = new Map<string | null, number>()
  for (const { campaign, booked, paid, settled } of deals.values()) if (!settled && booked > paid)
    owed.set(campaign, (owed.get(campaign) ?? 0) + booked - paid)
  // A payment that names no order can be for any of them.
  for (const [campaign, paid] of loose) if (owed.has(campaign)) owed.set(campaign, Math.max(0, owed.get(campaign)! - paid))
  return owed
}
