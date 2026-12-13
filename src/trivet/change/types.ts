export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Fields = { [key: string]: Json }
export type Provider = 'google' | 'microsoft' | 'meta'
export type Kind = 'budget' | 'campaign' | 'adGroup' | 'keyword' | 'negative' | 'adSet' | 'ad'
export type Ref = { id: string } | { change: string }
export type Owner = 'trivet' | 'stump' | 'external' | 'unknown'
export type Status = 'paused' | 'enabled' | 'other'

export interface Item {
  key: string
  kind: Kind
  action: 'create' | 'edit' | 'launch' | 'pause' | 'resume'
  target: string | null
  parent: Ref | null
  fields: Fields
}

export interface Scope {
  provider: Provider
  account: string
  currency: string
}

export interface Request extends Scope {
  id: string
  revision: number
  expectedOutcome: string
  observeOn: string
  context: { targeting: string; creative: string; schedule: string; budget: string }
  items: Item[]
}

export interface Observation {
  key: string
  version: string
  owner: Owner
  target: string | null
  parent: string | null
  values: Fields
  configuredStatus: Status | null
  effectiveStatus: string | null
  reviewStatus: string | null
  affectedCampaigns: { id: string; owner: Owner }[]
  impactComplete: boolean
  observedAt: string
}

export type Mutation =
  | { provider: 'google'; path: string; body: Fields }
  | { provider: 'microsoft'; action: string; body: Fields; adType?: 'ResponsiveSearchAd' }
  | { provider: 'meta'; path: string; body: Fields }

export interface Line {
  item: Item
  before: Observation
  desired: Fields
  mutation: Mutation | null
  blocked: string | null
}

export interface Preview {
  request: Request
  observations: Observation[]
  lines: Line[]
}

export interface Attempt {
  requestId: string
  revision: number
  scope: Scope
  key: string
  kind: Kind
  target: string | null
  parent: string | null
  expectedVersion: string
  desired: Fields
  mutation: Mutation
}

export interface Receipt {
  state: 'accepted' | 'rejected' | 'unknown'
  providerRequestId?: string
  resourceId?: string
  detail?: string
}

export type Evidence =
  | { requestId: string; state: 'applied'; evidenceId: string; providerRequestId?: string; observation: Observation }
  | { requestId: string; state: 'unapplied'; evidenceId: string; providerRequestId?: string }
  | { requestId: string; state: 'unknown'; detail: string }

export type Readback =
  | { state: 'applied'; evidenceId: string; observation: Observation }
  | { state: 'unapplied'; evidenceId: string; detail?: string }
  | { state: 'unknown'; detail: string; observation?: Observation }

export interface Entry {
  request: Request
  attempt: Attempt
  receipt?: Receipt
  readback: Readback
}

export interface ChangeRecord {
  revision: number
  identity: string
  preview: string
  entries: Record<string, Entry[]>
}

export interface Journal {
  load(): Promise<ChangeRecord | null>
  save(record: ChangeRecord): Promise<void>
}

export interface Guard {
  phase: 'observe' | 'submit' | 'readback'
  request: Request
  item: Item
  attempt?: Attempt
  current?: Observation
}

export interface ChangeTransport {
  // Serialize the account and change ID in the authenticated company's namespace.
  exclusive<T>(scope: Scope, changeId: string, run: (journal: Journal) => Promise<T>): Promise<T>
  authorize(guard: Guard): Promise<{ allowed: true } | { allowed: false; reason: string }>
  observe(request: Request, item: Item, binding: { parent: string | null; desired: Fields }): Promise<Observation>
  submit(attempt: Attempt): Promise<Receipt>
  readback(attempt: Attempt, receipt?: Receipt): Promise<Evidence>
}
