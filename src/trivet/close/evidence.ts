import { credited } from '../credited.ts'
import { coverage, share } from '../decision/coverage.ts'
import { cohortDates } from '../decision/reasons.ts'
import { countedElsewhere, nothingOpen, withoutAd } from '../evidence/reconcile.ts'
import { idText, type Decision, type Match, type Report } from '../model.ts'
import { balances } from '../evidence/owed.ts'
import { amount, campaignLabel, escape, fold, monthLabel, ranges } from './format.ts'

export function measures({period:p,history,evidence,unmatchedSpend}:Report) {
  const data = coverage(p.currency,history,evidence)
  const money = amount(p.currency)
  const {matched,unresolved,noAd} = data.values.get(p.currency)!, counted = data.received(p.currency)
  const ratio = data.completeCash ? share(matched.net,unresolved.net) : null
  const stat = (label:string,figure:string,note:string) => `<div><dt>${label}</dt><dd>${escape(figure)}<small>${escape(note)}</small></dd></div>`
  const coverageNote = ratio===null ? 'Net coverage unavailable'
    : (ratio*100).toFixed(1)+(noAd.net?'% of the net cash an ad could have brought':'% of known net cash')
  const note = [data.pending.size && counted.matched!==null && 'Counted so far',coverageNote,
    noAd.net && money(noAd.net)+' came without an ad'].filter(Boolean).join(' · ')
  const won = data.matchedWon
  const withheld = evidence.withheldQualified?.length ?? 0
  return `<dl class="metrics">
    ${stat(history.incompleteSpend?'Known campaign spend':'Campaign spend',money(history.spend),unmatchedSpend===null?'No Qualified date column':money(unmatchedSpend)+' without qualified matches')}
    ${stat('Qualified leads',String(data.matchedQualified??'—'),(won===null?'Won deals unavailable':won+' won '+(won===1?'deal':'deals'))+(withheld?' · '+withheld+' qualified withheld':''))}
    ${stat('Matched net receipts',evidence.noPayments||counted.matched===null?'—':money(counted.matched),note)}
  </dl>`
}

export function tieOut({period:p,history:h}:Report,full=false) {
  const money = amount(p.currency)
  const total = money(p.controlMicros)
  const message = h.incompleteSpend ? `Provider total ${total} · Difference incomplete costs`
    : h.variance === 0 ? `Imported spend matches the account total of ${total}.`
    : `Imported spend is ${money(Math.abs(h.variance))} ${h.variance>0?'below':'above'} the account total of ${total}.`
  return `${full ? `<dl class="totals">
    <div><dt>${h.incompleteSpend?'Known campaign spend':'Campaigns total'}</dt><dd>${money(h.spend)}</dd></div>
    <div><dt>Provider total</dt><dd>${total}</dd></div>
    <div><dt>Difference <small>Account minus imported</small></dt><dd>${h.incompleteSpend?'—':money(h.variance)+(h.variance===0?' ✓':'')}</dd></div>
    </dl>`:''}<p class="control">${message} · Extracted ${escape(p.extracted)}</p>`
}

