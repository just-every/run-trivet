// `rer import --input OLDER --journal NEWER` restores the older backup. What ended between the two would count again:
// a deleted customer, a stopped campaign, a yes taken back. So such a restore is refused before anything is written,
// and the owner restores the newer backup alone. Both files are read one part at a time. Of the rows only keys, limits
// and marks are kept, and the refusal names kinds of records, never one of them.
import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { RerError } from '@runeditrun/rer/errors'
import { canonicalJson, PortabilityError } from '@runeditrun/rer/modules/portability'
import { fileRecords } from '@runeditrun/rer/modules/portability/files'

class Unreadable extends Error {}
const json = text => {
  if (text === null || text === undefined) return null
  try { return JSON.parse(text) } catch { throw new Unreadable() }
}
const list = value => {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value)) throw new Unreadable()
  return value
}
const amount = value => { if (!Number.isFinite(value)) throw new Unreadable(); return value }
const when = (is, words) => is ? [[words]] : []
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex')
const until = day => day ? Date.parse(day) : Infinity
const role = {member:1,admin:2,owner:3}
const erased = {ended:() => [['a deleted person']]}

/**
 * How each table says that something ended. Tables that are not here hold nothing of that kind.
 * key: the columns that name a row, if not `id`.
 * ended: marks that count even if the older backup does not hold the row.
 * most: figures of a row in both backups, of which none may be lower in the newer one.
 * same: what has to be equal in both, because nobody can tell whether a change took something away.
 * gone: these rows are only ever deleted to take them back, so a missing one says so.
 */
export const endings = {
  // People. Trivet cuts a customer out of saved months, reasons and budgets in place, and lists the deletion here.
  rer_erasure_operations:erased,
  bs_retired:{key:['digest'],...erased},
  agent_door_retired_refs:{key:['digest'],...erased},
  // A person's access. Everybody but the owner needs a new invitation after any restore, which gives the saved role back.
  oa_operators:{gone:'a removed person',most:row => ({'a lowered role':role[row.role] ?? 0})},
  bs_team:{key:['email'],gone:'a removed person',most:row => ({'a removed person':Number(row.state !== 'inactive'),'a lowered role':role[row.business_role] ?? 0})},
  oa_external_identities:{key:['issuer','subject'],gone:'an ended sign-in'},
  oa_domain_rules:{key:['domain'],ended:row => [['a sign-in rule',row.provider_id]]},
  oa_auth_settings:{key:['singleton'],most:row => ({'an ended sign-in':Number(row.idp_sign_in)})},
  rer_dependency_link:{key:['interface'],gone:'an ended connection'},
  // The owner's own Stop and Pause, the policy, and what each agent may do.
  bs_settings:{key:['singleton'],ended:row => when(row.stopped,'a Stop')},
  agent_door_state:{
    ended(row) {
      const policy = json(row.envelope)
      return [...when(row.local_paused,'Pause'),...(policy?.paused ? [['Pause','from the Business']] : []),
        ...list(policy?.revoked?.agents).map(id => ['a stopped agent',id]),...list(policy?.revoked?.consents).map(id => ['an ended permission',id])]
    },
    // Without a policy of the Business nothing was allowed. Without one of its own Trivet follows its default.
    same:row => ({business:json(row.envelope)?.document ? digest(json(row.envelope).document) : null,own:digest(json(row.local_document))}),
  },
  agent_door_agents:{ended:row => when(row.revoked,'a stopped agent')},
  agent_door_access_revocations:{key:['issuer','origin','business','installation_id','token_id'],ended:() => [['an ended permission']]},
  agent_door_standing_approvals:{gone:'a yes taken back',ended:row => when(row.revoked_at,'a yes taken back')},
  agent_door_approvals:{ended:row => when(['rejected','denied'].includes(row.state) || json(row.saved)?.withdrawn,'a declined request')},
  agent_door_reviews:{ended:row => when(['flagged','undoing','undone'].includes(row.state),'a step taken back')},
  // Trivet's own records.
  trivet_decisions:{gone:'a month taken out',
    ended:row => when(list(json(row.snapshot)?.review?.calls).some(call => call?.choice === 'Pause'),'a decision to pause')},
  trivet_orders:{most:row => ({'a refunded order':-(row.refunded_minor ?? 0)})},
  trivet_campaigns:{gone:'an ended purchase',
    ended:row => when(row.status === 'stopped' || row.pending === 'stop','a stopped campaign'),
    most(row) {
      // A lower limit that the network has not confirmed yet was asked for all the same.
      const spec = json(row.spec), asked = json(row.observed)?.pendingChange?.set ?? {}
      const lowest = name => Math.min(amount(spec?.[name]),amount(asked[name] ?? spec[name]))
      return {'a paused campaign':Number(row.status !== 'paused' && row.pending !== 'pause'),
        'a lowered limit':lowest('capMicros'),'a lowered daily limit':lowest('dailyBudgetMicros'),
        'an earlier last day':Math.min(until(spec.endDate),until('endDate' in asked ? asked.endDate : spec.endDate))}
    }},
  trivet_campaign_decisions:{ended:row => when(['pause','stop'].includes(row.choice),'a decision to pause or stop')},
  trivet_lost_purchases:{key:['campaign'],ended:row => when(row.closed_at && !row.found_at,'a purchase closed as lost')},
  // The network refused these three, so nothing was paused.
  trivet_google_pauses:{key:['request'],ended:row => when(row.confirmed || !['invalid_request','rate_limited','access_denied'].includes(row.response),'a campaign paused at Google')},
  // Each version of a budget is its own row. budgets() compares the ones that count.
  trivet_budget_drafts:{},
}

