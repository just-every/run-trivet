export type Source = 'historyCsv'|'evidenceCsv'

export class SourceError extends Error {
  source: Source
  constructor(source: Source, message: string) {
    super(message)
    this.source = source
  }
}

export function fromSource<T>(source: Source, read: () => T): T {
  try { return read() }
  catch (error) {
    throw new SourceError(source,error instanceof Error ? error.message : 'Check the CSV data.')
  }
}
