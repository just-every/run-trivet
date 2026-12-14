import type { Source } from './source-error.ts'
import type { Submission, Decision } from './model.ts'
import type { Summary } from './store.ts'
import { renderReport, escape } from './report.ts'

const columns = ['Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions',
  'Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency']

const labels = { historyCsv:'Google Ads campaigns',evidenceCsv:'CRM and payments' }
type Problem = {message:string; source?:Source; values?:Record<string,string>}

function intake(data?: Submission|Record<string,string>, source?: Source, originalId?: string) {
  const field = (key: string, title: string, value = '', type = 'text', attrs = '') =>
    `<label>${title}<input type="${type}" name="${key}" value="${escape(value)}" ${attrs} required></label>`
  return `<form action="/app${originalId ? '?id='+escape(originalId)+'&amp;revise' : ''}" method="post" enctype="multipart/form-data">
  <fieldset><legend>Reporting period</legend><div class="fields">
  ${field('account', 'Google Ads customer ID', data?.account)}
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
  </fieldset><button>Reconcile and save</button> <small>Records a new comparison. No ad network changes.</small></form>`
}

export function workspacePage(name: string, content: string, section: 'entry'|'drafts'|'form'|'report', history: boolean) {
  const planning = section === 'entry' || section === 'drafts'
  const current = 'aria-current="page"'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(name)} · Paid advertising</title><link rel="stylesheet" href="/rer-theme.css"><link rel="stylesheet" href="/trivet.css"><link rel="stylesheet" href="/rer-business.css"><link rel="icon" href="/brand/mark.svg"></head>
    <body><header><nav><a class="brand" href="/app"><img src="/brand/mark.svg" width="36" height="36" alt="">${escape(name)}</a>
    <div class="sections"><a href="/app?budgets" ${planning ? current : ''}>Budget drafts</a>
    <a href="${history ? '/app' : '/app?new'}" ${planning ? '' : current}>Comparisons</a>
    <a href="/agents">Agents</a></div>
    ${section === 'drafts' || section === 'report' ? '<a class="new" href="/app?new">New comparison</a>' : ''}</nav></header>
    <main>${content}
    </main></body></html>`
}

function savedComparisons(recent: Summary[], currentId?: string) {
  if (!recent.length) return ''
  const links = recent.map(item => {
    // Match the ID in the URL and CSV. Extend only prefixes shared by another save.
    let length = 8
    while (length < item.id.length && recent.some(other => other.id !== item.id && other.id.startsWith(item.id.slice(0,length)))) length++
    const time = item.recorded.replace('T',' ').replace(/Z$/, ' UTC')
    return `<a href="/app?id=${item.id}"${item.id === currentId ? ' aria-current="page"' : ''}>
      ${escape(item.month)} · ${escape(item.account)} · ID ${escape(item.id.slice(0,length))}
      <span>${escape(item.actor)} · <time datetime="${escape(item.recorded)}">${escape(time)}</time></span></a>`
  })
  return `<aside><h2>Saved comparisons</h2>${links.join('')}</aside>`
}

export function page(name: string, recent: Summary[], record: {decision: Decision; input: Submission}|null, revise: boolean, error?: Problem) {
  const current = !revise && record
  const input = error?.values ?? record?.input
  const source = error?.source
  const introduction = revise && record
    ? `<h1>Revise sources</h1><p class="lede">${new Date(record.input.month+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})} · Saving creates another comparison. The original stays available.</p>`
    : `<h1>Which campaign earned another dollar?</h1>
      <p class="lede">Compare a closed month of Google Ads spend with qualified leads and cash collected. Trace gaps before changing a budget.</p>`
  return workspacePage(name,`
    ${error ? `<p id="problem" role="alert" tabindex="-1" autofocus>
      ${source ? `<a href="#${source}">Edit ${labels[source]}</a> · ` : ''}${escape(error.message)}</p>` : ''}
    ${current ? renderReport(current.decision,current.input) : introduction + intake(input,source,record?.decision.id)}
    ${savedComparisons(recent,current ? current.decision.id : undefined)}`,current ? 'report' : 'form',recent.length > 0)
}
