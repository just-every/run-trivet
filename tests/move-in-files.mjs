// Files for a move from an agency-run Google Ads account and an office spreadsheet. Every company, person, number and
// address here is invented. Calloway Drain & Boiler is a plumber in Milwaukee. Nell owns it, Theo keeps the inquiry
// sheet and Inés at Brightwick Media runs the ads until Friday 16 April 2032. The move is on Wednesday 14 April 2032.
//   node tests/move-in-files.mjs DIRECTORY        writes every file, including the large daily one
//
// The Google Ads files follow a table download as .csv with segments as columns:
// https://support.google.com/google-ads/answer/7498572 and /2404176, read 2026-12-22. Google publishes no sample file.
// The two title lines, "Total:" rows and " --" for an empty cell come from common knowledge of such files, not those pages.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeRows } from '../src/trivet/csv.ts'

export const account = '482-555-0137'
export const today = '2032-04-14', through = '2032-04-13'
export const months = Array.from({length:12},(_,i) => new Date(Date.UTC(2031,3+i,1)).toISOString().slice(0,7))

// The same invented numbers on every run.
let seed = 20320414
const random = () => { seed = Math.imul(seed^seed>>>15,seed|1); seed ^= seed+Math.imul(seed^seed>>>7,seed|61); return ((seed^seed>>>14)>>>0)/4294967296 }
const pick = list => list[Math.floor(random()*list.length)]

// Dollars a day by month from April 2031, then what a click costs. Two campaigns share one name.
export const campaigns = [
  {id:'21044118001',name:'Emergency drains – Search',status:'Enabled',budget:'Core shared',daily:95,spend:[38,40,42,44,41,40,42,48,55,60,58,52],cpc:9.4,april:49},
  {id:'21044118002',name:'Boiler repair – Search',status:'Enabled',budget:'Core shared',daily:95,spend:[18,9,5,4,6,20,46,62,70,72,60,40],cpc:11.2,april:31},
  {id:'21044118003',name:'Emergencia plomería 24h',status:'Enabled',budget:'Emergencia plomería 24h',daily:30,spend:[12,14,14,15,16,15,14,17,19,22,20,18],cpc:5.1,april:19},
  {id:'21044118004',name:'Calloway (brand)',status:'Enabled',budget:'Calloway (brand)',daily:12,spend:[5,5,6,5,5,6,6,7,8,8,7,6],cpc:1.3,april:6},
  {id:'21044118005',name:'PMax: Water heaters',status:'Enabled',budget:'PMax: Water heaters',daily:40,spend:[0,0,0,22,28,30,33,36,38,41,37,35],cpc:3.7,april:36},
  {id:'21044118006',name:'Boiler repair – Search',status:'Paused',budget:'Boiler old',daily:25,spend:[14,11,6,0,0,0,0,0,0,0,0,0],cpc:12.9},
  {id:'21044118007',name:'Sewer camera, inspection',status:'Paused',budget:'Projects shared',daily:35,spend:[10,14,18,20,18,9,0,0,0,0,0,0],cpc:7.8},
  {id:'21044118008',name:'Display retargeting (OLD)',status:'Removed',budget:'Display',daily:15,spend:[9,9,9,8,0,0,0,0,0,0,0,0],cpc:.6},
  {id:'21044118009',name:'Test 3 "do not touch"',status:'Paused',budget:'Projects shared',daily:35,spend:[0,0,0,0,3,3,0,0,0,0,0,0],cpc:4},
  {id:'21044118010',name:'Sump pumps, spring',status:'Paused',budget:'Projects shared',daily:35,spend:[30,33,12,0,0,0,0,0,0,0,0,9],cpc:6.2},
  {id:'21044118011',name:'Winterize your pipes ❄',status:'Paused',budget:'Winter',daily:20,spend:[0,0,0,0,0,6,18,19,12,0,0,0],cpc:4.4},
  {id:'21044118012',name:'Radiant floor – Angebot (Entwurf)',status:'Paused',budget:'Winter',daily:20,spend:[0,0,0,0,0,0,0,0,0,0,0,0],cpc:0},
]
const days = month => new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).getUTCDate()
const cents = value => Math.round(value*100)/100
const grouped = value => value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})