export function comparison({report,id}:Decision) {
  const {period:p,history,evidence,campaigns} = report
  const data = coverage(p.currency,history,evidence)
  const money = amount(p.currency)
  const {immature,completeOn} = cohortDates(p), {owed,uncertain} = balances(report), label = campaignLabel(campaigns)
  const receipt = evidence.exceptions?.find(item=>item.pendingCampaign!==undefined)
  const unitCost = new Intl.NumberFormat('en-US',{style:'currency',currency:p.currency})
  const labels = ['Spend','Reported conversions','Qualified','Cost per lead','Won','Booked','Net','Return']
  return `<h3>Campaign comparison</h3><p>This is one month. <a href="/app?ads">See all months by ad</a></p>${immature?`<p><strong>Not finished.</strong> People who first wrote in ${monthLabel(p.month)} can still become qualified leads until ${escape(completeOn)}, and their orders and payments count after that too. A campaign that shows none today can still get some.</p>`:''}<div class="scroll" tabindex="0"><table><thead><tr><th>Campaign</th>
    ${labels.map(label=>`<th>${label}</th>`).join('')}</tr></thead><tbody>
    ${campaigns.map((c,i)=>{
      const bucket = data.attributed.get(c.campaign)
      // No sales record names this campaign, or only one in doubt. That is not a count of zero.
      const native = bucket?.currency===p.currency
      const pending = data.pendingFor(c.campaign)
      const net = native && !evidence.noPayments && (!data.paidOtherwise.has(c.campaign) || data.hasCash(c.campaign)) && c.net !== null
        ? money(c.net)+(pending?' <small>counted so far</small>':'') : '—'
      const cells = [c.cost===null?'—':money(c.cost),c.conversions??'—',bucket?c.qualified??'—':'—',
        c.costPerQualified==null?'—':unitCost.format(c.costPerQualified/1e6),bucket?c.won??'—':'—',native&&c.booked!==null?money(c.booked):'—',
        net,(!bucket||c.returnOnSpend==null?'—':c.returnOnSpend.toFixed(2)+'×')+(native&&owed?.get(c.campaign)?` <small>${money(owed.get(c.campaign)!)}<br>still owed</small>`:'')+(uncertain.has(c.campaign)?' <small>Some balances are unconfirmed</small>':'')]
      return `<tr><th scope="row"><a href="/app?id=${id}&amp;step=4#c${i}">${escape(label(c))}</a></th>${cells.map((v,n)=>
        `<td data-label="${labels[n]}">${v}</td>`).join('')}</tr>`
    }).join('')}</tbody></table></div>
    ${tieOut(report)}
    <p class="note">Return divides matched net by campaign spend, so it counts only what was paid. “Still owed” is booked and not paid yet. A dash means unavailable. Missing evidence can hide sales.${receipt?` ${escape(receipt.reason)}. <a href="/app?id=${id}&amp;step=3&amp;row=${receipt.rows[0]}#source">Check row ${receipt.rows[0]}</a>.`:''}${uncertain.size?' The balances shown leave out orders with uncertain payments or refunds. Check them before asking for payment.':''}${campaigns.some(c=>c.conversions)?' '+credited:''}</p>`
}

export function findings({campaigns,history,evidence}:Report) {
  const compact = new Map(campaigns.map(c=>[`Campaign ${idText(c.campaign)} has no daily figures for ${c.missingDays.join(', ')}.`,
    `Campaign ${idText(c.campaign)} has no daily figures for ${ranges(c.missingDays)}.`]))
  return fold('Source findings',[...history.findings.map(line=>compact.get(line)??line),...evidence.findings])
}

/** Only a repeat of the same association can point back to a matched receipt.
 * A second contact or any other finding still needs review. */
function countedCopies({evidence}:Report) {
  const counted = new Map<string,Match>(), copies = new Map<Match,string>()
  for (const m of evidence.matches) if (m.campaign && m.receipt && (m.net || m.measuredZero)) counted.set(m.receipt,m)
  for (const m of evidence.matches) {
    if (m.campaign !== null || m.reason !== 'Repeated amount for the same ID') continue
    const first = counted.get(m.receipt)
    if (first && first.contact===m.contact && first.deal===m.deal && first.linkedDeal===m.linkedDeal && first.click===m.click)
      copies.set(m,'Already counted on row '+first.row)
  }
  return copies
}

export function openRows(report:Report,copies=countedCopies(report)) {
  const ids = new Set(report.campaigns.map(c=>c.campaign))
  // An inquiry with a known campaign that nobody qualified has nothing left to match, and neither has a customer whom no ad brought.
  return report.evidence.matches.filter(m=>(m.campaign===null && m.reason && !copies.has(m) && !nothingOpen(m.reason)) || (m.campaign!==null && !ids.has(m.campaign)))
}

function pendingRows({evidence}:Report) {
  return new Set(evidence.exceptions?.flatMap(item=>item.pendingCampaign===undefined?[]:item.rows))
}

function trace(rows:Match[], id:string, pending:Set<number>, selected?:number, hasQualification=true, copies?:ReadonlyMap<Match,string>) {
  const labels = ['Click','Contact','Deal','Receipt','Amount','Status']
  const uncounted = hasQualification ? 'Not qualified' : 'Qualification unknown'
  return `<div class="scroll" tabindex="0"><table class="trace"><thead><tr><th>Row</th>${labels.map(label=>`<th>${label}</th>`).join('')}</tr></thead><tbody>${rows.map(m=>{
    const counted = copies?.get(m)
    const status = counted ?? (m.campaign!==null ? m.net<0?'Matched (refund)':'Matched'
      : m.reason?.includes(countedElsewhere) ? 'Counted in another month'
      : nothingOpen(m.reason) ? withoutAd(m)?'No ad':uncounted
      : m.reason?'Unresolved':'No credit')
    return `<tr${selected===m.row?' aria-current="true"':''}><th scope="row"><a href="/app?id=${id}&amp;step=3&amp;row=${m.row}#source">Row ${m.row}</a></th>${[m.click,m.contact,m.deal,m.receipt,counted||pending.has(m.row)?'—':amount(m.currency)(m.net),pending.has(m.row)?status+' · Receipt incomplete':status].map((v,i)=>
      `<td data-label="${labels[i]}">${escape(v||'—')}</td>`).join('')}</tr>`
  }).join('')}</tbody></table></div>`
}

