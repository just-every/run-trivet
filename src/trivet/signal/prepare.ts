import { readReceipts } from './receipt.ts'
import type { Disclosure, DisclosedEvent } from './receipt.ts'
import type { DataManagerEvent, DataManagerRequest } from './transport.ts'
import {
  batchLimit, currency, dayMs, eventSource, invalid, micros,
  providerValue, readDestination, record, timestamp, token,
} from './validate.ts'

function readEvent(event: Record<string, unknown>, asOf: string, windowDays: number):
  string | { disclosure: DisclosedEvent; wire: DataManagerEvent } {
  if (event.firstParty !== true) return 'first_party_required'
  const { eventId, transactionId, source, valueMicros, gclid } = event
  if (!token(eventId)) return 'invalid_identity'
  if (!token(transactionId) || transactionId.length > 64) return 'invalid_transaction_id'
  const eventTimestamp = timestamp(event.occurredAt)
  if (!eventTimestamp || !eventSource(source)) return 'invalid_event_time_or_source'
  const age = Date.parse(asOf) - Date.parse(eventTimestamp)
  if (age < 0 || age > 90 * dayMs) return 'event_outside_upload_window'
  if (event.clickAt !== undefined) {
    const clickAt = timestamp(event.clickAt)
    if (!clickAt) return 'invalid_click_time'
    const delay = Date.parse(eventTimestamp) - Date.parse(clickAt)
    if (delay < 0 || delay > windowDays * dayMs || age + delay > 90 * dayMs) return 'click_outside_window'
  }
  const consent = record(event.consent)
  if (consent?.adUserData !== 'granted') return 'ad_user_data_consent_required'
  const consentAt = timestamp(consent.capturedAt)
  if (!token(consent.evidence) || !consentAt || consentAt > eventTimestamp) return 'invalid_consent_evidence'
  if (typeof gclid !== 'string' || !/^[A-Za-z0-9_-]{1,500}$/.test(gclid)) return 'gclid_required'
  const code = event.currency
  if (!currency(code) || !micros(valueMicros)) return 'invalid_value_or_currency'
  const conversionValue = providerValue(valueMicros)
  if (conversionValue === undefined) return 'unrepresentable_provider_value'
  return {
    disclosure: {
      eventId, transactionId, eventTimestamp, source, valueMicros, currency: code,
      consentAt, consentEvidence: consent.evidence,
    },
    wire: {
      transactionId, eventTimestamp, eventSource: source, adIdentifiers: { gclid },
      consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' },
      conversionValue, currency: code,
    },
  }
}

export function prepare(input: Record<string, unknown>, build: boolean) {
  const { events, validateOnly } = input
  const asOf = timestamp(input.asOf)
  if (!asOf || !Array.isArray(events) || events.length > batchLimit) return invalid('invalid_batch')
  if (build && typeof validateOnly !== 'boolean') return invalid('validate_only_required')
  const policy = record(input.policy)
  const resolved = readDestination(input.destination, asOf)
  const destination = typeof resolved === 'string' ? null : resolved
  const receipts = readReceipts(input.receipts)
  if (!receipts) return invalid('invalid_receipts')

  const eventIds = new Set<string>()
  const transactions = new Set<string>()
  for (const receipt of receipts.values()) {
    if (receipt.disclosure.account !== destination?.account ||
        receipt.disclosure.action !== destination?.action) continue
    for (const event of receipt.disclosure.events) {
      eventIds.add(event.eventId)
      transactions.add(event.transactionId)
    }
  }
  const disclosed: DisclosedEvent[] = []
  const wire: DataManagerEvent[] = []
  const exclusions: { index: number; eventId: string | null; code: string }[] = []
  const policyRef = policy?.reference
  const allowed = policy?.decision === 'allow' && policy.purpose === 'conversion_measurement' &&
    policy.account === destination?.account && policy.action === destination?.action && token(policyRef)
  for (const [index, value] of events.entries()) {
    const event = record(value)
    const id = event?.eventId
    const excluded = (code: string) => exclusions.push({ index, eventId: token(id) ? id : null, code })
    if (!event || typeof event.selected !== 'boolean') {
      excluded('invalid_selection')
      continue
    }
    if (!event.selected) {
      excluded('local_only')
      continue
    }
    if (typeof resolved === 'string') {
      excluded(resolved)
      continue
    }
    if (!allowed) {
      excluded('policy_not_allowed')
      continue
    }
    const result = readEvent(event, asOf, resolved.windowDays)
    if (typeof result === 'string') {
      excluded(result)
      continue
    }
    const item = result.disclosure
    if (eventIds.has(item.eventId) || transactions.has(item.transactionId)) {
      excluded('duplicate_identity')
      continue
    }
    eventIds.add(item.eventId)
    transactions.add(item.transactionId)
    disclosed.push(item)
    wire.push(result.wire)
  }

  const disclosure: Disclosure | null = destination && token(policyRef) && disclosed.length ? {
    ...destination, asOf, purpose: 'conversion_measurement', policyRef,
    validateOnly: validateOnly !== false || !build, events: disclosed,
  } : null
  const request: DataManagerRequest | null = build && disclosure ? {
    destinations: [{
      operatingAccount: { accountType: 'GOOGLE_ADS', accountId: disclosure.account },
      loginAccount: { accountType: 'GOOGLE_ADS', accountId: disclosure.loginAccount },
      productDestinationId: disclosure.action,
    }],
    validateOnly: disclosure.validateOnly,
    events: wire,
  } : null
  return { ok: true, disclosure, exclusions, request }
}
