import type { Disclosure } from './receipt.ts'
import type { EventSource } from './validate.ts'

interface GoogleAdsAccount {
  readonly accountType: 'GOOGLE_ADS'
  readonly accountId: string
}

export interface DataManagerEvent {
  readonly transactionId: string
  readonly eventTimestamp: string
  readonly eventSource: EventSource
  readonly adIdentifiers: { readonly gclid: string }
  readonly consent: {
    readonly adUserData: 'CONSENT_GRANTED'
    readonly adPersonalization: 'CONSENT_DENIED'
  }
  readonly conversionValue: number
  readonly currency: string
}

export interface DataManagerRequest {
  readonly destinations: readonly [{
    readonly operatingAccount: GoogleAdsAccount
    readonly loginAccount: GoogleAdsAccount
    readonly productDestinationId: string
  }]
  readonly events: readonly DataManagerEvent[]
  readonly validateOnly: boolean
}

/** Implementations must check current authority, Pause and the declared external before any call. */
export interface SignalTransport {
  ingest(request: DataManagerRequest, disclosure: Disclosure): Promise<unknown>
  retrieveStatus(requestId: string, disclosure: Disclosure): Promise<unknown>
}
