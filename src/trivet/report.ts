import type { Decision, Report, Submission } from './model.ts'
import type { Version } from './revisions.ts'
import { byCampaign, comparison, findings, matchSales, measures, tieOut } from './close/evidence.ts'
import { headline } from './decision/finding.ts'
import { decisionView } from './close/decision.ts'
import { amount, escape, monthLabel } from './close/format.ts'
import { steps, tracker } from './close/tracker.ts'

function history(id:string, versions:Version[]) {
  const number = versions.findIndex(v=>v.id===id)+1
  return `<details class="switcher"><summary>${versions[number-1]?.current?'Current':'Earlier'} · Revision ${number} of ${versions.length} · Sales through ${escape(versions[number-1]?.asOf)}</summary>
    ${versions.map((v,i)=>`<a href="/app?id=${v.id}" ${id===v.id?'aria-current="page"':''}>${v.current?'Current · ':''}${i?'':'Original · '}Revision ${i+1} · Sales through ${escape(v.asOf)} · ID ${v.id.slice(0,8)} · ${escape(v.actor)} · ${escape(v.recorded.slice(0,16).replace('T',' '))} UTC</a>`).join('')}
    </details>`
}

function imported({imported,evidence}:Report) {
  if (!imported) return ''
  const {undated:{rows,received}} = imported
  const money = received.map(({currency,micros})=>micros===null||!currency?'an amount nobody could read':amount(currency)(micros)).join(' and ')
  return `<p class="note"><strong>Imported</strong> from ${escape(imported.source)}. These are the figures in those files. Trivet did not observe them.${
    imported.notes?' '+escape(imported.notes):''}${rows?` The same files hold ${rows} sales ${rows===1?'row':'rows'} with no inquiry date${money?', '+escape(money)+' received':''}. ${rows===1?'It counts':'They count'} in no month.`:''}${
    evidence.matches.length?'':' No inquiries were supplied for this month.'}</p>`
}

function sources(input:Submission,open:boolean) {
  return `<details ${open?'open':''}><summary>Source exports</summary>
    <h3>Ad campaigns</h3><pre tabindex="0">${escape(input.historyCsv)}</pre>
    <h3>CRM and payments</h3><pre tabindex="0">${escape(input.evidenceCsv)}</pre></details>`
}

function actions({id,report}:Decision,step:number,editing:boolean,current:boolean) {
  const url = '/app?id='+id
  const post = (action:string)=>`<form method="post" enctype="multipart/form-data" action="${url}&amp;action=${action}">`
  return `<footer class="tools">
    ${current?`<a class="secondary" href="${url}&amp;revise">Revise sources</a>`:''}
    <a class="secondary" href="${url}&amp;csv">Export comparison</a>
    <details class="more"><summary>More</summary>
      <a href="${url}&amp;step=1&amp;sources#exports">View source exports</a>
      ${current?`<a href="${url}&amp;window&amp;revise#windowDays">Change attribution window</a>`:''}
      <a href="https://run-trivet.com/docs/move-in#import-handover" rel="noreferrer">Import handover · Agent instructions</a>
      <details><summary>Restore a revision</summary>
        <p>Restore makes this version’s figures and decision current again. All earlier versions remain available.</p>
        ${post('restore')}<button>Restore this revision</button></form></details>
      ${current?`<details><summary>Remove evidence from a new revision only</summary>
        <p>Remove a CRM and payments row from a new revision only. Earlier records retain the source. The recommendation is recalculated.</p>
        ${post('remove')}<label>Source row<select name="row" required><option value="">Choose a row</option>
        ${[...new Map(report.evidence.matches.map(m=>[m.row,m])).values()].map(m=>`<option value="${m.row}">Row ${m.row} · ${escape(m.receipt||m.deal||m.contact)}</option>`).join('')}
        </select></label><button>Remove from new revision</button></form></details>`:''}
    </details>
    ${editing?`<a href="${url}">Cancel</a><span class="assurance">No money spent · Recording changes no ads.</span>
      <button form="decision">Save decision</button>`:''}
    ${step<5?`<a class="primary" href="${url}&amp;step=${step+1}">Continue to ${steps[step].toLowerCase()} →</a>`:''}
  </footer>`
}

export function renderReport(d:Decision,input:Submission,params:URLSearchParams,versions:Version[]) {
  const {id,report:r,actor,recorded} = d
  const p = r.period
  const step = /^[1-5]$/.test(params.get('step')??'') ? Number(params.get('step')) : 5
  const latest = versions.find(v=>v.current)
  const current = latest?.id === id
  const editing = current && (params.has('edit') || params.get('action')==='decision')
  const account = p.account.replace(/^(\d{3})(\d{3})(\d{4})$/,'$1-$2-$3')
  function body() {
    switch(step) {
      case 1: return `<p>Report extracted ${escape(p.extracted)} · Sales through ${escape(p.asOf)}</p>
        ${findings(r)}<div id="exports">${sources(input,params.has('sources'))}</div>`
      case 2: return tieOut(r,true)+findings(r)
      case 3: return matchSales(d,Number(params.get('row')),current)
      case 4: return comparison(d)+byCampaign(d)
      default: return decisionView(d,editing,current)
    }
  }
  const when = new Date(recorded).toLocaleDateString('en-US',{weekday:'short',timeZone:'UTC'})
  return `<div class="between"><strong class="overline">Close ${monthLabel(p.month)}</strong>${history(id,versions)}</div>
    ${current ? `<h1>${escape(headline(r))}</h1>` : `<div class="between"><h1>Earlier comparison</h1>
      ${latest ? `<a class="primary" href="/app?id=${latest.id}">Open current comparison</a>` : ''}</div>
      <p>At the time of this save · ${escape(headline(r))}</p>`}
    <p class="lede">${monthLabel(p.month)} · ${escape(p.currency)} · Account ${escape(account)} · Sales through ${escape(p.asOf)}</p>
    ${imported(r)}${measures(r)}${tracker(step,d)}
    <article class="panel">${step===5?'':`<h2>${steps[step-1]}</h2>`}${body()}
    ${actions(d,step,step===5 && editing,current)}
    <div class="ledger">${escape(p.qualification)} · ${p.windowDays} days from interaction · ${escape(p.timeZone)}
    <br>Recorded by ${escape(actor)} · ${when} ${escape(recorded.slice(0,10))} · ${escape(recorded.slice(11,19))} UTC</div></article>`
}