function budget(row) {
  const {month,currency,newSpendMicros,outside} = json(row.proposal) ?? {}
  return {id:row.id,previous:row.previous_id,recorded:row.recorded,month:`${month} ${currency ?? ''}`,spend:amount(newSpendMicros ?? 0),told:Boolean(outside),
    limit:outside?.limitMicros === undefined ? Infinity : amount(outside.limitMicros)}
}
/** Whether a budget or the limit of a month went down. A new month takes nothing away. */
function lowered(older, newer) {
  const next = new Map(newer.map(draft => [draft.previous,draft]))
  const latest = drafts => {
    const replaced = new Set(drafts.map(draft => draft.previous)), months = new Map()
    for (const draft of drafts) if (draft.told && !replaced.has(draft.id) && !(months.get(draft.month)?.recorded > draft.recorded)) months.set(draft.month,draft)
    return months
  }
  const now = latest(newer)
  if ([...latest(older)].some(([month,draft]) => now.get(month)?.limit < draft.limit)) return true
  const heads = new Set(older.map(draft => draft.previous))
  return older.filter(draft => !heads.has(draft.id)).some(head => {
    let last = head
    for (const seen = new Set(); next.has(last.id) && !seen.has(last.id);) { seen.add(last.id); last = next.get(last.id) }
    return last.spend < head.spend || last.limit < head.limit
  })
}

async function* rows(path) {
  for await (const record of fileRecords(path)) if (record.kind === 'part') for (const {kind,table,row} of record.items)
    if (kind === 'row' && Object.hasOwn(endings,table)) {
      const rule = endings[table]
      yield {table,rule,row,id:table+' '+JSON.stringify((rule.key ?? ['id']).map(column => row[column]))}
    }
}
async function manifest(path) {
  for await (const record of fileRecords(path)) return record
}

/** The kinds of endings that the newer backup holds and the older one does not. Empty if the older one can be restored beside it. */
export async function endedSince(older, newer) {
  const [before,after] = [await manifest(older),await manifest(newer)]
  // Two installations, or a backup that is not the newer one: `rer` itself says what is wrong, or nothing is.
  if (before.sourceIdentity !== after.sourceIdentity || after.epoch < before.epoch) return []
  const known = new Set(before.journal)
  if (after.epoch > before.epoch || after.journal.some(entry => !known.has(entry))) return ['a deleted person']
  if (Date.parse(after.exportedAt) <= Date.parse(before.exportedAt)) return []

  const lost = new Set(), later = new Map(), drafts = {older:[],newer:[]}
  for await (const {table,rule,row,id} of rows(newer)) {
    if (table === 'trivet_budget_drafts') { drafts.newer.push(budget(row)); continue }
    const marks = rule.ended?.(row) ?? []
    // An order without a refund, or a request nobody declined, needs no place in memory.
    if (rule.gone || rule.same || marks.length || rule.most && table !== 'trivet_orders' || row.refunded_minor)
      later.set(id,{marks,most:rule.most?.(row),same:rule.same?.(row)})
  }
  const holds = new Set(after.tables.map(table => table.name))
  for await (const {table,rule,row,id} of rows(older)) {
    if (table === 'trivet_budget_drafts') { drafts.older.push(budget(row)); continue }
    const now = later.get(id)
    if (!now) { if (rule.gone && holds.has(table)) lost.add(rule.gone); continue }
    later.delete(id)
    const had = new Set((rule.ended?.(row) ?? []).map(String))
    for (const mark of now.marks) if (!had.has(String(mark))) lost.add(mark[0])
    for (const [words,most] of Object.entries(rule.most?.(row) ?? {})) if (now.most[words] < most) lost.add(words)
    const same = rule.same?.(row)
    if (same && (same.own !== now.same.own || same.business && same.business !== now.same.business)) lost.add('changed rules for agents')
  }
  for (const {marks} of later.values()) for (const [words] of marks) lost.add(words)
  if (lowered(drafts.older,drafts.newer)) lost.add('a lowered budget')
  return [...lost].sort()
}

/** What `localPortability` returns, with an import that asks this first. Without --journal nothing changes. */
export const refuseOlderBackup = portability => ({...portability,async import(context) {
  if (!context.journal) return portability.import(context)
  const newer = relative(context.root,context.journal), quoted = /^[\w./-]+$/.test(newer) ? newer : `'${newer.replaceAll("'","'\\''")}'`
  const instead = `restore the newer backup alone: pnpm exec rer import --input ${quoted}`
  let lost = []
  try { lost = await endedSince(context.path,context.journal) }
  catch (error) {
    if (error instanceof Unreadable)
      throw new RerError('restore_refused',`Restore refused (older_backup): Trivet cannot tell what ended between these two backups, so ${instead}`,4)
    // A damaged file: the restore reads both files first as well, and says what to do.
    if (!(error instanceof PortabilityError) && error.message !== 'archive_json') throw error
  }
  if (lost.length) throw new RerError('restore_refused',`Restore refused (older_backup): the newer backup holds what the older one does not know (${lost.join(', ')}), so ${instead}`,4)
  return portability.import(context)
}})
