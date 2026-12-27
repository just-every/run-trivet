import type { Source } from './source-error.ts'
import type { Submission, Decision } from './model.ts'
import type { Summary } from './store.ts'
import { renderReport } from './report.ts'
import { escape, monthLabel } from './close/format.ts'
import { tracker } from './close/tracker.ts'
import type { Version } from './revisions.ts'
import { iconHead } from '../base/icon-head.ts'

const columns = ['Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions',
  'Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency']

const labels = { historyCsv:'Ad campaigns',evidenceCsv:'CRM and payments',accountCsv:'Account totals' }
type Problem = {message:string; source?:Source; values?:Record<string,string>}

function intake(data?: Submission|Record<string,string>, source?: Source, originalId?: string) {
  const field = (key: string, title: string, value = '', type = 'text', attrs = '') =>
    `<label>${title}<input id="${key}" type="${type}" name="${key}" value="${escape(value)}" ${attrs} required></label>`
  return `<form action="/app${originalId ? '?id='+escape(originalId)+'&amp;revise' : ''}" method="post" enctype="multipart/form-data">
  <h2>Import spend</h2><fieldset><legend>Reporting period</legend><div class="fields">
  ${field('account', 'Ad account ID', data?.account)}
  ${field('month', 'Interaction month', data?.month, 'month')}
  ${field('control', 'Account spend', data && 'controlMicros' in data ? String(Number(data.controlMicros)/1e6) : data?.control, 'number', 'min="0" step="0.000001"')}
  ${field('currency', 'Currency', data?.currency ?? 'USD', 'text', 'maxlength="3"')}
  ${field('timeZone', 'Account time zone', data?.timeZone ?? 'America/New_York')}
  ${field('extracted', 'Report extracted', data?.extracted, 'date')}
  ${field('asOf', 'Sales as of', data?.asOf, 'date')}
  ${field('windowDays', 'Attribution days', String(data?.windowDays ?? 90), 'number', 'min="1" max="3650"')}
  </div>${field('qualification','Qualification rule and version',data?.qualification,'text','maxlength="300" placeholder="e.g. Sales accepted after discovery · v2"')}
  </fieldset>
  <fieldset><legend>Source exports</legend>
  <p>Use dated UTF-8 CSV files. Keep identifiers, dates and amounts. Omit names, email addresses and unrelated columns.</p>
  <div class="sources">${(['historyCsv','evidenceCsv'] as const).map((key,i) =>
    `<section><label>${labels[key]}<input type="file" name="${key}" accept=".csv,text/csv"></label>
    <details ${data ? 'open' : ''}><summary>Paste or edit CSV</summary>
    <textarea autocomplete="off" id="${key}" ${key === source ? 'aria-invalid="true" aria-describedby="problem"' : ''} aria-label="${i ? 'Sales' : 'Spend'} CSV" name="${key}Text" rows="6" spellcheck="false">${escape(data?.[key] ?? '')}</textarea></details>
    <details><summary>Column headings</summary><code>${columns[i].split(',').map(name => `<span>${name}</span>`).join(',<wbr>')}</code></details></section>`).join('')}</div>
  <p>Files replace pasted text. Use YYYY-MM-DD dates, decimal amounts and a distinct payment ID for each refund with a negative amount. Leave unknown fields blank.</p>
  </fieldset><button>Reconcile and save</button> <small>Records a new comparison. No ad network changes.</small></form><p>No ad history yet? <a href="/app?budgets">Start a budget draft</a></p>`
}

