// The same three files come again week after week. What the calendar, a hand or a deletion changes in between has to arrive,
// and what only looks different must not. The company and its files are invented, and everything runs on the built Worker.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, balance, controls, deposit, files, head, history, lost, office, pays, RealDate, sales, showroom, tables, usd } from './office.mjs'

test('the same files change a month when a payment falls due and when its time is over',async t => {
  const {write,preview,list,page,day,send} = await office(t)
  const first = await write('history.import',files), february = first.months[0].id
  assert.equal(first.months[0].received[0].micros,usd(580),JSON.stringify(first))
  // An inquiry that came to nothing is a zero for its ad and no row to repair, with a job number too.
  assert.equal((await list('2032-02')).months[0].campaigns.find(row => row.campaign === showroom).qualified,0)
  assert.doesNotMatch(await page(`/app?id=${february}&step=4`),/unmatched row/)
  await day('2032-04-28')
  const weekly = date => ({...files,asOf:date,extracted:date})
  assert.deepEqual((await preview(weekly('2032-04-19'))).months.map(row => row.status),['already_saved','already_saved'])
  const due = await write('history.import',{...weekly('2032-04-28'),update:true})
  assert.deepEqual([due.updated,due.months[0].was.received[0].micros,due.months[0].finished,(await list('2032-02')).months[0].receivedMicros],[1,usd(580),undefined,usd(1450)])
  await day('2032-09-01')
  const over = await write('history.import',{...weekly('2032-09-01'),update:true})
  assert.deepEqual(over.months.map(row => [row.status,row.finished]),[['updated',true],['updated',true]])
  assert.doesNotMatch(await page('/app?id='+over.months[0].id),/Not finished/)
  assert.equal((await write('history.import',{...weekly('2032-09-01'),update:true})).updated,0)
  // A row taken out by hand is somebody's work, and is not called a decision.
  assert.ok(await send(`/app?id=${over.months[0].id}&action=remove`,{row:'4'}))
  const kept = await preview({...weekly('2032-09-01'),evidenceCsv:sales(deposit,balance,lost,pays('O1-late','2032-08-01',10)),historyCsv:history.filter(line => !line.includes(showroom)).join('\n')})
  // The month is told to be somebody's also when the new report lacks an ad.
  assert.deepEqual([kept.months[0].decided,kept.months[0].was.campaignsMissing,kept.decidedMonths.months],['revised it by hand',[showroom],['2032-02']])
})

test('a download in another shape gives the same months, and a shortened number is refused',async t => {
  const {worker,write,preview} = await office(t), february = {accountCsv:controls.slice(0,2).join('\n').replace('400.00','290.00')}
  const days = Array.from({length:29},(_,i) => `2032-02-${String(i+1).padStart(2,'0')}`).map(date => `Tables,active,${tables},1,10,1,10.00,${date},${date}`)
  await write('history.import',{...files,...february,historyCsv:[head,...days].join('\n')})
  assert.equal((await preview({...february,historyCsv:[head,...days.toReversed()].join('\n')})).months[0].status,'already_saved')
  // Meta's own row for the whole file names no account and no campaign, wherever it and the dates stand.
  const good = (await preview()).months.map(({status:_status,...row}) => row), plain = async change => (await preview(change)).months?.map(({status:_status,id:_id,importId:_import,was:_was,canUpdate:_can,...row}) => row)
  const turned = ['Reporting starts,Reporting ends,Account name,Account ID,Amount spent (USD)','2032-02-01,2032-03-31,,,720.00',
    ...controls.slice(1).map(line => { const [name,id,spent,from,to] = line.split(','); return [from,to,name,id,spent].join(',') })]
  assert.deepEqual((await plain({accountCsv:turned.join('\n')})).map(row => row.accountMicros),good.map(row => row.accountMicros))
  assert.equal((await preview({accountCsv:controls.toSpliced(1,0,',,400.00,2032-02-01,2032-02-29').join('\n')})).months[0].accountMicros,usd(400))
  const {accountCsv:_control,source:_source,...month} = files
  const compared = await worker.call('decisions:read','decision.compare',{...month,historyCsv:history.toSpliced(1,0,',,,,20000,450,720.00,2032-02-01,2032-03-31').join('\n'),month:'2032-02',controlMicros:usd(400)})
  assert.deepEqual([compared.report.history.spend,compared.report.history.incompleteSpend],[usd(400),false],JSON.stringify(compared.report.history))
  // The same three files from a spreadsheet that separates cells by semicolons and writes 1.450,00.
  const european = csv => csv.split('\n').map(line => line.replaceAll(',',';').replace(/(?<=;)(\d+)\.(\d\d)(?=;)/g,'$1,$2').replaceAll(';1450;',';"1.450,00";')).join('\n')
  const semicolons = {accountCsv:european(files.accountCsv),historyCsv:european(files.historyCsv),evidenceCsv:european(files.evidenceCsv.replaceAll('\r\n','\n'))}
  assert.match(semicolons.historyCsv+semicolons.evidenceCsv,/;310,25;[^]*;"1\.450,00";/)
  assert.deepEqual((await preview(semicolons)).months?.map(({status:_status,...row}) => row),good)
  assert.match((await preview({...semicolons,accountCsv:semicolons.accountCsv.replaceAll('400,00','4,000').replaceAll('320,00','3,200')})).message,/separated by semicolons.*whether 1,234 is a thousand/)
  // A spreadsheet in a country with decimal commas, and two ads of one month left with one number.
  const two = (id,one,other) => ({accountCsv:controls.slice(0,2).join('\n'),historyCsv:[head,`Tables,active,${id},4,5000,120,300.00,${one}`,`Showroom,active,${id},4,5000,120,100.00,${other}`].join('\n')})
  for (const change of [two('"1,20210E+17"','2032-02-01,2032-02-29','2032-02-01,2032-02-29'),two('120210337745120000','2032-02-03,2032-02-03','2032-02-20,2032-02-20')])
    assert.match((await preview(change)).message,/campaign ID that a spreadsheet has shortened/)
})

