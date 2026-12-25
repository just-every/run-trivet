/** Its message is written here or in a parser and never quotes a source value, so an agent may read it. */
export class PlainError extends Error { plain = true }

/** The most one comparison and its two exports may take in the store. */
export const mostStored = 1_800_000
/** One month has more than one comparison can hold. Whoever sent many months at once is told which. */
export class TooLarge extends PlainError {}
export const tooLarge = () => new TooLarge('The comparison is too large. Limit both exports to the selected account and month.')

export type Source = 'historyCsv'|'evidenceCsv'|'accountCsv'

/** These name our own columns and record numbers. Any other finding can quote a private cell. */
const names = /^(Missing columns — |History CSV (is empty|has headers)|Ambiguous history header for |Duplicate evidence CSV headers|Supply a recognized |A payment date column |Record \d+ has (the wrong number of columns|conflicting columns for|an invalid) ?|Invalid CSV quoting in record \d+$|A quoted CSV field is incomplete|Rows [\d, ]+ (give one campaign different figures|have ambiguous [\w ()]+ segments) )/
export const quotesNothing = (finding: string) => names.test(finding)

export class SourceError extends Error {
  source: Source
  plain: boolean
  constructor(source: Source, message: string, plain = quotesNothing(message)) {
    super(message)
    this.source = source
    this.plain = plain
  }
}

export function fromSource<T>(source: Source, read: () => T): T {
  try { return read() }
  catch (error) {
    if (error instanceof PlainError) throw error
    throw new SourceError(source,error instanceof Error ? error.message : 'Check the CSV data.')
  }
}