export function workspacePage(name: string, content: string, section: 'entry'|'drafts'|'campaigns'|'form'|'report', history: boolean) {
  const planning = section === 'entry' || section === 'drafts' || section === 'campaigns'
  const current = 'aria-current="page"'
  const icons = [
    'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
    'M12 1q1 10 11 11-10 1-11 11Q11 13 1 12 11 11 12 1z',
    'M3 9v6h4l9 5V4L7 9zM20 9v6',
  ]
  const icon = (i:number)=>`<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"><path d="${icons[i]}"/></svg>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(name)} · Paid advertising</title>${iconHead}<link rel="stylesheet" href="/rer-theme.css"><link rel="stylesheet" href="/trivet.css"><link rel="stylesheet" href="/rer-business.css"></head>
    <body><header><nav><a class="brand" href="/app"><img src="/brand/trivet-lockup.svg" alt="">${escape(name)}</a>
    <div class="sections"><a href="${history ? '/app' : '/app?new'}" ${planning ? '' : current}>${icon(0)}Comparisons</a>
    <a href="/app?budgets" ${planning && section !== 'campaigns' ? current : ''}>${icon(1)}Budget drafts</a>
    <a href="/app?campaigns" ${section === 'campaigns' ? current : ''}>${icon(3)}Campaigns</a>
    <a href="/agents">${icon(2)}Agents</a></div>
    ${section!=='entry'?'<a class="new" href="/app?new">New comparison</a>':''}</nav></header>
    <main>${planning?'<div class="panel planning">'+content+'</div>':content}</main></body></html>`
}

const allMonths = '<a href="/app?ads">All months by ad <span>What each ad cost and brought over the newest 24 months</span></a>'

export const byAdPage = (name: string, recent: Summary[], content: string) => workspacePage(name,content+savedComparisons(recent),'report',true)

export function changedComparison(name:string, {account,month}:Submission, versions:Version[]) {
  const current = versions.find(v=>v.current)
  return workspacePage(name,`<h1>This comparison changed</h1>
    <p class="lede">${monthLabel(month)} · Account ${escape(account)}</p>
    <p id="problem" role="alert" tabindex="-1" autofocus>Nothing was saved. Check the current figures and any decisions before making your changes again.</p>
    ${current ? `<p>Saved by ${escape(current.actor)} · Sales through ${escape(current.asOf)} · ID ${escape(current.id.slice(0,8))}</p>
      <a class="primary" href="/app?id=${current.id}">Open current comparison</a>` : '<a href="/app">Return to comparisons</a>'}`,'report',true)
}

function savedComparisons(recent: Summary[], selectedId?: string) {
  if (!recent.length) return ''
  const links = recent.map(item => {
    // Match the ID in the URL and CSV. Extend only prefixes shared by another save.
    let length = 8
    while (length < item.id.length && recent.some(other => other.id !== item.id && other.id.startsWith(item.id.slice(0,length)))) length++
    const time = item.recorded.replace('T',' ').replace(/Z$/, ' UTC')
    const latest = recent.find(v => !v.replaced && v.account === item.account && v.month === item.month)
    const status = item.replaced ? 'Replaced by a newer version' : item === latest ? 'Current' : 'Earlier comparison'
    return `<a href="/app?id=${item.id}"${item.id === selectedId ? ' aria-current="page"' : ''}>
      ${escape(item.month)} · ${escape(item.account)} · ID ${escape(item.id.slice(0,length))}
      <span>${status} · ${item.imported ? 'Imported · ' : ''}${escape(item.actor)} · <time datetime="${escape(item.recorded)}">${escape(time)}</time></span></a>`
  })
  return `<aside><h2>Saved comparisons</h2>${allMonths}${links.join('')}</aside>`
}

export function page(name: string, recent: Summary[], record: {decision: Decision; input: Submission}|null, revise: boolean, error?: Problem, params = new URLSearchParams(), versions:Version[] = []) {
  const editing = revise && record && versions.some(v=>v.current && v.id===record.decision.id)
  const view = !editing && record
  const input = error?.values ?? record?.input
  const source = error?.source
  const introduction = editing
    ? `<h1>Revise sources</h1><p class="lede">${new Date(record.input.month+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})} · Saving creates another comparison. The original stays available.</p>`
    : `<h1>${recent.length?'New comparison':'Close your first month'}</h1>
      <p class="lede">Compare a closed month of Google Ads spend with qualified leads and cash collected. Trace gaps before changing a budget.</p>`
  return workspacePage(name,`
    ${error ? `<p id="problem" role="alert" tabindex="-1" autofocus>
      ${source ? `<a href="#${source}">Edit ${labels[source]}</a> · ` : ''}${escape(error.message)}</p>` : ''}
    ${view ? renderReport(view.decision,view.input,params,versions) : introduction + tracker(1) + '<article class="panel intake">'+intake(input,source,record?.decision.id)+'</article>'}
    ${savedComparisons(recent,view ? view.decision.id : undefined)}`,view ? 'report' : 'form',recent.length > 0)
}