test('a deleted customer leaves a draft too, and the next sheet names a refund that has only the job number',async t => {
  const {worker,write,preview,page} = await office(t)
  const refund = ['','O1','O1-refund','','',account,'2032-02-10','','','2032-03-20','','-80','USD'], other = ['C3','O3','R3','',tables,account,'2032-02-11','2032-02-12','2032-02-20','2032-02-21','100','100','USD']
  const shared = ['','O3','R3-refund','','',account,'2032-02-11','','','2032-03-20','','-10','USD'], sheet = {evidenceCsv:sales(deposit,refund,other,shared)}
  await write('history.import',{...files,...sheet})
  const draft = await worker.call('budgets:write','budget.save',{idempotency_key:'draft',proposal:{month:'2032-05',newSpendMicros:0,currency:'USD',rationale:'Ads we run ourselves.',
    outside:{source:'Sheet of Anna Blum',through:'2032-04-14',spentMicros:0,promisedMicros:0,limitMicros:usd(1)}}})
  assert.ok(draft.id,JSON.stringify(draft))
  const gone = await write('person.delete',{person:['C1','Anna Blum']})
  assert.deepEqual([gone.deleted?.budgets,gone.left?.none],[[draft.id],true],JSON.stringify(gone))
  // Before a month has a day to report, the draft does not say that nothing was spent in it.
  assert.match(await page('/app?budget='+draft.id),/no day of 2032-05 is reported yet, the last one is 2032-04-14, and \$0\.00 is promised outside Trivet, from Sheet of \[deleted\]/)
  assert.deepEqual((await preview(sheet)).deletedPeople.rows,[2,3])
  // The inquiry is out of the next sheet, and a payment line was forgotten.
  const forgotten = {evidenceCsv:sales(refund,other,shared)}
  assert.deepEqual((await preview(forgotten)).deletedPeople.rows,[2])
  assert.equal((await write('history.import',{...files,...forgotten,update:true})).code,'person_deleted')
})

test('the page shows how every month stands now, however many versions were replaced',async t => {
  const {worker,write,preview} = await office(t), months = Array.from({length:24},(_,i) => new RealDate(Date.UTC(2030,2+i,1)).toISOString().slice(0,7))
  const last = month => new RealDate(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
  const year = (rows) => ({accountCsv:[controls[0],...months.map(month => `Tables,${account},10.00,${month}-01,${last(month)}`)].join('\n'),
    historyCsv:[head,...months.map(month => `Tables,active,${tables},1,1,1,10.00,${month}-01,${last(month)}`)].join('\n'),evidenceCsv:sales(...rows)})
  const money = n => months.slice(0,14).map((month,i) => ['C'+i,'O'+i,'R'+i,'',tables,account,month+'-02',month+'-03',month+'-04',month+'-05','100',String(n),'USD'])
  await write('history.import',{...files,...year(money(10))})
  for (const n of [20,30]) assert.equal((await write('history.import',{...files,...year(money(n)),update:true})).updated,14)
  const id = (await preview(year(money(30)))).months[0].id, html = await (await worker.owner('/app?id='+id)).text()
  const listed = [...html.matchAll(/(20\d\d-\d\d) · 1048837261940277 · ID/g)].map(([,month]) => month)
  assert.deepEqual([listed.length,listed.slice(0,24)],[50,months.toReversed()])
})