// One observation per campaign and day. Everything else adds these up.
export const daily = []
for (const [i,month] of [...months,'2032-04'].entries()) for (const c of campaigns) {
  const rate = month === '2032-04' ? c.april ?? 0 : c.spend[i]
  if (rate) for (let day = 1; day <= (month === '2032-04' ? 13 : days(month)); day++) {
    const cost = cents(rate*(.7+random()*.6)), clicks = Math.max(1,Math.round(cost/c.cpc))
    // A web form fires the website tag and the Analytics event. Both are counted as conversions.
    const forms = random() < clicks*.03 ? 1 : 0, calls = random() < clicks*.03 ? 1 : 0
    daily.push({campaign:c,month,day:month+'-'+String(day).padStart(2,'0'),cost,clicks,impressions:clicks*pick([14,18,23,31]),forms,calls})
  }
}
export const totals = rows => rows.reduce((sum,row) => ({cost:cents(sum.cost+row.cost),clicks:sum.clicks+row.clicks,
  impressions:sum.impressions+row.impressions,forms:sum.forms+row.forms,calls:sum.calls+row.calls}),{cost:0,clicks:0,impressions:0,forms:0,calls:0})
export const spent = (month,id) => totals(daily.filter(row => row.month === month && (!id || row.campaign.id === id)))
// In August the account total is 18.60 dollars more than its campaigns: a deleted trial the export leaves out.
export const controls = Object.fromEntries(months.map(month => [month,cents(spent(month).cost+(month === '2031-08' ? 18.6 : 0))]))

const google = (title,range,head,rows,total) => [title,`"${range}"`,writeRows([head,...rows,...total])].join('\r\n')+'\r\n'
const metrics = t => [grouped(t.cost),t.clicks.toLocaleString('en-US'),t.impressions.toLocaleString('en-US'),
  (100*t.clicks/t.impressions).toFixed(2)+'%',(t.forms*2+t.calls).toFixed(2)]
const totalRow = (label,width,t) => [label,...Array(width-6).fill(' --'),...metrics(t)]
const year = 'April 1, 2031 - March 31, 2032'

function byMonth() {
  const head = ['Campaign status','Campaign','Campaign ID','Budget name','Month','Currency code','Cost','Clicks','Impr.','CTR','Conversions']
  const line = (c,month) => [c.status,c.name,c.id,c.budget,month+'-01','USD',...metrics(spent(month,c.id))]
  const rows = months.flatMap(month => campaigns.filter(c => spent(month,c.id).cost).map(c => line(c,month)))
  // Inés pasted March in again after downloading it a second time.
  rows.push(...rows.filter(row => row[4] === '2032-03-01'))
  const all = totals(daily.filter(row => row.month !== '2032-04'))
  return google('Campaign report',year,head,rows,[totalRow('Total: Campaigns',11,all),totalRow('Total: Account',11,all)])
}
function byDay() {
  const head = ['Campaign status','Campaign','Campaign ID','Budget name','Day','Currency code','Cost','Clicks','Impr.','CTR','Conversions']
  return google('Campaign report',year,head,daily.filter(row => row.month !== '2032-04')
    .map(({campaign:c,day,...row}) => [c.status,c.name,c.id,c.budget,day,'USD',...metrics(row)]),[])
}
function accountMonths() {
  return google('Account report',year,['Account name','Customer ID','Month','Currency code','Cost'],
    months.map(month => ['Calloway Drain & Boiler',account,month+'-01','USD',grouped(controls[month])]),[])
}
function actions() {
  const rows = months.flatMap(month => campaigns.flatMap(c => {
    const t = spent(month,c.id)
    return [['Web form – site tag','Website',t.forms],['generate_lead','Google Analytics (GA4)',t.forms],['Calls from ads','Phone calls',t.calls]]
      .filter(([,,count]) => count).map(([name,source,count]) => [c.name,c.id,month+'-01',name,source,'Primary',count.toFixed(2)])
  }))
  return google('Campaign report',year,['Campaign','Campaign ID','Month','Conversion action','Conversion source','Action optimization','Conversions'],rows,[])
}
function april() {
  const head = ['Campaign status','Campaign','Campaign ID','Budget','Budget name','Budget type','Currency code','Cost','Clicks','Impr.','CTR','Conversions']
  const type = c => campaigns.filter(other => other.budget === c.budget).length > 1 ? 'Shared' : 'Daily'
  const rows = campaigns.filter(c => c.status !== 'Removed').map(c => [c.status,c.name,c.id,grouped(c.daily),c.budget,type(c),'USD',
    ...(c.april ? metrics(spent('2032-04',c.id)) : ['0.00','0','0',' --','0.00'])])
  return google('Campaign report','April 1, 2032 - April 13, 2032',head,rows,[totalRow('Total: Account',12,spent('2032-04'))])
}

