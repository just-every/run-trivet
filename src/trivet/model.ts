import { quote } from './quote.ts'

// One report is a dated snapshot for one ad account. Money uses integer millionths
// of the named currency, including refunds (negative). Dates are YYYY-MM-DD.
export interface Period {
  account: string
  month: string // YYYY-MM in the source time zone
  currency: string
  timeZone: string
  extracted: string
  asOf: string
  windowDays: number
  qualification: string // definition and version
  controlMicros: number // provider account spend total
  /** What the sales file of many months says and the rows of this month do not show: that it dates qualified leads at all, and the
   * campaigns of leads and orders without an inquiry date, which can belong to this month. */
  sheet?: { qualified?: true; undated?: string[] }
}

export interface Submission extends Period {
  historyCsv: string
  evidenceCsv: string
}

export interface Spend {
  campaign: string
  name: string
  cost: number | null
  clicks: number | null
  impressions: number | null
  conversions: number | null
  rows: number[] // source row numbers
  grain: 'monthly' | 'daily'
  missingDays: string[]
  days?: {
    day: string
    cost: number | null
    clicks: number | null
    impressions: number | null
    conversions: number | null
    costIncomplete: boolean
  }[]
}

export interface History {
  days?: {day: string; cost: number | null}[]
  campaigns: Spend[]
  spend: number
  variance: number // control less imported
  incompleteSpend?: boolean
  findings: string[]
}

export interface Match {
  contact: string
  deal: string
  /** A unique order identified by this receipt or inquiry when the source row omits the deal ID. */
  linkedDeal?: string
  receipt: string
  click: string
  campaign: string | null
  reason: string | null
  qualified: boolean
  won: boolean
  booked: number
  net: number
  /** A dated receipt of zero, as distinct from a row that contributed no cash figure. */
  measuredZero?: true
  currency: string
  row: number
  /** The campaign the row names although this month cannot credit it: it has no spend here, or the money is in another currency. */
  names?: string
}

export interface Outcomes {
  qualified: number
  won: number
  booked: number
  net: number
}

/** A total cannot stand for all contributing rows if one of them lacks the measure. */
export const completeSum = (values: (number | null)[]) =>
  values.includes(null) ? null : values.reduce<number>((total,value) => total + value!,0)

export interface ValueException {
  kind: 'booked' | 'net'
  rows: number[]
  reason: string
  amounts: { currency: string | null; micros: number }[]
  /** A receipt missing a valid date or native amount. null if its campaign is unknown, "none" for a known referral. */
  pendingCampaign?: string | null
}

export interface Evidence {
  /** Columns in the sales file, independent of which rows received credit. Earlier snapshots omit this. */
  stages?: { qualified: boolean; won: boolean; booked: boolean }
  exceptions?: ValueException[]
  withheldQualified?: { rows: number[]; reason: string }[]
  matches: Match[]
  attributed: { campaign: string; totals: Outcomes }[]
  unresolved: { currency: string; totals: Outcomes }[]
  findings: string[]
  /** The sales file has no column for money received. */
  noPayments?: true
}

export interface Comparison extends Spend {
  qualified: number | null
  won: number | null
  booked: number | null
  net: number | null
  costPerQualified: number | null
  returnOnSpend: number | null
}

/** A campaign ID as text inside a sentence. Google's are digits. Anything else came from a cell, so it is quoted. */
export const idText = (id: string) => /^[\w-]+$/.test(id) ? id : quote(id)

export const choices = ['Retain','Pause','Bounded experiment','Collect better data'] as const
export type Choice = typeof choices[number]

/** Set on a comparison made from another tool's files. It is what those files said, never something Trivet observed. */
export interface Imported {
  id: string // one import can hold many months
  source: string
  notes?: string
  // Rows of the same sales file with no inquiry date. They count in no month.
  undated: { rows: number; received: { currency: string | null; micros: number | null }[] }
}

export interface Report {
  imported?: Imported
  // Bind the link to its authoring decision. Restoring a snapshot copies its report.
  revision?: { id:string; supersedes:string }
  // Only explicit reviews have selections. Older snapshots retain their original recommendation.
  review?: { calls: { campaign:string; choice:Choice }[]; reasons:string }
  period: Period
  history: History
  evidence: Evidence
  campaigns: Comparison[]
  unmatchedSpend: number | null // unavailable when the file does not track qualification
  recommendation: string
  reasons: string[]
  revisit: string
}

export interface Decision {
  id: string
  recorded: string
  actor: string
  report: Report
}
