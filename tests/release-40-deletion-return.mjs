// Customers that the published 0.1.40 deleted, across the update, the way back, the return and the restore of its backup. Nothing is simulated.
//   TRIVET_PARENT_40=/path/to/0.1.40/dist/server node --experimental-strip-types --test tests/release-40-deletion-return.mjs
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { migrationReplay } from '../node_modules/@runeditrun/rer/modules/portability/migration-history.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import { backup } from '../scripts/installer/local.mjs'
import { convertV4MiniflareOptions, Miniflare } from './campaign-worker.mjs'
import { account, files, office, sheet, tables } from './office.mjs'

const before = spec.migrations.slice(0,36), added = spec.migrations.slice(36)
const wrote = contact => ({'Contact ID':contact,'Deal ID':'O-'+contact,'Campaign ID':tables,'Account ID':account,'Interaction date':'2032-02-10','Qualified date':'2032-02-12','Won date':'2032-02-20',Booked:'100',Currency:'USD'})
const first = 'CRM-7001', second = 'CRM-7002', stays = 'CRM-7003'

/** An owner who answers every request, and what an agent and the owner read afterwards. */
function agent(worker) {
  const rows = async sql => (await (await worker.database()).prepare(sql).all()).results
  const decide = async (call,action) => {
    const {approval} = await call, path = '/agents/api/approvals/'+approval.id, {approval:{revision,summary_sha256}} = await (await worker.owner(path)).json()
    const answer = await (await worker.owner(path+'/'+action,{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
    assert.equal(answer.approval.state,action === 'approve' ? 'executed' : 'rejected',JSON.stringify(answer))
    return approval.id
  }
  const forget = person => worker.call('decisions:write','person.delete',{person:[person],idempotency_key:'forget-'+person})
  return {decide,forget,
    // The notes name the customer, so 0.1.40 finds them in what it kept of the call.
    bring:person => worker.call('decisions:write','history.import',{...files,evidenceCsv:sheet([wrote(person),wrote(stays)]),notes:`${person} asked twice.`,idempotency_key:'import-'+person}),
    budget:month => worker.call('budgets:write','budget.save',{idempotency_key:month,proposal:{month,newSpendMicros:0,currency:'USD',rationale:'As before.'}}),
    events:() => rows('SELECT * FROM agent_door_events ORDER BY sequence'),
    of:async approval => rows(`SELECT id,uri,event FROM agent_door_events WHERE event LIKE '%/approvals/${approval}%' ORDER BY sequence`),
    /** Every event of an approval that stands is listed, and the pages and repeated deletions answer. */
    async works(...deleted) {
      const living = await rows("SELECT id FROM agent_door_events WHERE uri LIKE '%/agents/approvals/%' AND json_extract(event,'$.tombstone') IS NULL ORDER BY sequence")
      const {events} = await worker.call('events:read','events.list',{limit:200})
      assert.deepEqual(events?.filter(event => JSON.stringify(event).includes('/agents/approvals/')).map(event => event.id),living.map(row => row.id))
      for (const path of ['/agents','/agents/api/approvals','/agents/api/audit']) assert.equal((await worker.owner(path)).status,200,path)
      for (const person of deleted) assert.equal((await forget(person)).left?.none,true)
    },
    broken:async () => assert.equal((await worker.call('events:read','events.list',{limit:200})).code,'execution_failed')}
}
const migrate = async (db,migrations = added) => { for (const {sql} of migrations) await db.batch(splitSqlStatements(sql).map(s => db.prepare(s))) }
/** What an installation notes of its migrations. A backup carries it, and a restore reads it. */
const ledger = (db,migrations) => db.batch([db.prepare('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'),
  ...migrations.map(({name}) => db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(name))])
const policy = {...backup,requiredConfiguration:[]}
const gone = rows => rows.map(({uri,event}) => [uri,!!JSON.parse(event).tombstone])

test('the update gives the agent its events back, and 0.1.40 keeps them on the same store',async t => {
  const server = process.env.TRIVET_PARENT_40
  assert.ok(server,'Set TRIVET_PARENT_40 to the built dist/server of 0.1.40')
  assert.deepEqual([before.at(-1).name,added.map(m => m.name)],['0036_staged_comparisons.sql',['0037_erased_events.sql','0038_refund_revision.sql']])
  const folder = await mkdtemp(join(tmpdir(),'trivet-deleted-')), archive = join(folder,'before.rer')
  t.after(() => rm(folder,{recursive:true,force:true}))
  const {worker} = await office(t,{server,migrations:before})
  await worker.signIn(); await worker.policy(false,heldPolicy())
  const {decide,bring,budget,forget,events,of,works,broken} = agent(worker), db = () => worker.database()

  // 0.1.40 deletes one customer after a yes to their import and one after a no.
  const kept = await decide(budget('2032-05'),'approve')
  const imports = [await decide(bring(first),'approve'),await decide(bring(second),'reject')], theirs = await Promise.all(imports.map(of))
  await works()
  for (const person of [first,second]) await decide(forget(person),'approve')
  await broken()
  const left = await events(), living = await of(kept)
  await ledger(await db(),before)
  await exportArchive(await createPortability({db:await db(),policy}),archive,[])

  // The update alone brings the list back, and a second run of its migration changes nothing.
  await migrate(await db())
  const mended = await events(), erased = new Set(theirs.flat().map(row => row.id))
  assert.equal(erased.size,4)
  assert.deepEqual(mended.filter(row => !erased.has(row.id)),left.filter(row => !erased.has(row.id)))
  assert.deepEqual(gone(mended.filter(row => erased.has(row.id))),Array(4).fill(['',true]))
  assert.ok(!JSON.stringify(mended).includes('CRM-700'))
  await migrate(await db(),[added[0]]) // Replay the deletion repair alone. 0038 adds a column once.
  assert.deepEqual(await events(),mended)
  await worker.restart()
  await works(first,second)
  assert.deepEqual(await of(kept),living)

  // The way back. 0.1.40 deletes on this store as before, and the list goes on.
  await worker.restart(server)
  await works(first,second)
  const third = 'CRM-7004', again = await decide(bring(third),'approve'), {length} = await of(again)
  await decide(forget(third),'approve')
  assert.deepEqual([length,(await of(again)).length],[2,0])
  await works(first,second,third)
  await worker.restart()
  await works(first,second,third)
  assert.deepEqual(await of(kept),living)

  // The backup that 0.1.40 made of the broken list, restored into an empty installation of this version.
  const empty = new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {}',compatibilityDate:spec.compatibilityDate,d1Databases:['DB']}))
  t.after(() => empty.dispose())
  const target = await empty.getD1Database('DB'), replay = spec.migrations.map(({name,sql}) => ({name,statements:splitSqlStatements(sql)}))
  await migrate(target,spec.migrations)
  await ledger(target,spec.migrations)
  await importArchive(await createPortability({db:target,policy,migrations:async () => migrationReplay(replay,policy)}),archive,[])
  assert.deepEqual((await target.prepare('SELECT * FROM agent_door_events ORDER BY sequence').all()).results,mended)
})