// Theo's sheet. Web forms carry UTC times and phone calls the local date, so a late-evening form shows the next day.
const utc = (day,hour) => new Date(Date.parse(day+'T00:00:00Z')+(hour+5)*36e5).toISOString().slice(0,19)+'Z'
const us = day => `${+day.slice(5,7)}/${+day.slice(8)}/${day.slice(0,4)}`
const later = (day,count) => new Date(Date.parse(day)+count*864e5).toISOString().slice(0,10)
const services = ['Drain','Boiler','Water heater','Emergencia','Sewer camera']
export const sheet = [['#','Received','Customer','Phone','Service','How they found us','GCLID','Campaign ID','Quoted on','Status','Job no.','Job value','Won on','Invoice','Paid on','Amount received','Parts + labor','Notes']]
let number = 400, receipt = 7000
const inquiry = (values,extra = {}) => {
  const n = ++number
  sheet.push(sheet[0].map(key => ({'#':'INQ-'+n,Customer:'Customer '+n,Phone:'555-01'+String(n%100).padStart(2,'0'),...values,...extra})[key] ?? ''))
  return n
}
for (const row of daily) {
  for (const kind of [...(row.forms ? ['form'] : []),...(row.calls ? ['call'] : [])]) {
    const {day,campaign:c} = row, hour = 7+Math.floor(random()*16), web = kind === 'form'
    // Callers leave no click ID, so Theo writes the ad down only when they mention it.
    const linked = web || random() < .35
    const base = {Received:web ? utc(day,hour) : us(day),Service:pick(services),'How they found us':web ? 'website form' : linked ? 'google ad' : 'phone',
      GCLID:web ? 'EAIaIQ-'+c.id.slice(-2)+'-'+(number+1) : '','Campaign ID':linked ? c.id : ''}
    const quoted = random() < .6 ? later(day,1+Math.floor(random()*4)) : ''
    const won = quoted && random() < .55 ? later(quoted,1+Math.floor(random()*6)) : ''
    if (!quoted || quoted > through) { inquiry(base,{Status:day > '2032-04-05' ? 'open' : pick(['lost','no answer','perdido'])}); continue }
    if (!won || won > through) { inquiry(base,{'Quoted on':us(quoted),Status:day > '2032-03-25' ? 'open' : pick(['lost','perdido'])}); continue }
    const value = 180+Math.floor(random()*1900), paid = later(won,2+Math.floor(random()*30)), job = 'J'+(number+1601)
    const done = {'Quoted on':us(quoted),Status:pick(['won','won','ganado']),'Job no.':job,'Job value':'$'+grouped(value),'Won on':us(won)}
    const collected = paid <= through ? {Invoice:'R'+ ++receipt,'Paid on':us(paid),'Amount received':'$'+grouped(value),'Parts + labor':'$'+grouped(cents(value*.58))} : {}
    inquiry(base,{...done,...collected})
    if (collected.Invoice && random() < .04) {
      const refund = later(paid,9)
      if (refund <= through) inquiry(base,{...done,'#':sheet.at(-1)[0],Customer:sheet.at(-1)[2],Phone:sheet.at(-1)[3],Status:'refunded',Invoice:'R'+ ++receipt,'Paid on':us(refund),'Amount received':'($'+grouped(cents(value/2))+')','Parts + labor':'',Notes:'gave half back'})
    }
  }
}
// Loose ends as Theo left them.
sheet.push([...sheet[40]])                                                             // a line pasted twice
inquiry({Service:'Boiler',Status:'won','Job no.':'J9001','Job value':'$640.00',Invoice:'R9001','Paid on':'2/11/2032','Amount received':'$640.00',Notes:'date? came through Nell'})
inquiry({Service:'Drain',Status:'won','Job no.':'J9002','Job value':'$310.00',Invoice:'R9002','Paid on':'11/20/2031','Amount received':'$310.00',Notes:'check, no idea which ad'})
inquiry({Received:'3/30/2032',Service:'Water heater',Status:'won','Job no.':'J9003','Quoted on':'3/31/2032','Won on':'4/2/2032','Campaign ID':'21044118005','How they found us':'google ad',Notes:'invoice not sent yet'})

