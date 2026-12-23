import { unreplaced } from '../decision/revisit.ts'
import { tagKey } from './visits.ts'

// What a campaign bought outside Trivet cost, from the months saved here. A month that is taken out again, or replaced
// by a newer version, is no longer read, and of two comparisons of one month only the newest counts.
interface Month { account: string; month: string; currency: string; whole: number }
interface Cost { account: string; month: string; campaign: string; name: string; cost: number | null }
export type SavedSpend = {account: string; currency: string; micros: number} | {why: string}
type Label = {source: string | null; campaign: string | null}

const monthsOf = (from: string, last: string) => {
  const months = []
  for (let at = from.slice(0, 7); at <= last.slice(0, 7); at = new Date(Date.UTC(+at.slice(0, 4), +at.slice(5), 1)).toISOString().slice(0, 7)) months.push(at)
  return months
}

/**
 * Spend by label, for labels Trivet bought nothing under. A label takes a saved campaign when utm_campaign is exactly that
 * campaign's ID or name. `bought` are the network IDs of campaigns bought here: their spend is already on a line.
 */
export async function savedSpend(db: D1Database, from: string, to: string, labels: Label[], bought: string[]) {
  const found = new Map<string, SavedSpend>(), last = new Date(Date.parse(to) - 864e5).toISOString().slice(0, 10)
  const wanted = [...new Set(labels.flatMap(label => label.campaign ? [label.campaign] : []))]
  if (!wanted.length) return found
  const window = monthsOf(from, last), heads = `heads AS (SELECT max(rowid) AS position FROM trivet_decisions
      WHERE month>=? AND month<=? AND ${unreplaced} GROUP BY account,month),
    months AS (SELECT d.rowid AS position,d.account,d.month,json_extract(d.snapshot,'$.period.currency') AS currency,
      coalesce(json_extract(d.snapshot,'$.history.incompleteSpend'),0)=0 AND json_extract(d.snapshot,'$.history.variance')=0 AS whole
      FROM heads JOIN trivet_decisions d ON d.rowid=heads.position)`
  const [held, matched] = await db.batch([
    db.prepare(`WITH ${heads} SELECT account,month,currency,whole FROM months`).bind(window[0], window.at(-1)),
    db.prepare(`WITH ${heads}, costs AS MATERIALIZED (SELECT months.account,months.month,json_extract(c.value,'$.campaign') AS campaign,
        trim(json_extract(c.value,'$.name')) AS name,json_extract(c.value,'$.cost') AS cost
        FROM months JOIN trivet_decisions d ON d.rowid=months.position, json_each(d.snapshot,'$.history.campaigns') c)
      SELECT * FROM costs WHERE campaign NOT IN (SELECT value FROM json_each(?3)) AND (account,campaign) IN (
        SELECT account,campaign FROM costs WHERE campaign IN (SELECT value FROM json_each(?4)) OR name IN (SELECT value FROM json_each(?4)))`)
      .bind(window[0], window.at(-1), JSON.stringify(bought), JSON.stringify(wanted)),
  ])
  const months = held.results as unknown as Month[], costs = matched.results as unknown as Cost[]
  for (const label of labels) if (label.campaign) {
    const ids = new Set(costs.filter(row => row.campaign === label.campaign || row.name === label.campaign).map(row => JSON.stringify([row.account, row.campaign])))
    if (!ids.size) continue
    const rows = costs.filter(row => ids.has(JSON.stringify([row.account, row.campaign])))
    const accounts = new Set(rows.map(row => row.account)), [account] = accounts
    // The same campaign can answer to two labels, by its ID and its name or under two sources. Nobody can say how to split it.
    const names = new Set(rows.flatMap(row => [row.campaign, row.name]))
    const claims = labels.filter(other => other.campaign && names.has(other.campaign)).length
    const own = months.filter(row => row.account === account), missing = window.filter(month => !own.some(row => row.month === month))
    // What a month lacks against its account total can belong to any campaign, also to one that has a row.
    const short = own.flatMap(row => row.whole ? [] : [row.month]).sort()
    const why = accounts.size > 1 ? 'campaigns of more than one saved ad account answer to this label'
      : claims > 1 ? 'more than one label here answers to the same saved campaign'
      : !from.endsWith('-01') || !to.endsWith('-01') ? 'saved months count only when the window runs from the first of a month to the first of a month'
      : missing.length ? `the saved months lack ${missing.join(', ')}`
      : short.length ? `the saved campaign costs do not add up to the account total for ${short.join(', ')}`
      : new Set(own.map(row => row.currency)).size > 1 || rows.some(row => row.cost === null) ? 'the saved months do not hold its whole cost' : null
    const micros = rows.reduce((sum, row) => sum + (row.cost ?? 0), 0)
    found.set(tagKey(label.source, label.campaign), why ? {why}
      : Number.isSafeInteger(micros) ? {account, currency: own[0].currency, micros} : {why: 'its saved cost is too large to state exactly'})
  }
  return found
}
