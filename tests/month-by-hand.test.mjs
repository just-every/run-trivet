// What a person saves in the browser and what an agent sends each week meet in one month. It has one version that counts.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balance, columns, controls, deposit, february, files, history, lost, office, pays, sales, showroom, tables, usd } from './office.mjs'
import { writeRows } from '../src/trivet/csv.ts'

const other = sales(pays('O1-deposit','2032-02-21',500),balance,lost)
const calls = {choice0:'Retain',choice1:'Pause',reasons:'Tables sells.',revisit:'2032-05-01'}

test('a decision, a restored version and a new upload in the browser take the place of the month they were made from',async t => {
  const {worker,write,preview,list,send} = await office(t), counted = async () => (await list('2032-02')).months.map(month => [month.id,month.receivedMicros])
  const first = await write('history.import',{...files,...february}), imported = first.months[0].id
  const decided = await send(`/app?id=${imported}&action=decision`,calls)
  assert.deepEqual(await counted(),[[decided,usd(580)]])
  const {byAd} = await list('2032-02')
  assert.equal(byAd[0].ads.reduce((sum,ad) => sum+ad.spendMicros,0),usd(400))
  const out = await worker.call('decisions:read','history.export',{from:'2032-02',to:'2032-02'})
  assert.deepEqual([out.files.length,out.decisions.length],[1,1])
  assert.deepEqual((await worker.call('decisions:read','decision.list',{cursor:'reviews',asOf:'2032-04-14',status:'imported'})).decisions,[])

  // An earlier Trivet saved such a decision without naming what it replaces. The month still counts once.
  const db = await worker.database()
  await db.prepare("UPDATE trivet_decisions SET snapshot=json_remove(snapshot,'$.revision') WHERE id=?").bind(decided).run()
  assert.deepEqual(await counted(),[[decided,usd(580)]])
  // A double click saves twice at once.
  const twice = await Promise.all([1,2].map(() => send(`/app?id=${decided}&action=restore`,{})))
  const [[last,received],...more] = await counted()
  assert.deepEqual([twice.includes(last),twice.every(Boolean),received,more],[true,true,usd(580),[]])

  // The owner can go back to a version from before an ad was added.
  const tablesOnly = {accountCsv:february.accountCsv.replace('400.00','310.25'),historyCsv:history.slice(0,2).join('\n')}
  const place = await office(t), small = await place.write('history.import',{...files,...tablesOnly}), larger = await place.write('history.import',{...files,...february,update:true})
  assert.equal(larger.updated,1,JSON.stringify(larger))
  const back = await place.send(`/app?id=${small.months[0].id}&action=restore`,{})
  assert.deepEqual((await place.list('2032-02')).months.map(month => [month.id,month.spendMicros]),[[back,usd(310.25)]])
  assert.equal((await preview({...february})).months[0].status,'already_saved')
})

test('an import that was replaced before the decision is news again when it comes back',async t => {
  const {write} = await office(t), {accountCsv:_control,source:_source,...month} = {...files,...february,evidenceCsv:other}
  await write('history.import',{...files,...february})
  const second = await write('history.import',{...files,...february,evidenceCsv:other,update:true})
  const review = {supersedes:second.months[0].id,revisit:'2032-05-03',reasons:'Tables sells.',calls:[tables,showroom].map(campaign => ({campaign,choice:'Retain'}))}
  assert.ok((await write('decision.record',{...month,month:'2032-02',controlMicros:usd(400),review})).id)
  const same = await write('history.import',{...files,...february,evidenceCsv:other,update:true})
  assert.equal(same.months[0].status,'already_saved')
  const first = await write('history.import',{...files,...february,update:true})
  assert.deepEqual([first.months[0].status,first.months[0].was.received[0].micros,first.months[0].received[0].micros,first.decidedMonths.months],['differs',usd(500),usd(580),['2032-02']])
})

test('only what changes a figure or a row makes a new version, and older files never replace newer ones',async t => {
  const {write,preview,day} = await office(t), status = async change => (await preview(change)).months.map(month => month.status)
  await write('history.import',files)
  const decimals = sales(pays('O1-deposit','2032-02-21','580.00'),balance,lost), named = decimals.replaceAll('1048837261940277','act_1048837261940277')
  for (const evidenceCsv of [decimals,named]) assert.deepEqual(await status({evidenceCsv}),['already_saved','already_saved'])
  // Trivet keeps the columns it does not read, so what stands in them is news too.
  const noted = [[...columns,'Came in by'],...[deposit,balance,lost].map(row => [...row,'phone'])]
  assert.deepEqual(await status({evidenceCsv:writeRows(noted)}),['differs','already_saved'])

  // A payment without a receipt number falls due. It cannot be counted, and the month says so.
  const nameless = {...files,evidenceCsv:sales(deposit,pays('','2032-04-20',870),lost),update:true}
  await write('history.import',nameless)
  await day('2032-04-28')
  const due = await write('history.import',{...nameless,extracted:'2032-04-28',asOf:'2032-04-28'})
  assert.deepEqual([due.updated,due.months[0].withheld.map(item => item.rows)],[1,[[3]]])
  const older = await write('history.import',{...files,accountCsv:controls.join('\n'),evidenceCsv:other,update:true})
  assert.deepEqual([older.updated,older.months[0].status,older.months[0].savedAsOf,older.newerMonths.months],[0,'differs','2032-04-28',['2032-02']])
})
