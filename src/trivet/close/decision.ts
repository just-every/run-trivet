import { choices, type Decision } from '../model.ts'
import { amount, campaignLabel, escape, fold } from './format.ts'
import { comparison, openRows } from './evidence.ts'
import { coverage } from '../decision/coverage.ts'

const meanings = '<strong>Retain</strong>: it goes on as it is. <strong>Pause</strong>: it should stop. <strong>Bounded experiment</strong>: change it for a while, with a limit on the money and an end date. <strong>Collect better data</strong>: decide later, because too much is still unknown. This records what you decided and changes no ad.'

function edit({report:r,id}:Decision) {
  const label = campaignLabel(r.campaigns)
  return `<form id="decision" class="edit" action="/app?id=${id}&amp;action=decision" method="post" enctype="multipart/form-data">
    ${r.imported&&!r.review?'<p><strong>This month was imported.</strong> Once you save a decision, a later import leaves the month as it is, so sales that come in afterwards no longer change it.</p>':''}
    <p>${meanings}</p>
    ${r.campaigns.map((campaign,i)=>{
      const selected = r.review?.calls.find(c=>c.campaign===campaign.campaign)?.choice
      return `<fieldset><legend>${escape(label(campaign))}</legend><div class="choices">
        ${choices.map(choice=>`<label><input type="radio" name="choice${i}" required value="${choice}" ${choice===selected?'checked':''}><span>${choice}</span></label>`).join('')}</div></fieldset>`
    }).join('')}
    <label>Reasons<textarea name="reasons" maxlength="3000" required rows="3" placeholder="Explain the choices and any limits on a future test.">${escape(r.review?.reasons??'')}</textarea></label>
    <p class="note">Reasons appear in the comparison CSV. Keep private details out.</p>
    <label>Revisit<input type="date" name="revisit" min="${r.period.asOf}" value="${escape(r.revisit)}" required></label>
  </form>`
}

function followUp({report:r}:Decision,current:boolean) {
  if (r.imported && !r.review) return current
    ? '<p><strong>Not reviewed here yet</strong> · This month was imported, and nothing waits for you here. New files from your agent keep it up to date until somebody records a decision with Edit decision. Recording changes no ads.</p>'
    : '<p>No decision was recorded on this import.</p>'
  return `<p><strong>Revisit ${escape(r.revisit)}</strong> · No money spent · Recording changes no ads.</p>`
}

export function decisionView(d:Decision,editing:boolean,current=true) {
  const {report:r,id} = d
  const rows = openRows(r)
  const count = new Set(rows.map(m=>m.row)).size
  const notes = new Set([...r.history.findings,...r.evidence.findings])
  // The figures above already show these. Match the whole opening, because other reasons carry campaign names.
  const shown = /^(Spend without a matched qualified lead: -?\d|Provider spend control: \d|(Booked value|Net receipt) coverage in [A-Z]{3} micros: )/
  const reasons = r.reasons.filter(line=>!notes.has(line)&&!shown.test(line))
  const {review} = r, undecided = !!r.imported && !review
  const cash = r.evidence.noPayments ? '' : coverage(r.period.currency,r.history,r.evidence).unresolved.map(v=>v.totals.net===null?'Unresolved net unknown':amount(v.currency)(v.totals.net)+' unresolved net').join(' · ')
  return `${count?`<div class="warning"><span>Step 3 has ${count} unmatched ${count===1?'row':'rows'}${cash?' · '+cash:''}.${editing&&!undecided?' You can save now and resolve later.':''}</span>
    <a href="/app?id=${id}&amp;step=3&amp;row=${rows[0].row}#source">Open row ${rows[0].row}</a></div>`:''}
    <div class="between"><h2>${current?'Record decision':'Decision at the time'}</h2>${editing||!current?'':`<a class="primary" href="/app?id=${id}&amp;edit#review">Edit decision</a>`}</div>
    ${comparison(d)}
    <div${current?' id="review"':''}>${!editing && review ? `<dl class="calls">${review.calls.map((call,i)=>`<div><dt>${escape(campaignLabel(r.campaigns)(r.campaigns[i]))}</dt><dd>${escape(call.choice)}</dd></div>`).join('')}</dl>`:''}
    <h3>${undecided?'What the files show':'Why this decision'}</h3>
    ${review&&!editing?`<p class="reason">${escape(review.reasons)}</p>`:reasons.slice(0,2).map(reason=>`<p>${escape(reason)}</p>`).join('')}
    ${fold('Attribution and limits',reasons.slice(review&&!editing?0:2))}
    ${editing?edit(d):followUp(d,current)}</div>`
}
