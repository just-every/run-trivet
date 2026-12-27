import type { Imported, Match, Submission } from '../model.ts'
import { credited } from '../credited.ts'
import { balances } from '../evidence/owed.ts'
import { withoutAd } from '../evidence/reconcile.ts'
import { readSaved } from '../evidence/source.ts'
import { coverage } from './coverage.ts'
import { cohortDates } from './reasons.ts'
import { unreplaced } from './revisit.ts'
import { unsettled } from './unsettled.ts'

export type SavedMonth = Awaited<ReturnType<typeof lookBack>>['months'][number]

/** What some rows came to. Money stays in its own currency, null if the file names none. */
function came(matches: Match[], owedMicros: number|null) {
  const received = new Map<string|null,number>()
  for (const {currency,net} of matches) if (net) received.set(currency || null,(received.get(currency || null) ?? 0)+net)
  return {qualified:matches.filter(match => match.qualified).length,won:matches.filter(match => match.won).length,owedMicros,
    received:[...received].map(([currency,micros]) => ({currency,micros})).filter(({micros}) => micros)}
}

/** Every current comparison between two months, small enough to read a year in one answer. */
export async function lookBack(db: D1Database, from: string, to: string, most = 36) {
  const {results} = await db.prepare(`SELECT id FROM trivet_decisions
    WHERE month>=? AND month<=? AND ${unreplaced} ORDER BY month,rowid LIMIT ?`).bind(from,to,most+1).all<{id: string}>()
  // What the old files said about themselves holds for every month of an import, so it is told once for each, the newest last.
  const imports = new Map<string,Imported>(), payments = new Map<string,number>()
  const line = ({id,recorded,snapshot,sources}: {id: string; recorded: string; snapshot: string; sources: string}) => {
    const input = () => JSON.parse(sources) as Submission, report = readSaved(snapshot,input)
    const {owed,uncertain} = balances(report), open = unsettled(report,input,payments,uncertain)
    const {period,history,evidence,campaigns,imported} = report
    if (imported) imports.set(imported.id,imported)
    const data = coverage(period.currency,history,evidence), money = data.values.get(period.currency)!
    const other = [...data.values].map(([currency,{matched,unresolved,noAd}]) => ({currency,micros:Number(matched.net+unresolved.net+noAd.net)}))
      .filter(({currency,micros}) => currency !== period.currency && micros)
    const {immature,completeOn} = cohortDates(period), owes = (campaign: string) => owed && (owed.get(campaign) ?? 0)
    // Counted in the month too, and known to belong to no ad, so no ad can still claim it.
    const without = evidence.matches.filter(withoutAd), named = evidence.matches.filter(match => match.names)
    const ran = new Set(campaigns.map(({campaign}) => campaign))
    return {
      month:period.month,account:period.account,currency:period.currency,id,recorded,asOf:period.asOf,...(immature ? {notFinished:{until:completeOn}} : {}),...(imported ? {imported:imported.source} : {}),
      spendMicros:history.spend,accountMicros:period.controlMicros,...(history.incompleteSpend ? {incompleteSpend:true} : {}),
      qualified:data.matchedQualified+data.unresolvedQualified+data.noAdQualified,receivedMicros:Number(money.matched.net+money.unresolved.net+money.noAd.net),
      ...(other.length ? {otherReceived:other} : {}),
      // Without a column for money received, nobody knows what came in or is still to come.
      ...(evidence.noPayments ? {noPayments:true} : {}),
      // Counted in the month and credited to no campaign below: nobody knows the ad, it had no spend in this month, or the money is in another currency than the spend.
      uncredited:{qualified:data.unresolvedQualified,
        won:[...data.unresolved,...evidence.attributed.filter(({campaign}) => data.withoutSpend.includes(campaign))].reduce((sum,{totals}) => sum+totals.won,0),
        owedMicros:owed && [...owed].reduce((sum,[campaign,micros]) => campaign === 'none' || ran.has(campaign!) ? sum : sum+micros,0),
        received:[...data.values].map(([currency,{unresolved}]) => ({currency:currency || null,micros:Number(unresolved.net)})).filter(({micros}) => micros)},
      // The part of it whose rows name a campaign all the same.
      ...(named.length ? {uncreditedByCampaign:[...new Set(named.map(match => match.names!))].map(campaign =>
        ({campaign,...came(named.filter(match => match.names === campaign),ran.has(campaign) ? 0 : owes(campaign))}))} : {}),
      ...(without.length ? {noAdBrought:came(without,owes('none'))} : {}),
      withheld:(evidence.exceptions?.length ?? 0)+(evidence.withheldQualified?.length ?? 0),
      // How far the withheld figures and the money without an ad can still move the sum of one ad.
      ...(open.length ? {unsettled:open} : {}),
      // No sales record names this campaign, or only one in doubt. That is not a count of zero.
      campaigns:campaigns.map(c => {
        const outcome = data.attributed.get(c.campaign), paid = outcome?.currency === period.currency && !evidence.noPayments
        return {campaign:c.campaign,name:c.name,spendMicros:c.cost,clicks:c.clicks,reportedConversions:c.conversions,
          qualified:outcome ? c.qualified : null,won:outcome ? c.won : null,receivedMicros:paid ? c.net : null,owedMicros:paid ? owes(c.campaign) : null}
      }),
    }
  }
  // A second comparison of the same month is a second row. Narrow the dates when complete is false.
  // Three years of large comparisons do not fit in memory together, so they are read four at a time.
  const ids = results.slice(0,most).map(({id}) => id), months: ReturnType<typeof line>[] = []
  for (let i = 0; i < ids.length; i += 4) {
    const some = ids.slice(i,i+4)
    const rows = await db.prepare(`SELECT id,recorded,snapshot,sources FROM trivet_decisions WHERE id IN (${some.map(() => '?')}) ORDER BY month,rowid`)
      .bind(...some).all<Parameters<typeof line>[0]>()
    months.push(...rows.results.map(line))
  }
  // A decision on an old month carries its import along, so an import is as old as the first month it saved.
  const since = imports.size ? (await db.prepare(`SELECT json_extract(snapshot,'$.imported.id') AS id FROM trivet_decisions
    WHERE json_extract(snapshot,'$.imported.id') IN (SELECT value FROM json_each(?)) GROUP BY 1 ORDER BY min(recorded),min(rowid)`)
    .bind(JSON.stringify([...imports.keys()])).all<{id: string}>()).results : []
  return {from,to,complete:results.length <= most,...(months.some(month => month.campaigns.some(c => c.reportedConversions)) ? {reportedConversionsNote:credited} : {}),
    ...(since.length ? {imports:since.map(({id}) => imports.get(id)!)} : {}),months}
}
