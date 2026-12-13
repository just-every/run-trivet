import type { Submission, Decision } from './model.ts'
import type { Summary } from './store.ts'
import { renderReport, escape } from './report.ts'

const columns = 'Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency'

function intake(data?: Submission) {
  const field = (key: string, title: string, value = '', type = 'text', attrs = '') =>
    `<label>${title}<input type="${type}" name="${key}" value="${escape(value)}" ${attrs} required></label>`
  return `<form action="/app" method="post" enctype="multipart/form-data">
  <fieldset><legend>Reporting period</legend><div class="fields">
  ${field('account', 'Google Ads customer ID', data?.account)}
  ${field('month', 'Interaction month', data?.month, 'month')}
  ${field('control', 'Account spend', data ? String(data.controlMicros / 1e6) : '', 'number', 'min="0" step="0.000001"')}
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
    `<section><label>${i ? 'CRM and payments' : 'Google Ads campaigns'}<input type="file" name="${key}" accept=".csv,text/csv"></label>
    <details ${data ? 'open' : ''}><summary>Paste or edit CSV</summary>
    <textarea aria-label="${i ? 'Sales' : 'Spend'} CSV" name="${key}Text" rows="6" spellcheck="false">${escape(data?.[key] ?? '')}</textarea></details>
    <p>Column headings</p><code>${i ? columns : 'Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions'}</code></section>`).join('')}</div>
  <p>Files replace pasted text. Use YYYY-MM-DD dates, decimal amounts and a distinct payment ID for each refund with a negative amount. Leave unknown fields blank.</p>
  </fieldset><button>Reconcile and save</button> <small>Records a new comparison. No ad network changes.</small></form>`
}

export function workspacePage(name: string, content: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(name)} · Paid advertising</title><link rel="stylesheet" href="/rer-theme.css"><link rel="stylesheet" href="/trivet.css"><link rel="stylesheet" href="/rer-business.css"><link rel="icon" href="/brand/mark.svg"></head>
    <body><header><nav><a class="brand" href="/app"><img src="/brand/mark.svg" width="36" height="36" alt="">${escape(name)}</a>
    <a href="/agents">Agents</a><a class="action" href="/app?new">New comparison</a></nav></header>
    <main><div class="workspace-links"><a href="/app?budgets">Budget drafts</a><a href="/app">Comparisons</a></div>
    ${content}
    </main></body></html>`
}

export function page(name: string, recent: Summary[], current?: Decision, input?: Submission, error?: string) {
  return workspacePage(name,`
    ${error ? `<p role="alert">${escape(error)}</p>` : ''}
    ${current && input ? renderReport(current,input) : `<h1>Which campaign earned another dollar?</h1>
    <p class="lede">Compare a closed month of Google Ads spend with qualified leads and cash collected. Trace gaps before changing a budget.</p>${intake(input)}`}
    ${recent.length ? `<aside><h2>Saved comparisons</h2>${recent.map(item =>
      `<a href="/app?id=${item.id}">${escape(item.month)} · ${escape(item.account)} <span>${escape(item.actor)} · ${escape(item.recorded.replace('T',' ').slice(0,16))} UTC</span></a>`).join('')}</aside>` : ''}`)
}
