// Compares every record of two saved copies of an installation: `.rer` archives or `.sql` exports of D1.
// Prints table names, counts and who must be invited again, never another record. Exits 1 when a record of the first
// file is missing from the second or changed there. `--missing FILE` writes those records of Trivet's own tables as SQL that adds them again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const usage = message => { console.error(message); process.exit(2) }
const args = process.argv.slice(2), at = args.indexOf('--missing')
const out = at < 0 ? null : args.splice(at, 2)[1]
if (args.length !== 2 || at >= 0 && !out)
  usage('Usage: node scripts/compare-copies.mjs FIRST SECOND [--missing FILE.sql]   (two .rer archives or two .sql exports)')
if (out && existsSync(out)) usage(`${out} already exists. Give --missing the name of a new file.`)
if (args[0].endsWith('.sql') !== args[1].endsWith('.sql')) usage('Compare two .rer archives or two .sql exports, not one of each.')

const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v)
const keyOf = columns => columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name)

function archive(file) {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  const [manifest] = lines, parts = lines.filter(line => line.kind === 'part')
  if (manifest?.kind !== 'manifest' || lines.at(-1).kind !== 'closing' || parts.length !== manifest.partCount)
    throw new Error(`${file} is not a complete archive.`)
  const tables = new Map(manifest.tables.map(({ name, columns }) => [name, { key: keyOf(columns), rows: [] }]))
  for (const item of parts.flatMap(part => part.items)) {
    const name = item.kind === 'row' ? item.table : '(stored files)'
    if (!tables.has(name)) tables.set(name, { key: [], rows: [] })
    tables.get(name).rows.push(item.row ?? item)
  }
  return tables
}

function database(file) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  db.exec(readFileSync(file, 'utf8'))
  const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()
  return new Map(names.map(({ name }) =>
    [name, { key: keyOf(db.prepare(`PRAGMA table_info("${name}")`).all()), rows: db.prepare(`SELECT * FROM "${name}"`).all() }]))
}

// An import ends everybody's access except the owner's on purpose, and notes that. Those marks are not changed records,
// and neither is an agent's count of its requests in the last minute.
const kept = (name, row) => {
  if (name === 'agent_door_agents') { const { requests, window, ...agent } = row; return agent }
  if (name === 'oa_operators') { const { version, status, last_signin_at, ...person } = row; return person }
  if (name === 'oa_auth_settings') { const { generation, ...settings } = row; return settings }
  return row
}
const literal = value => value === null ? 'NULL' : typeof value === 'number' ? String(value)
  : typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : usage('A missing record holds a value this script cannot write as SQL.')

const [first, second] = args.map(file => file.endsWith('.sql') ? database(file) : archive(file))
const none = { key: [], rows: [] }, again = []
const total = { records: 0, missing: 0, changed: 0, added: 0 }
for (const name of [...new Set([...first.keys(), ...second.keys()])].sort()) {
  if (name === 'oa_invitation_cancellations') continue
  const { key, rows } = first.get(name) ?? none, later = (second.get(name) ?? none).rows
  const left = new Map()
  for (const text of later.map(row => canonical(kept(name, row)))) left.set(text, (left.get(text) ?? 0) + 1)
  const id = row => key.length ? canonical(key.map(column => row[column])) : canonical(row)
  const ids = new Set(later.map(id)), count = { missing: 0, changed: 0, added: 0 }
  let same = 0
  for (const row of rows) {
    const text = canonical(kept(name, row))
    if (left.get(text)) { left.set(text, left.get(text) - 1); same++ }
    else if (ids.has(id(row))) count.changed++
    else {
      count.missing++
      if (name.startsWith('trivet_') && out) again.push(`INSERT INTO "${name}"(${Object.keys(row).map(column => `"${column}"`)}) VALUES(${Object.values(row).map(literal)});`)
    }
  }
  count.added = later.length - same - count.changed
  total.records += rows.length
  for (const kind of ['missing', 'changed', 'added']) total[kind] += count[kind]
  const word = count.missing ? 'MISSING' : count.changed ? 'changed' : count.added ? 'added' : 'same'
  console.log(`${word.padEnd(7)} ${name}: ${rows.length} in the first` + (word === 'same' ? '' :
    `, ${count.missing} missing from the second, ${count.changed} changed there, ${count.added} only there`))
}
const access = new Map((second.get('oa_operators') ?? none).rows.map(person => [person.id, person.status]))
for (const { id, display_name, email, status } of (first.get('oa_operators') ?? none).rows)
  if (status !== 'inactive' && access.get(id) === 'inactive') console.log(`Invite again after a restore: ${display_name || email} (was ${status})`)
console.log(total.missing || total.changed || total.added
  ? `Of ${total.records} records, ${total.missing} are missing from the second file and ${total.changed} are changed there. ${total.added} are only there.`
  : `Every one of ${total.records} records is in the second file, unchanged, and nothing else is.`)
if (out) {
  writeFileSync(out, again.join('\n') + '\n', { mode: 0o600, flag: 'wx' })
  console.log(`${again.length} missing records written to ${out}.`)
}
process.exitCode = total.missing || total.changed ? 1 : 0
