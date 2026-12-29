import { defineTool, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { business, type Bindings } from '../../auth.server'
import { campaignAuthority, permit } from '../authority.ts'
import { adNetwork } from '../adbuy/providers.ts'
import { spendWindow } from '../adbuy/spend.ts'
import { allCampaigns } from '../adbuy/store.ts'
import { heldReport } from '../held-read.ts'
import { ordersConnected, orderSums } from './orders.ts'
import { readVisits, visitsGoal, visitsMissing } from './visits.ts'
import { rankedLabels, resultLines, word } from './line.ts'
import { savedSpend } from './saved.ts'

const campaignsRead = 500, usualDays = 28
const later = (day: string, days: number) => new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10)

/** The wall clock a zone shows at an instant, as if it were UTC. */
function wall(instant: number, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'}).formatToParts(instant).map(part => [part.type, part.value]))
  return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`)
}
/** The first instant of a local day. Where clocks skip midnight, that is the moment they jump. */
function startOf(day: string, timeZone: string) {
  const midnight = Date.parse(day)
  const guesses = [-1, 0, 1].map(step => midnight - (wall(midnight + step * 864e5, timeZone) - midnight - step * 864e5))
  const exact = guesses.filter(at => wall(at, timeZone) === midnight).sort((a, b) => a - b)
  return new Date(exact[0] ?? Math.max(...guesses)).toISOString()
}

/** The day a company calls today: its Business setting, else TRIVET_TIME_ZONE, else UTC and said so. */
async function companyZone(env: Bindings) {
  const saved = await business(env).resolve('timezone', env.TRIVET_TIME_ZONE?.trim() || null)
  try { if (typeof saved === 'string') return {timeZone: new Intl.DateTimeFormat('en', {timeZone: saved}).resolvedOptions().timeZone, set: true} } catch {}
  return {timeZone: 'UTC', set: false}
}

function windowOf(args: Record<string, unknown>, today: string) {
  const refuse = (field: string, message: string): never => { throw new ToolRefusal('invalid_arguments', message, {field}) }
  const {from, to} = args as {from?: string; to?: string}
  if (!from && !to) return {from: later(today, 1 - usualDays), to: later(today, 1)}
  if (!from || !to) return refuse(from ? 'to' : 'from', 'Give both from and to, or neither for the last four weeks.')
  for (const [field, value] of [['from', from], ['to', to]]) if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) || later(value, 0) !== value)
    refuse(field, `${field} must be a real date, YYYY-MM-DD.`)
  const days = (Date.parse(to) - Date.parse(from)) / 864e5
  if (days < 1 || days > 366) refuse('to', 'to must be 1 to 366 days after from. The window is [from,to).')
  return {from, to}
}

export function resultsTool(env: Bindings, reader: (ctx: ToolContext) => Promise<void>) {
  const day = {type: 'string', format: 'date'}
  return defineTool({
    name: 'trivet.results.read', title: 'What each advert or letter cost and brought in',
    description: 'Start here for which advert to keep or what a buyer cost. If the past months came from files, such as Meta Ads Manager and a sales sheet, use trivet.decision.list with from and to instead: byAd adds them up. Without arguments it answers for the last four weeks, today included. '
      + 'One line per advert or letter: money spent, visits, requests, paid orders, money received and given back, and oneBuyerCost. says puts the line in a sentence. '
      + 'You supply no records: spend comes from the ad network, visits and requests from the connected analytics tool, orders from the payment tool. '
      + 'For whole calendar months, with decisions:read, a campaign bought elsewhere takes its spend from the saved months. '
      + 'Read unknownSource and gaps before you compare lines: orders without a label are counted there, with the date and a reference of each. null is unknown, never zero. '
      + 'A later payment without a label joins the line of its first order. inheritedPayments and keptInherited say how much of a line that is. A label does not prove that the advert caused it. '
      + 'from and to are the company’s own dates, to exclusive. If something is not connected, connect says what the owner sets once (docs/results.md).',
    scope: 'campaigns:read', readOnly: true, classes: ['sensitive'], clauses: ['ADS-EVIDENCE-001', 'ADS-DECISION-001', 'ADS-AGENT-001'],
    inputSchema: {type: 'object', additionalProperties: false, properties: {from: day, to: day}},
    outputSchema: {type: 'object'}, untrusted: true,
    classify(_args, ctx) {
      permit(ctx.person)
      return [{class: 'sensitive', facts: {kind: 'advertising', measure: 1}}]
    },
    async run(args, ctx) {
      permit(ctx.person)
      const admitted = await campaignAuthority(ctx)
      const check = async () => {
        await reader(ctx)
        if (!admitted || await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed', 'Campaign authority is no longer current.')
      }
      const {timeZone, set} = await companyZone(env)
      const window = windowOf(args, new Date(wall(ctx.now(), timeZone)).toISOString().slice(0, 10)), {from, to} = window
      const instants = {from: startOf(from, timeZone), to: startOf(to, timeZone)}
      const [bought, orders] = await Promise.all([allCampaigns(ctx.db), orderSums(ctx.db, window, instants)])
      const newest = bought.filter(row => row.created < instants.to).sort((a, b) => b.created.localeCompare(a.created))
      const campaigns = newest.slice(0, campaignsRead), {since} = orders
      const wholeOrders = since !== null && since <= instants.from
      await check()
      const wanted = [...new Set([...campaigns.map(row => row.source), ...orders.sums.flatMap(row => row.source ? [row.source] : [])])]
      const [spend, counted] = await Promise.all([
        spendWindow(adNetwork(env), campaigns, from, to, newest.length > campaigns.length),
        readVisits(env, from, later(to, -1), wanted),
      ])
      const visits = counted === 'none' ? null : counted
      const evidence = {campaigns, from: instants.from, spend, visits, orders, wholeOrders}, ranked = rankedLabels(evidence)
      // Saved months are read with decisions:read everywhere else, so an agent without it does not get their figures here.
      const saved = ctx.scopes.includes('decisions:read')
        ? await savedSpend(ctx.db, from, to, ranked.labels.filter(label => !label.bought.length), bought.flatMap(row => row.networkId ? [row.networkId] : [])) : new Map()
      await check()
      const read = resultLines(evidence, ranked, saved)
      const silent = 'coverage' in spend && spend.coverage && 'not_reported' in spend.coverage ? spend.coverage.not_reported : []
      const noVisits = visitsMissing(env), goal = visitsGoal(env), final = 'coverage' in spend && spend.coverage && 'final_through' in spend.coverage ? spend.coverage.final_through : null
      const connect = [
        ...(ordersConnected(env) ? [] : ['Paid orders: the owner saves TRIVET_ORDERS_KEY and gives the payment tool ' + ctx.origin + '/api/orders.']),
        ...(noVisits.length ? ['Visits: the owner saves ' + noVisits.join(', ') + '.'] : []),
        ...(!noVisits.length && !goal ? ['Requests: the owner saves TRIVET_VISITS_GOAL, the goal the website counts for a request.'] : []),
        ...(set ? [] : ['Company day: the owner sets the time zone in the Business settings or as TRIVET_TIME_ZONE.']),
      ]
      const gaps = [
        ...(!since ? ['No paid order has ever arrived, so orders are unknown.'] : wholeOrders ? []
          : [`The first order message arrived on ${since.slice(0, 10)}. Of what was paid before, only orders sent later are known. So a line without an order says unknown, one with orders can be short, and none says what a buyer cost. Start the window on a later day for that.`]),
        ...(orders.heldRefunds ? [`${orders.heldRefunds} refunded ${orders.heldRefunds === 1 ? 'order has' : 'orders have'} no payment on record yet and is in no figure.`] : []),
        ...(read.unknownSource?.paidOrders ? [`${read.unknownSource.paidOrders} paid ${read.unknownSource.paidOrders === 1 ? 'order has' : 'orders have'} no known source. See unknownSource.`] : []),
        ...(spend.as_of === null && campaigns.length ? [`The ad network gave no spend (${spend.reasons.join(', ')}).`] : []),
        ...(silent.length ? [`The ad network gave no figure yet for ${silent.slice(0, 5).map(row => `${word(row.campaign)} on ${row.days.slice(0, 5).join(', ')}${row.days.length > 5 ? ` and ${row.days.length - 5} more days` : ''}`).join('; ')}${silent.length > 5 ? ` and ${silent.length - 5} more` : ''}. Their spend can be short.`] : []),
        ...(final && to > final ? [`Spend from ${final} on can still change.`] : []),
        ...(read.lines.some(line => line.spentFrom === 'saved_months') ? ['Spend from saved months counts days in the time zone of the ad account.'] : []),
        ...(newest.length > campaigns.length ? [`Only the newest ${campaignsRead} campaigns are here.`] : []),
        ...(counted === 'none' ? ['The analytics tool counted no visit at all in this window. Visits and requests stay unknown, in case the website was not measured.'] : []),
        ...(!noVisits.length && !counted ? ['The analytics tool gave no usable answer, so visits and requests are unknown.'] : []),
        ...(visits && goal && !visits.requests ? [`The goal ${JSON.stringify(goal)} was not counted once in this window. Requests stay unknown until it is seen, in case its name is wrong.`] : []),
        ...(visits?.timeZone && visits.timeZone !== timeZone ? [`Visits use the analytics site’s days (${word(visits.timeZone)}).`] : []),
        ...(timeZone !== 'UTC' && spend.as_of !== null ? ['The ad network reports spend in UTC days, so the first and last day can differ by some hours.'] : []),
      ]
      return {result: await heldReport(ctx, 'trivet.results.read',
        {window: {...window, end: 'exclusive', timeZone}, asOf: new Date(ctx.now()).toISOString(), spendAsOf: spend.as_of, gaps, ...read, connect})}
    },
  })
}
