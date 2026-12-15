export const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export const monthLabel = (key:string) => new Date(key+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
export const amount = (currency:string) => (value:number|bigint, code=currency) =>
  !/^[A-Z]{3}$/.test(code) ? 'Currency unavailable' : new Intl.NumberFormat('en-US',{
    style:'currency',currency:code,maximumFractionDigits:6,minimumFractionDigits:2,
  }).format(Number(value)/1e6)

export const fold = (title:string, lines:string[]) => lines.length ?
  `<details><summary>${title} (${lines.length})</summary><ul>${lines.map(line=>`<li>${escape(line)}</li>`).join('')}</ul></details>` : ''

export function ranges(days:string[]) {
  const spans:string[][] = []
  for (const date of days) {
    const last = spans.at(-1)
    if (last && Date.parse(date)-Date.parse(last.at(-1)!)===86400000) last.push(date)
    else spans.push([date])
  }
  return spans.map(span=>span.length===1 ? span[0] : span[0]+' to '+span.at(-1)).join(', ')
}
