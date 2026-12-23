import type { ToolContext } from '../modules/agent-door/index.ts'
import { hash } from './adbuy/store.ts'

const keys = ['reference','account','month','day','date','from','to','campaignId','source','campaign','currency']

/** What tells a row apart from the others of its list: its own id, or the fields that name it, each with its name. */
function rowId(row: Record<string, unknown>) {
  if (typeof row.id === 'string' || typeof row.id === 'number') return row.id
  const named = keys.filter(key => typeof row[key] === 'string').map(key => [key,row[key]])
  return named.length ? named.length === 1 ? String(named[0][1]) : JSON.stringify(Object.fromEntries(named)) : undefined
}

/**
 * A report that a person approved runs again each time the agent collects it. The door then holds the new answer to the
 * records the approval named, which it tells apart by `id`, and leaves out what it cannot place. In a report that would
 * hide a campaign or a gap behind a total that counts it. So every row gets an id: a row with a new figure or in another
 * place is the same row. The ids of all rows, each under the row that holds it, and every plain list are one record more:
 * if one is added or gone, the door refuses the collection and the agent asks again.
 */
export async function heldReport<T>(ctx: ToolContext, tool: string, result: T): Promise<T | {id: string, approvedRows: {id: string}}> {
  if (!ctx.approvers.length || !result || typeof result !== 'object') return result
  const listed: string[] = []
  function named(value: unknown, path: string, inList = false): unknown {
    if (Array.isArray(value)) {
      listed.push(path+'='+value.length)
      return value.map(item => named(item,path,true))
    }
    if (!value || typeof value !== 'object') {
      if (inList) listed.push(path+'='+JSON.stringify(value))
      return value
    }
    const row = value as Record<string, unknown>, id = inList ? rowId(row) : undefined
    const at = inList ? path+'['+JSON.stringify(id ?? value)+']' : path
    // Where the approved answer had nothing, the door keeps it empty, so a figure that appears counts as a new record too.
    listed.push(at+'={}')
    const fields = Object.fromEntries(Object.entries(row).map(([key,item]) => [key,named(item,at+'.'+key)]))
    return id === undefined ? fields : {id,...fields}
  }
  const report = named(result,'') as object
  return {id:tool,...report,approvedRows:{id:await hash(...listed.sort())}}
}