export function matchSales({id,report:r}:Decision,row:number,current=true) {
  const {evidence:e,period:p} = r
  const money = amount(p.currency)
  const copies = countedCopies(r), open = openRows(r,copies), pending = pendingRows(r)
  const net = (m:Match) => pending.has(m.row)?'—':money(m.net,m.currency)
  const selected = row || open[0]?.row || pending.values().next().value
  const focus = e.matches.filter(m=>m.row===selected)
  const data = coverage(p.currency,r.history,e)
  const line = (note:string) => ({currency,totals:t}:typeof data.unresolved[number])=>`<p>${escape(currency)} ${t.net===null?'—':money(t.net,currency)} net · ${t.qualified??'—'} qualified · ${t.won??'—'} won · ${t.booked===null?'—':money(t.booked,currency)} booked${note}</p>`
  const summary = data.unresolved.map(line(''))
  const lead = r.reasons.find(reason=>reason.startsWith('Qualified-lead coverage'))
  return `<h3>Unmatched business</h3>${summary.join('')||'<p>No unresolved totals in the supplied records.</p>'}${data.noAd.map(line('. These customers came without an ad.')).join('')}
    ${lead?`<p>${escape(lead)}</p>`:''}
    <div class="grid"><div><h3>Source rows</h3>${trace(e.matches,id,pending,focus[0]?.row,e.stages?.qualified,copies)}</div>
    ${focus.length ? `<section class="source" id="source" tabindex="-1">${focus.map(m=>`<h3>Row ${m.row} · ${escape(m.receipt||m.deal||m.contact)} · ${escape(copies.get(m) ?? net(m))}</h3>
      <p>${escape(m.reason || (m.campaign?'Campaign '+m.campaign:'No credit on this row.'))}</p>
      ${pending.has(m.row)?'<p>Check the payment date, signed amount and currency for this receipt ID before counting it.</p>':''}`).join('')}
      ${focus.some(m=>m.campaign===null && open.includes(m))?'<p>If somebody finds out which ad it was, correct the sales file. Until then the row stays open. A matching UTM label alone is not enough.</p>':''}
      ${current?`<a href="/app?id=${id}&amp;revise#evidenceCsv">Edit sales evidence</a>`:''}</section>`:''}</div>
    ${fold('Unmatched source rows',open.map(m=>`Row ${m.row} · ${m.receipt||m.deal||m.contact} · ${net(m)} · ${m.reason||'Campaign absent from spend'}`))}
    ${fold('Withheld qualified contacts',(e.withheldQualified??[]).map(x=>`Records ${x.rows.join(', ')} · ${x.reason}`))}
    ${fold('Withheld amounts',(e.exceptions??[]).map(x=>`Records ${x.rows.join(', ')} · ${x.reason} · ${x.amounts.map(a=>a.currency?money(a.micros,a.currency):a.micros/1e6+' (currency unknown)').join(' or ')||'Amount unavailable'}`))}
    ${findings(r)}`
}

export function byCampaign({id,report}:Decision) {
  const pending = pendingRows(report)
  const days = fold('Observed spend in '+escape(report.period.timeZone), (report.history.days ?? [])
    .map(d => `${d.day} · ${d.cost ?? '—'} micros`))
  return `${days}<h3>Evidence by campaign</h3>${report.campaigns.map((c,i)=>{
    const rows = report.evidence.matches.filter(m=>m.campaign===c.campaign)
    return `<section class="evidence" id="c${i}" tabindex="-1"><h4>${c.name ? escape(c.name)+' · ' : ''}${escape(c.campaign)}</h4>
      <p>${c.grain} · Report rows ${c.rows.join(', ')} · Clicks ${c.clicks??'—'} · Impressions ${c.impressions??'—'}</p>
      ${fold('Observed days in '+escape(report.period.timeZone), (c.days ?? []).map(d =>
        `${d.day} · ${d.cost ?? '—'} micros${d.costIncomplete ? ' (incomplete)' : ''} · Clicks ${d.clicks ?? '—'} · Impressions ${d.impressions ?? '—'} · Conversions ${d.conversions ?? '—'}`))}
      ${c.grain==='daily'&&c.missingDays.length?`<p>Missing days · ${escape(ranges(c.missingDays))}</p>`:''}
      ${rows.length?trace(rows,id,pending):'<p>No confirmed matches.</p>'}</section>`
  }).join('')}`
}
