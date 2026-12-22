import type { Decision } from '../model.ts'
import { openRows } from './evidence.ts'

export const steps = ['Import spend','Tie to account total','Match sales evidence','Compare campaigns','Record decision']

export function tracker(step:number, decision?:Decision) {
  const r = decision?.report
  const open = r ? new Set(openRows(r).map(m=>m.row)).size : 0
  const counts = r ? [r.history.findings.length, Number(!!r.history.incompleteSpend||r.history.variance!==0),
    open, 0, 0] : []
  const warnings = ['findings','difference','open']
  // Nobody has decided on an imported month until someone reviews it here.
  const undecided = !!r?.imported && !r.review
  const links = steps.map((name,i)=>{
    const label = `<span class="number">${decision&&!(undecided&&i===4)?'✓':i+1}</span><span>${name}${counts[i]?` <em>${counts[i]} ${warnings[i]}</em>`:''}</span>`
    return decision ? `<a href="/app?id=${decision.id}&amp;step=${i+1}" ${step===i+1?'aria-current="step"':''}>${label}</a>`
      : `<span ${i===0?'aria-current="step"':''}>${label}</span>`
  }).join('')
  const nav = `<nav class="tracker" aria-label="Month-end close">${links}</nav>`
  const title = `Step ${step} of 5 · ${steps[step-1]}${open?' · '+open+' open':''}`
  return `<div class="wide">${nav}</div>${decision ? `<details class="compact"><summary>${title}</summary>${nav}</details>`:`<div class="compact">${title}</div>`}`
}
