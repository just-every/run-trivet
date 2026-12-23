/**
 * The ad-network edge. Every provider sits behind this interface; docs/campaigns.md documents it
 * and the HTTP form a modelled or brokered network speaks. Money is integer millionths of the
 * campaign currency. Days are UTC calendar dates, YYYY-MM-DD.
 */
export type NetworkStatus = 'active' | 'paused' | 'stopped' | 'in_review' | 'rejected'
export type DesiredStatus = 'active' | 'paused' | 'stopped'

export interface Audience {
  locations: string[]
  ageMin?: number
  ageMax?: number
  languages?: string[]
  keywords?: string[]
  interests?: string[]
}

export interface Creative {
  headline: string
  body: string
  /** Trivet adds utm_source, utm_medium and utm_campaign before the network sees it. */
  destination: string
  imageUrl?: string
}

export interface CampaignSpec {
  name: string
  currency: string
  dailyBudgetMicros: number
  /** Lifetime hard cap. The network stops delivery when the campaign has spent this much. */
  capMicros: number
  startDate: string | null
  endDate: string | null
  audience: Audience
  creative: Creative
}

/** The longest note Trivet keeps, in characters. */
export const longestNote = 4000
/** These stand in for a note that repeated a connection detail or was too long. What they replaced is unknown, so they are no evidence of a changed campaign. */
export const withheldNote = 'Withheld: the note repeated a connection detail.', longNote = 'Withheld: the note was too long.'
export const isWithheld = (note: string | null | undefined) => note === withheldNote || note === longNote

export interface NetworkCampaign extends CampaignSpec {
  id: string
  status: NetworkStatus
  /** The network's review note, for example a policy rejection reason. */
  review: string | null
  version: string
  spentMicros: number
}

export interface SpendDay {
  campaign: string
  day: string
  spendMicros: number
  impressions: number
  clicks: number
  conversions: number
}

export interface SpendReport {
  asOf: string
  /** Days before this date are final. Later days can still change. */
  finalThrough: string
  days: SpendDay[]
}

export interface AdNetwork {
  /** The network name, also the default utm_source. */
  name: string
  source: string
  /** What the owner must still supply before this network can act. Empty when connected. */
  missing: string[]
  create(requestId: string, spec: CampaignSpec, status: 'active' | 'paused'): Promise<NetworkCampaign>
  /** The campaign a create with this requestId made, if any. */
  find(requestId: string): Promise<NetworkCampaign | null>
  read(id: string, purpose?: 'inspection'): Promise<NetworkCampaign>
  update(id: string, requestId: string, expectedVersion: string, set: Partial<CampaignSpec>): Promise<NetworkCampaign>
  setStatus(id: string, requestId: string, status: DesiredStatus): Promise<NetworkCampaign>
  spend(ids: string[], from: string, to: string): Promise<SpendReport>
}

/** An expired or withdrawn token looks like any other refusal to an agent, and ads go on spending meanwhile. Say both. */
export const tokenRefused = {
  message: 'The ad network does not accept the access token in Trivet’s settings (HTTP 401). It has probably expired or was withdrawn. Nothing changed at the network, and campaigns that run there keep running and spending.',
  needs: ['TRIVET_AD_NETWORK_TOKEN, a current bearer token from the ad network'],
  next: 'Ask the owner to issue a new token at the ad network and replace TRIVET_AD_NETWORK_TOKEN, with Replace the network token in docs/campaigns.md. To stop an ad before that, the owner uses the network’s own page. Then read each campaign by id.',
}

/**
 * `refused`: the network answered no; nothing changed. `unavailable`: no usable answer, so a
 * write's outcome is unknown until read back. `not_connected`: the owner has not supplied the
 * network yet (`needs` says what).
 */
export class NetworkFailure extends Error {
  constructor(readonly kind: 'refused' | 'unavailable' | 'not_connected', message: string,
    /** `named`: a lookup by request ID did name a campaign, in an answer Trivet cannot use. */
    readonly details: { code?: string; field?: string; needs?: string[]; named?: boolean } = {}) {
    super(message)
  }
}
