// `rer import --input OLDER --journal NEWER` restores the older backup. It goes ahead only if the older one already knows
// every deletion, Stop, Pause, refusal and closed purchase that the newer one holds. Otherwise nothing is written, and the
// owner restores the newer backup alone. Both files are read one part at a time. Of the rows only keys and marks are kept,
// and the refusal names kinds of records, never one of them.
import { relative } from 'node:path'
import { RerError } from '@runeditrun/rer/errors'
import { PortabilityError } from '@runeditrun/rer/modules/portability'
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
const when = (is, words) => is ? [[words]] : []
const deleted = {ended:() => [['a deleted person']]}

/**
 * How each table says that something ended. Tables that are not here hold nothing of that kind.
 * key: the columns that name a row, if not `id`.
 * ended: marks that count even if the older backup does not hold the row.
 * resting: marks that count only if the older backup holds the row too.
 * gone: these rows are only ever deleted to take them back, so a missing one says so.
 */
export const endings = {
  // Trivet cuts a customer out of saved months, reasons and budgets in place, and lists the deletion here.
  rer_erasure_operations:deleted,
  bs_retired:{key:['digest'],...deleted},
  agent_door_retired_refs:{key:['digest'],...deleted},
  // Stop and Pause, from the owner and from the Business, and what each agent may no longer do.
  bs_settings:{key:['singleton'],ended:row => when(row.stopped,'a Stop')},
  agent_door_state:{ended(row) {
    const policy = json(row.envelope)
    return [...when(row.local_paused,'Pause'),...(policy?.paused ? [['Pause','from the Business']] : []),
      ...list(policy?.revoked?.agents).map(id => ['a stopped agent',id]),...list(policy?.revoked?.consents).map(id => ['an ended permission',id])]
  }},
  agent_door_agents:{ended:row => when(row.revoked,'a stopped agent')},
  agent_door_access_revocations:{key:['issuer','origin','business','installation_id','token_id'],ended:() => [['an ended permission']]},
  agent_door_standing_approvals:{gone:'a yes taken back',ended:row => when(row.revoked_at,'a yes taken back')},
  agent_door_approvals:{ended:row => when(['rejected','denied'].includes(row.state) || json(row.saved)?.withdrawn,'a declined request')},
  // Campaigns. A purchase that the network refused leaves no row. An ad that was bought paused was never stopped.
  trivet_campaigns:{gone:'an ended purchase',ended:row => when(row.status === 'stopped' || row.pending === 'stop','a stopped campaign'),
    resting:row => when(row.status === 'paused' || row.pending === 'pause','a paused campaign')},
  // A person can stop an ad before the network has named it. Then only this record says so.
  trivet_campaign_decisions:{ended:row => when(json(row.evidence)?.stop,'a stopped campaign')},
  trivet_lost_purchases:{key:['campaign'],ended:row => when(row.closed_at && !row.found_at,'a purchase closed as lost')},
  // The network refused these three, so nothing was paused.
  trivet_google_pauses:{key:['request'],ended:row => when(row.confirmed || !['invalid_request','rate_limited','access_denied'].includes(row.response),'a campaign paused at Google')},
}

async function* rows(path) {
  for await (const record of fileRecords(path)) if (record.kind === 'part') for (const {kind,table,row} of record.items)
    if (kind === 'row' && Object.hasOwn(endings,table)) {
      const {key = ['id'],ended,resting,gone} = endings[table]
      yield {table,gone,id:table+' '+JSON.stringify(key.map(column => row[column])),ended:ended(row),resting:resting?.(row) ?? []}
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

  const lost = new Set(), later = new Map()
  // A request that nobody declined needs no place in memory.
  for await (const {id,gone,ended,resting} of rows(newer)) if (gone || ended.length || resting.length) later.set(id,{ended,resting})
  const holds = new Set(after.tables.map(table => table.name))
  for await (const {id,table,gone,ended,resting} of rows(older)) {
    const now = later.get(id)
    if (!now) { if (gone && holds.has(table)) lost.add(gone); continue }
    later.delete(id)
    const had = new Set([...ended,...resting].map(String))
    for (const mark of [...now.ended,...now.resting]) if (!had.has(String(mark))) lost.add(mark[0])
  }
  for (const {ended} of later.values()) for (const [words] of ended) lost.add(words)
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
