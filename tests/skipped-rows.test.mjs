// Rows that Trivet cannot use are named, and no figure pretends that they were not there.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, balance, controls, deposit, february, files, head, history, lost, office, sales, showroom, tables, usd } from './office.mjs'

const columns = head+',Age'
const row = (id,name,spent,age,month = '2032-02',last = '29') => `${name},active,${id},4,5000,120,${spent},${month}-01,${month}-${last},${age}`

test('a campaign that a breakdown has split is never counted with one of its parts',async t => {
  const {worker,preview} = await office(t)
  const split = [columns,row(tables,'Tables','320.00','','2032-03','31'),row(tables,'Tables','200.25','18-44'),row(tables,'Tables','110.00','45+'),row(showroom,'Showroom','89.75','')].join('\n')
  const [february_] = (await preview({historyCsv:split})).months
  assert.deepEqual([february_.incompleteSpend,february_.campaigns],[true,1])
  assert.match(february_.incompleteBecause[0],/^Rows 3, 4 give one campaign different figures for the same time, so its spend is not counted\. Download the report without a breakdown/)
  // With nothing else in the month the import is refused for the same reason.
  assert.match((await preview({...february,historyCsv:split.split('\n').slice(0,4).toSpliced(1,1).join('\n')})).message,/^2032-02: Rows 2, 3 give one campaign/)
  // The same row twice is one row.
  assert.equal((await preview({historyCsv:[...history,history[1]].join('\n')})).months[0].spendMicros,usd(400))
  // One month alone does not take a damaged number either.
  const {accountCsv:_control,source:_source,...month} = files
  const one = await worker.call('decisions:read','decision.compare',{...month,historyCsv:[head,history[1],history[2].replace(showroom,'1.20208E+17')].join('\n'),month:'2032-02',controlMicros:usd(400)})
  assert.deepEqual([one.report.history.incompleteSpend,one.report.history.spend],[true,usd(310.25)])
})

test('an ad shows 0 only if its month can say so',async t => {
  const {preview,write,list} = await office(t), quiet = ['C4','','','',tables,account,'2032-03-04','','','','','','']
  // Nobody qualified in March, and the sheet dates qualified leads in other months.
  await write('history.import',{...files,evidenceCsv:sales(deposit,balance,lost,quiet)})
  assert.equal((await list('2032-03')).months[0].campaigns[0].qualified,0)
  // A good inquiry without a date can belong to any month of its ad.
  const undated = ['C5','','','',showroom,account,'','2032-02-20','','','','','']
  const sent = await write('history.import',{...files,evidenceCsv:sales(deposit,balance,lost,quiet,undated),update:true})
  assert.deepEqual(sent.months.map(month => month.status),['updated','already_saved'])
  assert.deepEqual((await list('2032-02','2032-03')).months.map(month => month.campaigns.at(-1).qualified),[null,0])
  // A decision on the month keeps what the whole sheet said.
  const {accountCsv:_control,source:_source,...month} = files, review = {supersedes:sent.months[0].id,revisit:'2032-05-03',reasons:'Tables sells.',calls:[tables,showroom].map(campaign => ({campaign,choice:'Retain'}))}
  assert.ok((await write('decision.record',{...month,...february,accountCsv:undefined,month:'2032-02',controlMicros:usd(400),review})).id)
  assert.equal((await list('2032-02')).months[0].campaigns.at(-1).qualified,null)
  // A sheet that writes 0 beside a customer who bought nothing names no order and no payment.
  const nothing = ['C6','','','',showroom,account,'2032-02-12','','','','0','0.00','USD'], numbered = ['C7','O7','','',showroom,account,'2032-02-12','','','','0','','USD']
  assert.deepEqual((await preview({evidenceCsv:sales(deposit,balance,lost,nothing,numbered)})).months[0].withheld,[])
})

test('an account report without its account column says what is missing',async t => {
  const {preview} = await office(t), bare = ['Amount spent (USD),Reporting starts,Reporting ends','720.00,2032-02-01,2032-03-31',...controls.slice(1).map(line => line.split(',').slice(2).join(','))]
  assert.match((await preview({accountCsv:bare.join('\n')})).message,/Show the column Account name or Account ID as well/)
})
