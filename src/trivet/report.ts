import type { Decision, Submission, Outcomes } from './model.ts'

export const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export function renderReport({ id, report, recorded, actor }: Decision, input: Submission) {
  const { period: p, history, evidence, campaigns } = report
  const money = (v: number, currency = p.currency) => !/^[A-Z]{3}$/.test(currency) ? 'Currency unavailable' : new Intl.NumberFormat('en-US', {
    style: 'currency', currency, maximumFractionDigits: 6, minimumFractionDigits: 2,
  }).format(v / 1e6)
  const sum = (k: keyof Outcomes) => campaigns.reduce((n,c) => n + c[k],0)
  const metric = (title: string, value: string, note: string) =>
    `<div><span>${title}</span><strong>${escape(value)}</strong><small>${escape(note)}</small></div>`
  const unknown = evidence.unresolved.find(r => r.currency === p.currency)?.totals
  const matched = sum('net')
  const all = matched + (unknown?.net ?? 0)
  const period = new Date(p.month+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
  const accountTotal = money(p.controlMicros)
  const reconciliation = history.incompleteSpend ? `Provider total ${accountTotal} · Difference incomplete costs`
    : history.variance === 0 ? `Imported spend matches the account total of ${accountTotal}.`
    : `Imported spend is ${money(Math.abs(history.variance))} ${history.variance > 0 ? 'below' : 'above'} the account total of ${accountTotal}.`
  const coverage = !evidence.exceptions?.some(item => item.kind==='net') && all > 0 && matched >= 0 && matched <= all
    ? (100*matched/all).toFixed(1)+'% of known net cash' : 'Net coverage unavailable'
  const notes = new Set([...history.findings,...evidence.findings])
  // Saved reports also describe these same gaps in prose. Keep one display
  // per campaign, without changing the snapshot or its detailed CSV.
  const gaps = new Set(campaigns.map(c => `Campaign ${c.campaign} has no daily figures for ${c.missingDays.join(', ')}.`))
  const lastDay = new Date(p.month+'-01')
  lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0)
  const reasons = report.reasons.filter(line => !notes.has(line) && !line.includes(' micros'))
  const details = (title: string, lines: string[]) => lines.length ? `<details><summary>${title} (${lines.length})</summary><ul>${lines.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''
  return `<h1>${escape(report.recommendation)}</h1>
  <p class="lede">${period} · ${escape(p.currency)} · Account ${escape(p.account)} · Sales through ${escape(p.asOf)}</p>
  <section class="metrics">
  ${metric((history.incompleteSpend ? 'Known campaign spend' : 'Campaign spend')+' · '+period,money(history.spend),money(report.unmatchedSpend)+' without qualified matches')}
  ${metric('Qualified leads',String(sum('qualified')),sum('won')+' won deals'+ (evidence.withheldQualified?.length ? ' · '+evidence.withheldQualified.length+' qualified withheld' : ''))}
  ${metric('Matched net receipts',money(matched),(unknown ? money(unknown.net)+' unresolved net · ' : '')+coverage)}
  </section>
  <section class="callout"><h2>Why this decision</h2>
  ${reasons.slice(0,2).map(r => `<p>${escape(r)}</p>`).join('')}
  ${details('Attribution and limits',reasons.slice(2))}
  <p><b>Revisit ${escape(report.revisit)}</b> · Saving this comparison made no changes to your ads.</p></section>
  <h2>Campaign comparison</h2>
  <p>${escape(reconciliation)} · Extracted ${escape(p.extracted)}</p>
  <div class="scroll" tabindex="0"><table><thead><tr><th>Campaign</th><th>Spend</th><th>Reported conversions</th><th>Qualified</th><th>Cost per lead</th><th>Won</th><th>Booked</th><th>Net</th><th>Return</th></tr></thead>
  <tbody>${campaigns.map((c,i) => `<tr><th><a href="#c${i}">${escape(c.name || c.campaign)}</a></th><td data-label="Spend">${c.cost === null ? '—' : money(c.cost)}</td><td data-label="Reported conversions">${c.conversions ?? '—'}</td><td data-label="Qualified">${c.qualified}</td><td data-label="Cost per lead">${c.costPerQualified == null ? '—' : money(c.costPerQualified)}</td><td data-label="Won">${c.won}</td><td data-label="Booked">${money(c.booked)}</td><td data-label="Net">${money(c.net)}</td><td data-label="Return">${c.returnOnSpend == null ? '—' : c.returnOnSpend.toFixed(2)+'×'}</td></tr>`).join('')}</tbody></table></div>
  <p>Return divides matched net by campaign spend. A dash means unavailable. Missing evidence can hide sales.</p>
  <h2>Unmatched business</h2>
  ${evidence.unresolved.map(({currency,totals:t}) => `<p>${escape(currency)} · ${money(t.net,currency)} net · ${money(t.booked,currency)} booked · ${t.qualified} qualified · ${t.won} won</p>`).join('') || '<p>No unresolved totals in the supplied records.</p>'}
  ${details('Withheld qualified contacts', (evidence.withheldQualified ?? []).map(item =>
    `Records ${item.rows.join(', ')} · ${item.reason}`))}
  ${details('Withheld amounts', (evidence.exceptions ?? []).map(item =>
    `Records ${item.rows.join(', ')} · ${item.reason} · ${item.amounts.map(({currency,micros}) =>
      currency ? money(micros,currency) : String(micros / 1e6) + ' (currency unknown)').join(' or ') || 'Amount unavailable'}`))}
  ${details('Unmatched source rows',evidence.matches.filter(m => m.campaign === null && m.reason).map(m => `Row ${m.row} · ${m.receipt || m.deal || m.contact} · ${money(m.net,m.currency)} · ${m.reason}`))}
  ${details('Source findings',[...history.findings.filter(line => !gaps.has(line)),...evidence.findings])}
  <h2>Evidence by campaign</h2>
  ${campaigns.map((c,i) => `<details><summary>${escape(c.name)} · ${escape(c.campaign)}</summary>
  <div id="c${i}" class="campaign-evidence" tabindex="-1" role="group" aria-label="${escape(c.name || c.campaign)}">
  <p>${c.grain} · Report rows ${escape(c.rows.join(', '))} · Clicks ${c.clicks ?? '—'} · Impressions ${c.impressions ?? '—'}</p>
  ${c.grain === 'monthly' && c.missingDays.length === lastDay.getUTCDate()
    ? '<p>Monthly total only. Daily figures unavailable.</p>' : details('Missing days',c.missingDays)}
  ${evidence.matches.filter(m => m.campaign === c.campaign).map(m => `<p>Row ${m.row} · Click ${escape(m.click || '—')} · Contact ${escape(m.contact || '—')} · Deal ${escape(m.deal || '—')} · Receipt ${escape(m.receipt || '—')} · ${money(m.net,m.currency)}</p>`).join('') || '<p>No confirmed matches.</p>'}</div></details>`).join('')}
  <p>${escape(p.qualification)} · ${p.windowDays} days from interaction · ${escape(p.timeZone)}</p>
  <p>Recorded by ${escape(actor)} · ${escape(recorded)}</p>
  <details><summary>Source exports</summary><pre>${escape(input.historyCsv)}</pre><pre>${escape(input.evidenceCsv)}</pre></details>
  <footer><a class="action" href="/app?id=${id}&amp;revise">Revise sources</a> <a href="/app?id=${id}&amp;csv">Export comparison</a></footer>`
}
