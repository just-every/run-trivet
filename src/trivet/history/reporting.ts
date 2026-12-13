export interface ReportingPage<Row> {
  results?: readonly Row[]
  nextPageToken?: string
}

export interface ReportingCheckpoint<Row> {
  readonly rows: readonly Row[]
  readonly nextPageToken: string | null
  readonly completedTokens: readonly (string | null)[]
}

/** Bind read to one Google Ads Search account and query. Persist a returned checkpoint as a unit. */
export async function readReportingPage<Row>(
  read: (pageToken: string | null) => Promise<ReportingPage<Row>>,
  checkpoint?: ReportingCheckpoint<Row>,
): Promise<ReportingCheckpoint<Row>> {
  if (checkpoint && checkpoint.nextPageToken === null) return checkpoint
  const token = checkpoint?.nextPageToken ?? null
  const page = await read(token)
  const nextPageToken = page.nextPageToken || null
  const completedTokens = [...(checkpoint?.completedTokens ?? []), token]
  if (nextPageToken !== null && completedTokens.includes(nextPageToken)) {
    throw new Error('Google Ads Search repeated a completed page token.')
  }
  return {
    rows: [...(checkpoint?.rows ?? []), ...(page.results ?? [])],
    nextPageToken,
    completedTokens,
  }
}
