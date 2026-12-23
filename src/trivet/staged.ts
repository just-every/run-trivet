// Comparisons on their way into the store. Two years of them are more than a Worker can send to the database at once, so
// each goes there alone, and one transaction then saves them all or none. Nothing reads them here as figures.
export type Staged = {id: string; month: string; snapshot: string; sources: string}

/** Work that stopped halfway leaves its rows behind. No call runs this long, so they belong to nobody. */
const abandoned = 3_600_000
export const dropAbandoned = (db: D1Database, now: number) => db.prepare('DELETE FROM trivet_staged WHERE at<?').bind(now-abandoned).run()
export const unstage = (db: D1Database, job: string) => db.prepare('DELETE FROM trivet_staged WHERE job=?').bind(job)

/** Runs the work with a way to stage rows for it. Whatever happens, its rows are gone afterwards. */
export async function staging<T>(db: D1Database, job: string, now: number, work: (stage: (row: Staged) => Promise<void>) => Promise<T>): Promise<T> {
  await db.batch([unstage(db,job),db.prepare('DELETE FROM trivet_staged WHERE at<?').bind(now-abandoned)])
  try {
    return await work(async ({id,month,snapshot,sources}) => {
      await db.prepare('INSERT INTO trivet_staged(job,id,at,month,snapshot,sources) VALUES(?,?,?,?,?,?)').bind(job,id,now,month,snapshot,sources).run()
    })
  } finally { await unstage(db,job).run() }
}