// What Nell got each month. "Leads" is the number that counts every web form twice, and the fee is on top of Google's cost.
function workbook() {
  return writeRows([['Month','Ad spend','Management fee (15%)','Invoiced','Leads','Cost per lead'],...months.map(month => {
    const t = spent(month), leads = t.forms*2+t.calls
    return [new Date(month+'-01').toLocaleDateString('en-US',{month:'short',year:'2-digit',timeZone:'UTC'}),'$'+grouped(controls[month]),
      '$'+grouped(cents(controls[month]*.15)),'$'+grouped(cents(controls[month]*1.15)),String(leads),'$'+grouped(cents(controls[month]/leads))]
  })])+'\r\n'
}
// A rule has no download in Google Ads, so Inés types the list. The ads team works partly in Spanish.
export const rules = [
  {id:'weekend-boost',name:'Weekend boost',does:'Fridays 18:00 raises budget Core shared by 30%. Mondays 06:00 sets it back to 95.',status:'active',next:'2032-04-16'},
  {id:'sump-pumps',name:'Activar bombas de sumidero',does:'20 April 08:00 enables campaign Sump pumps, spring.',status:'active',next:'2032-04-20'},
  {id:'pause-keywords',name:'Pause keywords > $80, 0 conv.',does:'Mondays 05:00 pauses keywords. It counts the doubled conversions.',status:'active',next:'2032-04-19'},
  {id:'old-bids',name:'Bid up brand (2029)',does:'Not running since 2029.',status:'inactive',next:null},
]
const history = [['Date & time','User','Tool','Campaign','Changes'],
  ['Apr 12, 2032, 6:00:04 AM','ines@brightwick.example','Automated rule',' --','Budget Core shared changed from $123.50 to $95.00'],
  ['Apr 9, 2032, 6:00:11 PM','ines@brightwick.example','Automated rule',' --','Budget Core shared changed from $95.00 to $123.50'],
  ['Mar 22, 2032, 9:14:51 AM','ines@brightwick.example','Google Ads UI','Sump pumps, spring','Campaign paused'],
  ['Mar 1, 2032, 10:02:00 AM','bids@brightwick.example','Google Ads API','PMax: Water heaters','Target CPA changed from $60.00 to $48.00']]
const access = [['User or manager','Role','Kind'],['nell@calloway.example','Read only','User'],['ines@brightwick.example','Admin','User'],
  ['bids@brightwick.example','Standard','User'],['Brightwick Media MCC 901-555-0100','Owner','Manager account'],['Payments profile: Brightwick Media LLC','','Billing']]
export const promise = {limit:3600,through,spent:spent('2032-04').cost,
  text:'Nell to Inés, 2 April: "April can cost 3,600 dollars at Google in all. After the 13th you still have what is left of it, and I have promised you that."'}

export const files = {
  'campaigns-by-month.csv':byMonth(),'account-by-month.csv':accountMonths(),'conversion-actions-by-month.csv':actions(),
  'april-to-date.csv':april(),'inquiries-and-jobs.csv':writeRows(sheet)+'\r\n','agency-workbook.csv':workbook(),
  'change-history.csv':writeRows(history)+'\r\n','access.csv':writeRows(access)+'\r\n',
  'rules.csv':writeRows([['Rule','What it does','Status','Next run'],...rules.map(r => [r.name,r.does,r.status,r.next ?? ''])])+'\r\n',
  'promise.txt':promise.text+'\r\n',
  'campaigns-by-day.csv':byDay(),
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const to = resolve(process.argv[2] ?? 'move-in-files')
  mkdirSync(to,{recursive:true})
  for (const [name,text] of Object.entries(files)) writeFileSync(resolve(to,name),text)
  console.log(to)
}
