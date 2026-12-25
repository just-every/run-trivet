// One small company, its three weekly files and a clock that moves. The company and its files are invented.
import { after } from 'node:test'
import { writeRows } from '../src/trivet/csv.ts'
import { campaignWorker } from './campaign-worker.mjs'

// The signer, the store and the Worker share one moved clock.
export const RealDate = Date
let shift = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
  static now() { return RealDate.now()+shift }
}
after(() => { globalThis.Date = RealDate })
const setDay = day => { shift = RealDate.parse(day+'T14:00:00Z')-RealDate.now() }
export const usd = amount => Math.round(amount*1e6)

export const account = '1048837261940277', tables = '120210337745120417', showroom = '120208450017730551'
export const head = 'Campaign name,Campaign delivery,Campaign ID,Results,Impressions,Link clicks,Amount spent (USD),Reporting starts,Reporting ends'
export const history = [head,`Tables,active,${tables},4,5000,120,310.25,2032-02-01,2032-02-29`,`Showroom,active,${showroom},200,9000,200,89.75,2032-02-01,2032-02-29`,
  `Tables,active,${tables},,6000,130,320.00,2032-03-01,2032-03-31`]
export const controls = ['Account name,Account ID,Amount spent (USD),Reporting starts,Reporting ends',`Tables,${account},400.00,2032-02-01,2032-02-29`,`Tables,${account},320.00,2032-03-01,2032-03-31`]
export const columns = ['Contact ID','Deal ID','Receipt ID','Click ID','Campaign ID','Account ID','Interaction date','Qualified date','Won date','Payment date','Booked','Amount','Currency']
export const sales = (...rows) => writeRows([columns,...rows])
/** Rows as objects, for a sheet with more columns than Trivet reads. */
export const sheet = (rows, ...more) => { const names = [...columns,...more]; return writeRows([names,...rows.map(row => names.map(name => row[name] ?? ''))]) }
export const pays = (receipt,date,amount) => ['C1','O1',receipt,'',tables,account,'2032-02-10','2032-02-12','2032-02-20',date,'1450',String(amount),'USD']
export const deposit = pays('O1-deposit','2032-02-21',580), balance = pays('O1-balance','2032-04-20',870)
// Nobody ever ordered here, and the sheet gave it a job number all the same.
export const lost = ['C2','O2','','',showroom,account,'2032-02-11','','','','','','']
export const files = {account:'act_'+account,currency:'USD',timeZone:'America/Detroit',extracted:'2032-04-14',asOf:'2032-04-14',qualification:'v1',windowDays:90,
  source:'Meta Ads Manager',accountCsv:controls.join('\n'),historyCsv:history.join('\n'),evidenceCsv:sales(deposit,balance,lost)}
/** February alone. */
export const february = {accountCsv:controls.slice(0,2).join('\n'),historyCsv:history.slice(0,3).join('\n')}

/** parent starts it on an earlier release: {server,migrations}. */
export async function office(t, parent) {
  setDay('2032-04-14')
  const worker = await campaignWorker(t,undefined,() => shift,false,{},parent)
  let key = 0
  const write = (tool,args) => worker.call('decisions:write',tool,{...args,idempotency_key:'week-'+(++key)})
  return {worker,write,
    preview:change => worker.call('decisions:read','history.preview',{...files,...change}),
    list:(from,to = from) => worker.call('decisions:read','decision.list',{from,to}),
    page:async path => (await (await worker.owner(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' '),
    /** The owner sends a form in the browser. Gives the ID of the comparison the page opens, or nothing. */
    async send(path,fields) {
      const form = new FormData()
      for (const [name,value] of Object.entries(fields)) form.set(name,value)
      const typed = new globalThis.Response(form), {headers} = await worker.owner(path,{method:'POST',type:typed.headers.get('content-type'),body:await typed.text()})
      return new URL(headers.get('location') ?? '/',worker.origin).searchParams.get('id')
    },
    async day(date) { setDay(date); await worker.restart(); await worker.policy(); await worker.signIn() }}
}
