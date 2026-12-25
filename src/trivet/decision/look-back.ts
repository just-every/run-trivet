import type { Imported, Match, Report } from '../model.ts'
import { credited } from '../credited.ts'
import { stillOwed } from '../evidence/owed.ts'
import { withoutAd } from '../evidence/reconcile.ts'
import { coverage } from './coverage.ts'
import { cohortDates } from './reasons.ts'
import { unreplaced } from './revisit.ts'

export type SavedMonth = Awaited<ReturnType<typeof lookBack>>['months'][number]

/** Every current comparison between two months, small enough to read a year in one answer. */
export async function lookBack(db: D1Database, from: string, to: string, most = 36) {
  const {results} = await db.prepare(`SELECT id FROM trivet_decisions
    WHERE month>=? AND month<=? AND ${unreplaced} ORDER BY month,rowid LIMIT ?`).bind(from,to,most+1).all<{id: string}>()
  // What the old files said about themselves holds for every month of an import, so it is told once for each, the newest last.
  const imports = new Map<string,{since: string; imported: Imported}>()
  const line = ({id,recorded,snapshot}: {id: string; recorded: string; snapshot: string}) => {
    const {period,history,evidence,campaigns,imported} = JSON.parse(snapshot) as Report
    if (imported && !(imports.get(imported.id)?.since! <= recorded)) imports.set(imported.id,{since:recorded,imported})
    const data = coverage(period.currency,history,evidence), money = data.values.get(period.currency)!
    const other = [...data.values].map(([currency,{matched,unresolved}]) => ({currency,micros:Number(matched.net+unresolved.net)}))
      .filter(({currency,micros}) => currency !== period.currency && micros)
    const owed = stillOwed({period,evidence}), {immature,completeOn} = cohortDates(period)
    // Counted in the month too, and known to belong to no ad, so no ad can still claim it.
    const elsewhere = evidence.matches.filter(withoutAd), of = (value: (match: Match) => number) => elsewhere.reduce((sum,match) => sum+value(match),0)
    const paid = (code: string|null) => of(({currency,net}) => (currency || null) === code ? net : 0)
    const noAd = {qualified:of(match => Number(match.qualified)),won:of(match => Number(match.won)),receivedMicros:paid(period.currency),owedMicros:owed.get('none') ?? 0}
    return {
      month:period.month,account:period.account,currency:period.currency,id,recorded,asOf:period.asOf,...(immature ? {notFinished:{until:completeOn}} : {}),...(imported ? {imported:imported.source} : {}),
      spendMicros:history.spend,accountMicros:period.controlMicros,...(history.incompleteSpend ? {incompleteSpend:true} : {}),
      qualified:data.matchedQualified+data.unresolvedQualified,receivedMicros:Number(money.matched.net+money.unresolved.net),
      ...(other.length ? {otherReceived:other} : {}),
      // Counted in the month and credited to no campaign below: nobody knows the ad, or the money is in another currency than the spend.
      uncredited:{qualified:data.unresolvedQualified-noAd.qualified,
        won:[...evidence.unresolved,...evidence.attributed.filter(({campaign}) => data.withoutSpend.includes(campaign))].reduce((sum,{totals}) => sum+totals.won,0)-noAd.won,
        owedMicros:[...owed].reduce((sum,[campaign,micros]) => campaigns.some(c => c.campaign === campaign) ? sum : sum+micros,0)-noAd.owedMicros,
        received:[...data.values].map(([currency,{unresolved}]) => ({currency:currency || null,micros:Number(unresolved.net)-paid(currency || null)})).filter(({micros}) => micros)},
      ...(elsewhere.length ? {noAdBrought:noAd} : {}),
      withheld:(evidence.exceptions?.length ?? 0)+(evidence.withheldQualified?.length ?? 0),
      // No sales record names this campaign, or only one in doubt. That is not a count of zero.
      campaigns:campaigns.map(c => {
        const outcome = data.attributed.get(c.campaign)
        return {campaign:c.campaign,name:c.name,spendMicros:c.cost,clicks:c.clicks,reportedConversions:c.conversions,
          qualified:outcome ? c.qualified : null,won:outcome ? c.won : null,receivedMicros:outcome?.currency === period.currency ? c.net : null,
            owedMicros:outcome?.currency === period.currency ? owed.get(c.campaign) ?? 0 : null}
      }),
    }
  }
  // A second comparison of the same month is a second row. Narrow the dates when complete is false.
  // Three years of large comparisons do not fit in memory together, so they are read four at a time.
  const ids = results.slice(0,most).map(({id}) => id), months: ReturnType<typeof line>[] = []
  for (let i = 0; i < ids.length; i += 4) {
    const some = ids.slice(i,i+4)
    const rows = await db.prepare(`SELECT id,recorded,snapshot FROM trivet_decisions WHERE id IN (${some.map(() => '?')}) ORDER BY month,rowid`)
      .bind(...some).all<Parameters<typeof line>[0]>()
    months.push(...rows.results.map(line))
  }
  return {from,to,complete:results.length <= most,...(months.some(month => month.campaigns.some(c => c.reportedConversions)) ? {reportedConversionsNote:credited} : {}),...(imports.size ? {imports:[...imports.values()].sort((a,b) => a.since < b.since ? -1 : 1).map(({imported}) => imported)} : {}),months}
}
