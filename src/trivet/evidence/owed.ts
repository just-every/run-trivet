import type { Match, Report } from '../model.ts'
import { withoutAd } from './reconcile.ts'
import { canCountBooked } from './source.ts'

type Account = Pick<Report, 'period' | 'evidence'>
type Ad = string | null
type Deal = { campaign: Ad; booked: number; paid: number; settled: boolean }

/** Cash of one known order moves together. An unattached payment or refund stands on its own. */
export const orderKey = ({ deal, linkedDeal, row }: Pick<Match, 'deal' | 'linkedDeal' | 'row'>) =>
  deal || linkedDeal ? 'order ' + (deal || linkedDeal) : 'row ' + row

/**
 * Outstanding balances in the currency of the spend. A refund closes an order here.
 * If a payment could settle several orders we cannot tell which customer to chase.
 * Leave those balances out and name their campaigns, keeping other customers' balances.
 */
export function balances({ period, evidence }: Account) {
  const uncertain = new Set<Ad>()
  if (evidence.noPayments || !canCountBooked(evidence)) return { owed: null, uncertain }
  const deals = new Map<string, Deal>(), loose = new Map<string, Set<Ad>>()
  const matches = evidence.matches.map(match => ({ ...match, deal: match.deal || match.linkedDeal,
    campaign: withoutAd(match) ? 'none' : match.campaign ?? match.names ?? null }))
  const inDoubt = new Set((evidence.exceptions ?? []).flatMap(item => item.kind === 'net' ? item.rows : []))
  const receipts = new Map<string, { contacts: Set<string>; orders: Set<string> }>()
  for (const { deal, contact, receipt, campaign, booked, currency } of matches) {
    if (deal && booked) deals.set(deal, { campaign, booked, paid: 0, settled: currency !== period.currency })
    if (!receipt) continue
    const links = receipts.get(receipt) ?? { contacts: new Set<string>(), orders: new Set<string>() }
    if (deal) links.orders.add(deal)
    if (contact) links.contacts.add(contact)
    receipts.set(receipt, links)
  }

  // A shared payment can settle either order. Do not choose one by file order.
  const affected = new Set<string>(), seen = new Set<string>()
  for (const { row, contact, receipt, deal: named, campaign, net, currency } of matches) {
    if (!net && !inDoubt.has(row)) continue
    const linked = receipts.get(receipt)
    if (linked && seen.has(receipt)) continue
    if (linked) seen.add(receipt)
    if (linked && linked.orders.size > 1) {
      for (const id of linked.orders) affected.add(id)
      continue
    }
    const deal = named || linked?.orders.values().next().value
    if (!deal) {
      // The receipt can name its contact on a separate row. Other customers keep their balances.
      for (const id of linked?.contacts.size ? linked.contacts : [contact]) {
        loose.set(id, (loose.get(id) ?? new Set()).add(campaign))
      }
      continue
    }
    const order = deals.get(deal)
    if (order) {
      order.paid += net
      if (net < 0) order.settled = true
      if (inDoubt.has(row) || currency !== period.currency) affected.add(deal)
    }
  }
  const possible = (labels: Set<Ad> | undefined, ad: Ad) => labels && (!ad || labels.has(null) || labels.has(ad))
  for (const { contact, deal } of matches) {
    if (!contact || !deal) continue
    const order = deals.get(deal)
    if (order && possible(loose.get(contact), order.campaign)) affected.add(deal)
  }
  const owed = new Map<Ad, number>()
  for (const [id, { campaign, booked, paid, settled }] of deals) if (!settled && booked > paid) {
    if (affected.has(id) || possible(loose.get(''), campaign)) uncertain.add(campaign)
    else owed.set(campaign, (owed.get(campaign) ?? 0) + booked - paid)
  }
  return { owed, uncertain }
}

/** null without booked sales or payment columns. Unknown ads use the null key and known referrals use "none". */
export function stillOwed(report: Account) {
  return balances(report).owed
}
