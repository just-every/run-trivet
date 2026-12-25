import { createHash } from 'node:crypto'
import { runningPair } from '../modules/agent-door/pairing.ts'
import { agentErasureStatements, defineTool, prepareBearerWrite, ToolRefusal, type JsonSchemaObject, type ToolContext } from '../modules/agent-door/index.ts'
import type { AgentArtifactMap } from '../modules/agent-door/erasure.ts'
import { permit } from './authority.ts'
import { quote } from './adbuy/review.ts'
import { compare } from './decision.ts'
import { csvFile, parseCsv } from './csv.ts'
import { asCommas } from './semicolons.ts'
import { staging } from './staged.ts'
import { inPages } from './store.ts'
import { personColumns, writeRows } from './evidence/source.ts'
import { reconcileRows } from './evidence/reconcile.ts'
import type { Report, Submission } from './model.ts'

// Everything Trivet keeps about a customer sits in the sales rows of saved comparisons, in the reasons people typed,
// and for a while in the agent door's stored answers. A deletion rewrites all three, in every version of a month.
const entity = 'trivet.person'
const plain = (value: string) => value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()
const hash = (value: string) => createHash('sha256').update(entity+'\0'+value).digest('hex')

/** Who to look for: what the caller typed, and earlier deletions, which are kept only as hash.words so nobody can be read back from them. */
type Who = {known: Set<string>; lengths: number[]; kept: Map<string,number>; seen: Map<string,string>; read: number; less: string}
// With a deletions list every phrase of every typed text is hashed once per length of name. Real names and addresses
// have few lengths, so a list with more of them than this may only read so many characters.
const usualLengths = 20, mostRead = 20_000_000
// A contact ID of one or two characters is looked for in the sales rows only. In a text it could be anything.
const words = (value: string) => value.length > 2 ? value.split(' ').length : 0
function who(person: string[], deletions: string[], less = 'Send the entries that end in the same number together, a few numbers at a time.'): Who {
  const known = new Set(person.map(plain).filter(Boolean))
  const kept = new Map(deletions.map(entry => { const [key,length] = entry.split('.'); return [key,Number(length)] as const }))
  return {known,kept,seen:new Map(),read:0,less,lengths:[...new Set([...[...known].map(words),...kept.values()].filter(Boolean))].sort((a,b) => b-a)}
}
function is(target: Who, value: string) {
  const text = plain(value)
  if (!text) return false
  if (target.known.has(text)) return true
  if (!target.kept.size) return false
  const key = target.seen.get(text) ?? hash(text)
  // Statuses and names repeat from row to row. A bound keeps a large store from filling the memory.
  if (target.seen.size < 50_000) target.seen.set(text,key)
  return target.kept.has(key)
}

