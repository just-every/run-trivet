import {
  batchLimit, currency, eventSource, invalid, micros, providerRequestId, providerValue, readDestination, record,
  timestamp, token,
} from './validate.ts'
import type { EventSource } from './validate.ts'

export interface DisclosedEvent {
  readonly eventId: string
  readonly transactionId: string
  readonly eventTimestamp: string
  readonly source: EventSource
  readonly valueMicros: number
  readonly currency: string
  readonly consentAt: string
  readonly consentEvidence: string
}

export interface Disclosure extends Exclude<ReturnType<typeof readDestination>, string> {
  readonly asOf: string
  readonly purpose: 'conversion_measurement'
  readonly policyRef: string
  readonly validateOnly: boolean
  readonly events: readonly DisclosedEvent[]
}

interface Receipt {
  readonly requestId: string
  readonly observedAt: string
  readonly disclosure: Disclosure
}

function readDisclosure(value: unknown): Disclosure | undefined {
  const input = record(value)
  if (!input) return
  const { purpose, policyRef, validateOnly, events } = input
  const asOf = timestamp(input.asOf)
  if (!asOf || purpose !== 'conversion_measurement' || !token(policyRef) ||
      typeof validateOnly !== 'boolean' || !Array.isArray(events) ||
      events.length === 0 || events.length > batchLimit) return
  const destination = readDestination(input, asOf)
  if (typeof destination === 'string') return

  const disclosed: DisclosedEvent[] = []
  const eventIds = new Set<string>()
  const transactions = new Set<string>()
  for (const value of events) {
    const event = record(value)
    if (!event) return
    const { eventId, transactionId, source, valueMicros, currency: code, consentEvidence } = event
    const eventTimestamp = timestamp(event.eventTimestamp)
    const consentAt = timestamp(event.consentAt)
    if (!token(eventId) || !token(transactionId) || transactionId.length > 64 ||
        eventIds.has(eventId) || transactions.has(transactionId) ||
        !eventTimestamp || eventTimestamp > asOf || !consentAt || consentAt > eventTimestamp ||
        !token(consentEvidence) || !eventSource(source) || !currency(code) ||
        !micros(valueMicros) || providerValue(valueMicros) === undefined) return
    eventIds.add(eventId)
    transactions.add(transactionId)
    disclosed.push({
      eventId, transactionId, eventTimestamp, source, valueMicros, currency: code, consentAt, consentEvidence,
    })
  }
  return { ...destination, asOf, purpose, policyRef, validateOnly, events: disclosed }
}

export function readReceipt(value: unknown): Receipt | undefined {
  const receipt = record(value)
  if (!receipt || !providerRequestId(receipt.requestId)) return
  const observedAt = timestamp(receipt.observedAt)
  const disclosure = readDisclosure(receipt.disclosure)
  if (!disclosure || disclosure.validateOnly || !observedAt || observedAt < disclosure.asOf) return
  return { requestId: receipt.requestId, observedAt, disclosure }
}

export function readReceipts(value: unknown): Map<string, Receipt> | undefined {
  const receipts = new Map<string, Receipt>()
  if (value === undefined) return receipts
  if (!Array.isArray(value)) return
  for (const item of value) {
    const receipt = readReceipt(item)
    if (!receipt || receipts.has(receipt.requestId)) return
    receipts.set(receipt.requestId, receipt)
  }
  return receipts
}

export function recordReceipt(input: Record<string, unknown>) {
  const requestId = record(input.response)?.requestId
  const disclosure = readDisclosure(input.disclosure)
  const observedAt = timestamp(input.observedAt)
  if (!disclosure || !observedAt || observedAt < disclosure.asOf || !providerRequestId(requestId)) {
    return invalid('invalid_receipt')
  }
  if (disclosure.validateOnly) return invalid('validation_only')
  const receipts = readReceipts(input.receipts)
  if (!receipts) return invalid('invalid_receipts')

  const existing = receipts.get(requestId)
  if (existing) {
    if (JSON.stringify(existing.disclosure) !== JSON.stringify(disclosure)) {
      return invalid('request_id_conflict')
    }
    return { ok: true, added: false, receipt: existing }
  }

  const eventIds = new Set(disclosure.events.map(event => event.eventId))
  const transactions = new Set(disclosure.events.map(event => event.transactionId))
  for (const receipt of receipts.values()) {
    if (receipt.disclosure.account !== disclosure.account || receipt.disclosure.action !== disclosure.action) continue
    if (receipt.disclosure.events.some(event => eventIds.has(event.eventId) || transactions.has(event.transactionId))) {
      return invalid('duplicate_identity')
    }
  }
  return { ok: true, added: true, receipt: { requestId, observedAt, disclosure } }
}
