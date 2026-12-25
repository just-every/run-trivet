export const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export const monthLabel = (key:string) => new Date(key+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
export const amount = (currency:string) => (value:number|bigint, code=currency) =>
  !/^[A-Z]{3}$/.test(code) ? 'Currency unavailable' : new Intl.NumberFormat('en-US',{
    style:'currency',currency:code,maximumFractionDigits:6,minimumFractionDigits:2,
  }).format(Number(value)/1e6)

/** For a page on which people decide and nobody reconciles: two decimals. An amount too small for them says so, so that it never reads as zero. */
export const rounded = (currency:string) => (micros:number) => {
  const money = amount(currency), cents = Math.round(micros/1e4)*1e4
  return cents || !micros ? money(cents) : micros > 0 ? 'less than '+money(1e4) : 'between '+money(-1e4)+' and '+money(0)
}

/** An ad by its name. Two ads can share one, and then the ID tells them apart. */
export function campaignLabel(campaigns: {campaign: string; name: string}[]) {
  const times = new Map<string,number>()
  for (const {name} of campaigns) times.set(name,(times.get(name) ?? 0)+1)
  return ({campaign,name}: {campaign: string; name: string}) => !name ? campaign : times.get(name)! > 1 ? `${name} (${campaign})` : name
}

export const fold =(title:string, lines:string[]) => lines.length ?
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