/** A typed text without the person. Compares whole words, so Ann never cuts Annual. */
function without(target: Who, text: string | undefined, found: Set<string>) {
  if (!text) return text
  const parts = [...text.matchAll(/\S+/g)].map(({0:word,index}) => {
    const head = word.length-word.replace(/^[^\p{L}\p{N}+]+/u,'').length, body = word.slice(head).replace(/(['’]s)?[^\p{L}\p{N}]*$/u,'')
    return {from:index+head,to:index+head+body.length}
  })
  let out = '', at = 0
  for (let i = 0; i < parts.length; i++) for (const length of target.lengths) {
    const last = parts[i+length-1]
    if (!last || last.to-parts[i].from < 3) continue
    if (target.kept.size && target.lengths.length > usualLengths && (target.read += last.to-parts[i].from) > mostRead) throw new ToolRefusal('search_too_large','This deletions list has too many lengths of name to look for at once. Nothing was changed.',{next:target.less})
    if (!is(target,text.slice(parts[i].from,last.to))) continue
    found.add(text.slice(parts[i].from,last.to))
    out += text.slice(at,parts[i].from)+'[deleted]'
    at = last.to; i += length-1
    break
  }
  return at ? out+text.slice(at) : text
}

type Row = {id: string; month: string; account: string; snapshot: string; sources: string}
async function* comparisons(db: D1Database) {
  const {results} = await db.prepare('SELECT id,length(snapshot)+length(sources) AS size FROM trivet_decisions ORDER BY month,rowid').all<{id: string; size: number}>()
  for (const some of inPages(results)) {
    const page = await db.prepare('SELECT id,month,account,snapshot,sources FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?)) ORDER BY month,rowid')
      .bind(JSON.stringify(some.map(row => row.id))).all<Row>()
    for (const row of page.results) yield row
  }
}

type Change = {table: 'trivet_campaign_decisions'|'trivet_budget_drafts'; id: string; from: string; to: string}
const stored = {trivet_campaign_decisions:'reasons',trivet_budget_drafts:'proposal'}
type Cleaned = NonNullable<ReturnType<typeof cleaned>>

type Theirs = {contacts: Map<string,string>; links: Set<string>; others: Set<string>; found: Set<string>; named: Set<string>}
type Columns = ReturnType<typeof personColumns>
const idsOf = (columns: Columns, cells: string[]) => columns.contact.map(i => cells[i]?.trim()).filter(Boolean)
const linksOf = (columns: Columns, cells: string[]) => columns.links.flatMap(({at,kind}) => cells[at]?.trim() ? [kind+'\0'+plain(cells[at])] : [])
/** The columns of this row that name the person. Outside the contact ID a short number is a count or a score. */
const names = (target: Who, columns: Columns, cells: string[]) => [...columns.contact,...columns.other.filter(i => !/^\d{1,6}$/.test(cells[i]?.trim() ?? ''))]
  .filter(i => cells[i] && is(target,cells[i]))
/** A row without a contact is theirs by any of its numbers, unless one of them is another customer's. */
const loose = ({links,others}: Pick<Theirs,'links'|'others'>, own: string[]) => own.some(link => links.has(link)) && !own.some(link => others.has(link))
/** The contact IDs, deals and receipts of these people in every one of these sales files. */
async function identify(files: () => AsyncIterable<{head: string[]; rows: Iterable<string[]>}>, target: Who): Promise<Theirs> {
  // Another month can know the same person by the contact ID alone, and a refund row by the deal or receipt alone.
  const contacts = new Map<string,string>(), found = new Set<string>(), named = new Set<string>()
  let links = new Set<string>(), others = new Set<string>(), size = -1
  while (size !== contacts.size+links.size) {
    size = contacts.size+links.size
    const theirs = new Set<string>(), rest = new Set<string>()
    for await (const {head,rows} of files()) {
      const columns = personColumns(head)
      for (const cells of rows) {
        const ids = idsOf(columns,cells), own = linksOf(columns,cells), by = names(target,columns,cells)
        for (const i of by) { found.add(cells[i].trim()); named.add(head[i].trim()) }
        const match = by.length > 0 || ids.some(id => contacts.has(plain(id)))
        if (match) for (const id of ids) contacts.set(plain(id),contacts.get(plain(id)) ?? id)
        for (const link of own) if (match || !ids.length && (is(target,link) || loose({links,others},own))) theirs.add(link)
          else if (ids.length) rest.add(link)
      }
    }
    // A deal shared with another customer stays theirs.
    others = rest
    links = new Set([...theirs].filter(link => !others.has(link)))
  }
  return {contacts,links,others,found,named}
}
const isTheirs = (target: Who, theirs: Theirs, columns: Columns, cells: string[]) => {
  const ids = idsOf(columns,cells)
  return ids.some(id => theirs.contacts.has(plain(id))) || !ids.length && loose(theirs,linksOf(columns,cells)) || names(target,columns,cells).length > 0
}
const saved = (db: D1Database) => async function* () {
  for await (const {sources} of comparisons(db)) { const [head = [],...rows] = parseCsv((JSON.parse(sources) as Submission).evidenceCsv); yield {head,rows} }
}

/** One saved comparison as it reads without these people, or null if it holds none of them. */
function cleaned(target: Who, theirs: Theirs, row: Pick<Row,'snapshot'|'sources'>) {
  const input = JSON.parse(row.sources) as Submission, report = JSON.parse(row.snapshot) as Report
  const grid = parseCsv(input.evidenceCsv), columns = personColumns(grid[0] ?? []), left = grid.slice(0,1)
  const {found} = theirs, wrote: string[] = [], ordered: string[] = []
  for (const cells of grid.slice(1)) {
    if (!isTheirs(target,theirs,columns,cells)) { left.push(cells); continue }
    for (const i of columns.wrote) wrote.push(cells[i] ?? '')
    for (const i of columns.ordered) ordered.push(cells[i] ?? '')
  }
  const rows = grid.length-left.length
  const reasons = without(target,report.review?.reasons,found), notes = without(target,report.imported?.notes,found)
  const source = without(target,report.imported?.source,found)
  const text = reasons !== report.review?.reasons || notes !== report.imported?.notes || source !== report.imported?.source
  if (!rows && !text) return null
  const next = rows ? {...input,evidenceCsv:writeRows(left)} : input
  // The saved decision, its date and its place in the history stay. Only what the rows add up to is worked out again.
  const {historyCsv:_history,evidenceCsv:_evidence,...period} = input
  const {revision,imported,review,recommendation,revisit} = report
  const base = rows ? {...compare(period,report.history,reconcileRows(period,report.history,left)),revisit,
    ...(imported ? {imported} : {}),...(revision ? {revision} : {}),...(review ? {review,recommendation} : {})} : report
  return {rows,text,wrote,ordered,sources:JSON.stringify(next),snapshot:JSON.stringify({...base,
    ...(base.review ? {review:{...base.review,reasons}} : {}),...(base.imported ? {imported:{...base.imported,source:source!,...(notes ? {notes} : {})}} : {})})}
}

/** Every place that holds these people, and what it says once they are gone. Reads only, and hands each comparison to use,
 * because all of them together do not fit in memory. */
async function search(db: D1Database, target: Who, use?: (row: Row, next: Cleaned) => Promise<void>) {
  target.read = 0
  const theirs = await identify(saved(db),target), {links,found,named} = theirs, contacts = [...theirs.contacts.values()]
  const changes: Change[] = [], places: {id: string; month: string; account: string; rows: number; text: boolean; wrote: string[]; ordered: string[]}[] = []
  for await (const row of comparisons(db)) {
    const next = cleaned(target,theirs,row)
    if (!next) continue
    await use?.(row,next)
    places.push({id:row.id,month:row.month,account:row.account,rows:next.rows,text:next.text,wrote:next.wrote,ordered:next.ordered})
  }
  const decisions = await db.prepare('SELECT id,reasons FROM trivet_campaign_decisions').all<{id: string; reasons: string}>()
  for (const {id,reasons} of decisions.results) {
    const next = without(target,reasons,found)
    if (next !== reasons) changes.push({table:'trivet_campaign_decisions',id,from:reasons,to:next!})
  }
  const drafts = await db.prepare('SELECT id,proposal FROM trivet_budget_drafts').all<{id: string; proposal: string}>()
  for (const {id,proposal} of drafts.results) {
    const draft = JSON.parse(proposal) as {rationale: string; outside?: {source: string}}, rationale = without(target,draft.rationale,found), source = without(target,draft.outside?.source,found)
    if (rationale !== draft.rationale || source !== draft.outside?.source)
      changes.push({table:'trivet_budget_drafts',id,from:proposal,to:JSON.stringify({...draft,rationale,...(draft.outside ? {outside:{...draft.outside,source}} : {})})})
  }
  // The page of a request shows typed text in quotes, which writes a quotation mark or an unusual space differently.
  const needles = JSON.stringify([...new Set([...target.known,...found,...contacts].flatMap(value => [value,quote(value).slice(1,-1)]))].filter(value => value.length > 2)
    .map(value => JSON.stringify(value).slice(1,-1).replace(/[A-Z]/g,letter => letter.toLowerCase())))
  const holds = (column: string) => `EXISTS(SELECT 1 FROM json_each(?1) needle WHERE instr(lower(${column}),needle.value)>0)`
  const ids = async (sql: string, sought = needles) => (await db.prepare(sql).bind(sought).all<{id: string}>()).results.map(row => row.id)
  // Only these tools answer with sales rows or typed reasons. A number in a campaign answer is not a person.
  const about = `(SELECT id FROM agent_door_audit WHERE json_extract(row,'$.tool') IN ('trivet.decision.record','trivet.history.import','trivet.budget.save','trivet.campaign.decide'))`
  const answers = await ids(`SELECT decision_id AS id FROM agent_door_calls WHERE state NOT IN ('running','pending') AND decision_id IN ${about} AND ${holds('outcome')}
    UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals WHERE state NOT IN ('pending','executing')
      AND json_extract(saved,'$.decision_id') IN ${about} AND (${holds('result')} OR ${holds('saved')})`,
    // A short number is not looked for in a text, but an answer that shows one of these comparisons shows its rows.
    JSON.stringify([...JSON.parse(needles),...places.filter(place => place.rows).map(place => place.id)]))
  const waiting = await ids(`SELECT id FROM agent_door_approvals WHERE state='pending' AND json_extract(saved,'$.tool') NOT LIKE 'trivet.person.%' AND ${holds('saved')}`)
  // A finished restore leaves the whole backup it read in this table, cut into pieces. A name can lie across two of them.
  const pieces = await db.prepare(`SELECT 1 FROM rer_portability_segments piece JOIN rer_portability_jobs job ON job.id=piece.job
    LEFT JOIN rer_portability_segments after ON after.job=piece.job AND after.part=piece.part AND after.segment=piece.segment+1
    WHERE job.kind='import' AND job.phase='complete' AND ${holds("piece.data||substr(coalesce(after.data,''),1,1000)")} LIMIT 1`).bind(needles).first()
  return {changes,places,contacts,links:[...links],columns:[...named],answers,waiting,restoreCopy:!!pieces,
    campaignDecisions:changes.filter(row => row.table === 'trivet_campaign_decisions').map(row => row.id),
    budgets:changes.filter(row => row.table === 'trivet_budget_drafts').map(row => row.id)}
}
type Found = Awaited<ReturnType<typeof search>>
const rowsOf = (found: Found) => found.places.reduce((sum,place) => sum+place.rows,0)
const holding = ({places,campaignDecisions,budgets,answers,waiting,restoreCopy}: Found) => ({
  comparisons:places.map(({id,month,account,rows,text}) => ({id,month,account,salesRows:rows,inReasons:text})),campaignDecisions,budgets,
  storedAnswers:answers.length,waitingApprovals:waiting,restoreCopy,
})
const empty = (found: Found) => !found.places.length && !found.changes.length && !found.answers.length && !found.waiting.length && !found.restoreCopy

async function deletions(db: D1Database) {
  const {results} = await db.prepare(`SELECT subject||'.'||json_extract(planned,'$.words') AS entry FROM rer_erasure_operations
    WHERE entity=? AND subject IS NOT NULL ORDER BY requested_at,subject`).bind(entity).all<{entry: string}>()
  return results.map(row => row.entry)
}

/** Reads a saved comparison without anybody deleted earlier. An older backup or an old file can bring a person back.
 * Only the comparison at hand is worked out, so a large store does not fill the memory. */
export async function withoutDeleted(db: D1Database) {
  const known = await deletions(db), target = who([],known,'Ask for fewer months at once.')
  if (!known.length) return () => null
  const theirs = await identify(saved(db),target)
  return (row: Pick<Row,'snapshot'|'sources'>) => cleaned(target,theirs,row)
}

/** Whoever saves these rows has to know, because it brings the person back. */
export const deletedNotice = (rows: number[]) => `Sales row${rows.length > 1 ? 's' : ''} ${rows.slice(0,20).join(', ')}${rows.length > 20 ? ` and ${rows.length-20} more` : ''}`
  +` ${rows.length > 1 ? 'are' : 'is'} about somebody deleted earlier`

/** The rows of a sales file, as it numbers them, that are about somebody deleted earlier: the ones that name the person, and
 * those without a contact that name only their deal, receipt or click. A deal shared with another customer stays theirs. */
export async function deletedRows(db: D1Database, evidenceCsv: string) {
  const known = await deletions(db), rows: number[] = []
  if (!known.length) return []
  const target = who([],known), file = csvFile(asCommas(evidenceCsv,'evidenceCsv')), head = file.length ? file.row(0) : [], columns = personColumns(head)
  const theirs = await identify(async function* () { yield {head,rows:(function* () { for (let row = 1; row < file.length; row++) yield file.row(row) })()} },target)
  for (let row = 1; row < file.length; row++) if (isTheirs(target,theirs,columns,file.row(row))) rows.push(row+1)
  return rows
}

const unrelated = 'Holds no sales rows and no typed reasons.'
const erased = (column: string) => ({sql:column+' IN (SELECT value FROM json_each(?))',params:['decisions']}), decision = (column: string) => erased(`json_extract(${column},'$.decision_id')`)
/** The door reads the events, the audit and the reviews of a call together with its approval, so a call goes as a whole or not at all. */
const door: AgentArtifactMap = {
  // Approved work and a repeated call have an audit entry of their own, which names the first one.
  decisions:{sql:`SELECT value FROM json_each(?1) UNION SELECT id FROM agent_door_audit
    WHERE json_extract(row,'$.decision_id') IN (SELECT value FROM json_each(?1)) OR json_extract(row,'$.replay_of') IN (SELECT value FROM json_each(?1))`,params:['answers']},
  artifacts:[
  {table:'agent_door_calls',columns:['agent','key','digest','decision_id','created_at','state','outcome','expires_at'],match:erased('decision_id')},
  {table:'agent_door_approvals',columns:['id','state','saved','approvals','result','version'],match:decision('saved')},
  {table:'agent_door_audit',columns:['sequence','id','at','agent','classes','row','evidence'],match:erased('id')},
  {table:'agent_door_reviews',columns:['id','state','saved','marked_by','marked_at','version'],match:decision('saved')},
  {table:'agent_door_events',columns:['sequence','id','uri','event'],match:decision('event')},
  {table:'agent_door_usage',columns:['decision_id','at','seed','specialist','agent','classes'],match:erased('decision_id')},
  {table:'agent_door_state',columns:['id','envelope','local_document','local_revision','local_paused','decision_lock','decision_until'],unrelated},
  {table:'agent_door_agents',columns:['id','name','specialist','sponsor','sponsor_name','revoked','window','requests','tombstone'],unrelated},
  {table:'agent_door_relay',columns:['sequence','decision_id','business'],unrelated},
  {table:'agent_door_replay_aliases',columns:['agent','alias','call_id','tombstone'],unrelated},
  {table:'agent_door_retired_refs',columns:['digest','marker'],unrelated},
  {table:'agent_door_installer_grants',columns:['id','token_hash','request_jti','kid','agent','agent_name','job','scopes','sponsor','issued_at','expires_at','revoked_at','revoked_by','revoked_person'],unrelated},
  {table:'agent_door_standing_approvals',columns:['id','business','installation','owner','native_owner','surface','rule','classes','granted_at','granted_by_approval','revoked_at','revoked_by'],unrelated},
  {table:'agent_door_access_revocations',columns:['issuer','origin','business','installation_id','token_id','token_exp'],unrelated},
]}

const must = (condition: string) => `SELECT CASE WHEN ${condition} THEN 1 ELSE json_extract('[]','$[person_changed') END`
const changed = "person_changed: a comparison was changed while it was read"
/** Works out every comparison without the person and saves them all at once. Beside each one the database keeps a copy as it was
 * read, so that nothing somebody else wrote meanwhile is lost. */
async function remove(ctx: ToolContext, target: Who, secret: string) {
  const {db} = ctx, id = crypto.randomUUID()
  try {
    return await staging(db,id,ctx.now(),async stage => {
      const found = await search(db,target,async (row,next) => {
        const {meta} = await db.prepare(`INSERT INTO trivet_staged(job,id,at,month,snapshot,sources) SELECT ?,'was:'||id,?,month,snapshot,sources
          FROM trivet_decisions WHERE id=? AND snapshot=? AND sources=?`).bind(id,ctx.now(),row.id,row.snapshot,row.sources).run()
        if (!meta.changes) throw Error(changed)
        await stage({id:row.id,month:row.month,snapshot:next.snapshot,sources:next.sources})
      })
      await erase(ctx,id,found,target,secret)
      return found
    })
  } catch (error) {
    if (!String(error).includes('person_changed') && !String(error).includes('agent_erasure_scope_changed')) throw error
    if (await db.prepare(`SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1)`).first())
      throw new ToolRefusal('agents_paused','Agents are paused in Trivet. Nothing was deleted.')
    throw new ToolRefusal('records_changed','Nothing was deleted, because a record changed meanwhile or your access ended. Send the same request again.')
  }
}
async function erase(ctx: ToolContext, id: string, found: Found, target: Who, secret: string) {
  const {db,person} = ctx, at = new Date(ctx.now()).toISOString()
  // A CRM number found on the way identifies this person too, and so does a deal, receipt or click that nobody else has: a later sheet
  // can hold a payment without the inquiry. Look for them in rows only, because they can be any number in a text.
  const keys = [...new Map([...[...found.contacts,...found.links].map(value => [hash(plain(value)),0] as const),...target.kept,
    ...[...target.known].map(value => [hash(value),words(value)] as const)])]
  const done = JSON.stringify({comparisons:found.places.length,salesRows:rowsOf(found)})
  const columns = 'INSERT INTO rer_erasure_operations(id,entity,subject,label,phase,planned,deleted,retained,requested_at,committed_at,completed_at) SELECT ?,?,?,?,?,?,?,?,?,?,?'
  const again = " ON CONFLICT(entity,subject) WHERE subject IS NOT NULL DO UPDATE SET id=excluded.id,deleted=excluded.deleted,completed_at=excluded.completed_at"
  const values = keys.map(([key,length],i) => [id+':'+i,entity,key,'Person deleted','complete',JSON.stringify({words:length}),done,'[]',at,at,at])
  // Without its list entry nothing else runs, so Pause, a lost role or a revoked connection stops the whole deletion.
  const effect = prepareBearerWrite(ctx,`INSERT INTO rer_erasure_operations(id,entity,subject,label,phase,planned,deleted,retained,requested_at,committed_at,completed_at)
    SELECT ?||':start',?,NULL,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1))
      AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin')) AND (? IS NULL OR ${runningPair}) AND`,
  id,entity,'Person deleted','complete','{"words":0}',done,'[]',at,at,at,person.id,ctx.consent ?? null)
  const rest = [db.prepare(must("EXISTS(SELECT 1 FROM rer_erasure_operations WHERE id=?||':start')")).bind(id),
    ...values.map(row => db.prepare(columns+' WHERE 1'+again).bind(...row)),
    ...found.places.flatMap(place => [
      db.prepare(`UPDATE trivet_decisions SET snapshot=next.snapshot,sources=next.sources FROM trivet_staged next JOIN trivet_staged was ON was.job=next.job AND was.id='was:'||next.id
        WHERE next.job=? AND next.id=? AND trivet_decisions.id=next.id AND trivet_decisions.snapshot=was.snapshot AND trivet_decisions.sources=was.sources`).bind(id,place.id),
      db.prepare(must('changes()=1'))]),
    // An import that is still being prepared, or stopped halfway, can hold the person too. It has to start again.
    db.prepare('DELETE FROM trivet_staged'),
    ...found.changes.flatMap(({table,id:row,from,to}) => [
      db.prepare(`UPDATE ${table} SET ${stored[table]}=? WHERE id=? AND ${stored[table]}=?`).bind(to,row,from),
      db.prepare(must('changes()=1'))]),
    // Nothing reads the pieces of a finished restore again.
    db.prepare("DELETE FROM rer_portability_segments WHERE job IN (SELECT id FROM rer_portability_jobs WHERE kind='import' AND phase='complete')"),
    ...found.answers.length ? await agentErasureStatements({db,map:door,subject:{answers:JSON.stringify(found.answers)},secret,tombstone:{erasure_id:id,at},checkpoint:async () => []}) : []]
  await (ctx.approvalBatch ? ctx.approvalBatch(effect,rest) : db.batch([effect,...rest]))
}

const list = {type:'array',minItems:1,maxItems:20,items:{type:'string',minLength:1,maxLength:300},
  description:'What identifies this one person: contact ID, email address, full name as the sales export writes it, phone number. Case does not matter.'}
const kept = {type:'array',minItems:1,maxItems:5000,items:{type:'string',pattern:'^[a-f0-9]{64}\\.[0-9]{1,3}$'},
  description:'The deletions list an earlier trivet.person.delete or trivet.person.find returned. It names nobody.'}
const schema = {type:'object',properties:{person:list,deletions:kept},additionalProperties:false} satisfies JsonSchemaObject
const shared = {clauses:['ADS-EVIDENCE-001','ADS-AGENT-001'],inputSchema:schema,outputSchema:{type:'object'},untrusted:true}
const given = (args: Record<string,unknown>) => ({person:(args.person ?? []) as string[],deletions:(args.deletions ?? []) as string[]})
/** The page of a request stays in the record of approvals, so it shows enough to recognise a person, or to see that this is a sentence, and no more. */
function hint(value: string) {
  const [,local,domain] = /^(.+)@([\p{L}\p{N}.-]{1,253})$/u.exec(value.trim()) ?? [,value.trim()]
  const [first,...more] = local!.split(/\s+/), cut = (word: string, length: number) => [...word].slice(0,length).join('')+'…'
  return quote([cut(first,3),...more.slice(0,5).map(word => cut(word,1))].join(' ')+(domain ? '@'+domain : ''))+(more.length > 5 ? ` (${more.length+1} words)` : '')
}
/** Whoever says yes sees only the start of a number. The days let them compare it with their own papers. A cell that is no day stays out. */
function days(what: string, cells: string[]) {
  const found = [...new Set(cells.map(cell => cell.trim()).filter(cell => /^\d{4}-\d\d-\d\d$/.test(cell)))].sort()
  return found.length ? ` · ${what} ${found.slice(0,5).join(', ')}${found.length > 5 ? ` and on ${found.length-5} more days` : ''}` : ''
}
const outside = ['Backups and archives made before this deletion','Exports, CRM and payment records the sales rows came from','Audience lists at an ad network',
  'Unused space in a local database file until it is written over, and Cloudflare’s own copies of a hosted database for up to 30 days']

// The door asks for the size and then the page of one call. A long history is read once for both. The deletion itself reads it again.
const counted = new WeakMap<Record<string,unknown>,Found>()

export function personTools(secret: string) {
  return [defineTool({
    ...shared,name:'trivet.person.find',scope:'decisions:read',readOnly:true,classes:['sensitive'],title:'Find what is kept about a person',
    description:'Find every saved comparison, version, typed reason and stored answer that holds one customer, for a request to see or delete their data. Send person. Send nothing to get the list of earlier deletions and check that none of those people is back, for example after restoring a backup or importing an old export. contactIds shows whether a name matched more than one customer. Then narrow person before trivet.person.delete.',
    classify(_args,ctx) { permit(ctx.person); return [{class:'sensitive',facts:{kind:'personal',measure:1}}] },
    async run(args,ctx) {
      permit(ctx.person)
      const {person,deletions:sent} = given(args), before = await deletions(ctx.db)
      // A backup from before the first deletion knows of none. That is no proof that nobody is back.
      if (!person.length && !sent.length && !before.length) return {result:{found:null,deletions:[],outsideTrivet:outside,
        next:'Nobody was looked for, because this installation knows of no deletion. After a restore, send the deletions list kept beside the backups to trivet.person.delete first. To look for one customer, send person.'}}
      const found = await search(ctx.db,who(person,person.length ? sent : [...before,...sent]))
      return {result:{found:!empty(found),...holding(found),contactIds:found.contacts,matchedColumns:found.columns,deletions:before,outsideTrivet:outside}}
    },
  }),defineTool({
    ...shared,name:'trivet.person.delete',scope:'decisions:write',readOnly:false,classes:['sensitive','destructive'],title:'Delete a person',
    description:'Delete one customer from every saved comparison and every earlier version of it, from typed reasons and from stored answers. Their sales leave the totals of those months. Decisions, spend and other customers stay. This cannot be undone, so check trivet.person.find first. Returns the deletions list: keep it beside your backups, because an older backup still holds the person. After restoring one, send that list as deletions before anyone uses Trivet.',
    async classify(args,ctx) {
      permit(ctx.person)
      const {person,deletions:sent} = given(args)
      if (!person.length && !sent.length) throw new ToolRefusal('invalid_arguments','Send person, deletions or both.',{field:'person'})
      const found = await search(ctx.db,who(person,sent))
      counted.set(args,found)
      return [{class:'sensitive',facts:{kind:'personal',measure:1}},{class:'destructive',facts:{measure:Math.max(1,rowsOf(found))}}]
    },
    async summary(args,ctx) {
      const {person,deletions:sent} = given(args), found = counted.get(args) ?? await search(ctx.db,who(person,sent)), rows = rowsOf(found)
      // The list is only checks, so the page says how many of them this installation has really seen before.
      const before = new Set((await deletions(ctx.db)).map(entry => entry.split('.')[0])), unknown = sent.filter(entry => !before.has(entry.split('.')[0])).length
      const reasons = found.places.filter(place => place.text).length+found.campaignDecisions.length+found.budgets.length
      // The name of a target leaves the record once the request is closed. The items stay.
      const seen = [days('first wrote',found.places.flatMap(place => place.wrote)),days('ordered',found.places.flatMap(place => place.ordered))].join('')
      return {target:{name:person.length ? 'Customer '+person.map(hint).join(', ')+seen+(sent.length ? ' and a deletions list' : '') : unknown ? 'People on a deletions list' : 'People deleted earlier'},items:[
        ...sent.length ? [`Deletions list: ${sent.length} entries, ${unknown} of them never deleted here`] : [],
        ...unknown ? ['That is right only after restoring an older backup. Otherwise these are customers you still have.'] : [],
        `${rows} sales rows in ${found.places.length} saved comparisons, older versions of a month included`,...found.places.length ? ['Months: '+[...new Set(found.places.map(place => place.month))].join(', ')] : [],
        ...rows ? ['Totals of those months change'] : [],...reasons ? [`Words cut from typed reasons, notes or source names in ${reasons} saved records`] : [],'Cannot be undone. No ads change.']}
    },
    async run(args,ctx) {
      permit(ctx.person)
      if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','Deleting a person needs an idempotency_key.')
      const {person,deletions:sent} = given(args), target = who(person,sent), found = await remove(ctx,target,secret)
      const {waitingApprovals:_waiting,...deleted} = holding(found), left = await search(ctx.db,target)
      return {result:{deleted,left:{none:empty(left),...holding(left)},
        ...(left.waiting.length ? {next:'These requests still wait for a yes and hold the person. Reject them in Agents, then send this request again with a new idempotency_key.'} : {}),
        deletions:await deletions(ctx.db),outsideTrivet:outside,providerWrites:0}}
    },
  })]
}
