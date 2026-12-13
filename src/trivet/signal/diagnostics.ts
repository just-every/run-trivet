import { readReceipt } from './receipt.ts'
import { currency, invalid, micros, providerValue, record, timestamp, token } from './validate.ts'

const statuses = ['REQUEST_STATUS_UNKNOWN', 'PROCESSING', 'SUCCESS', 'PARTIAL_SUCCESS', 'FAILED'] as const

function count(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(value)) return
  const result = Number(value)
  if (Number.isSafeInteger(result)) return result
}

function details(info: unknown, field: string, size: number) {
  if (info === undefined) return []
  const entries = record(info)?.[field]
  if (!Array.isArray(entries)) return
  const result: { reason: string; recordCount: number; recordIndices: number[] }[] = []
  for (const entry of entries) {
    const detail = record(entry)
    if (!detail || typeof detail.reason !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(detail.reason)) return
    const recordCount = count(detail.recordCount)
    const indices = detail.recordIndices === undefined ? [] : detail.recordIndices
    if (recordCount === undefined || recordCount > size || !Array.isArray(indices)) return
    const recordIndices: number[] = []
    for (const index of indices) {
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= size) return
      recordIndices.push(index)
    }
    if (new Set(recordIndices).size !== recordIndices.length || recordIndices.length > recordCount) return
    result.push({ reason: detail.reason, recordCount, recordIndices })
  }
  return result
}

export function diagnostics(input: Record<string, unknown>) {
  const receipt = readReceipt(input.receipt)
  const observedAt = timestamp(input.observedAt)
  if (!receipt || !observedAt || observedAt < receipt.observedAt || input.requestId !== receipt.requestId) {
    return invalid('invalid_status_observation')
  }
  const rows = record(input.response)?.requestStatusPerDestination
  if (!Array.isArray(rows) || rows.length > 1) return invalid('invalid_status_response')
  const { account, action, events } = receipt.disclosure
  const row = record(rows[0])
  const destination = record(row?.destination)
  const operating = record(destination?.operatingAccount)
  const status = rows.length === 0 ? 'REQUEST_STATUS_UNKNOWN' :
    statuses.find(candidate => candidate === row?.requestStatus)
  if (!status || (rows.length && (
    operating?.accountType !== 'GOOGLE_ADS' || operating.accountId !== account ||
    destination?.productDestinationId !== action
  ))) return invalid('invalid_status_destination_or_state')

  const errors = details(row?.errorInfo, 'errorCounts', events.length)
  const warnings = details(row?.warningInfo, 'warningCounts', events.length)
  const ingestion = row?.eventsIngestionStatus
  const recordCount = ingestion === undefined ? null : count(record(ingestion)?.recordCount)
  if (!errors || !warnings || (recordCount !== null && recordCount !== events.length) ||
      (errors.length && status !== 'FAILED' && status !== 'PARTIAL_SUCCESS')) {
    return invalid('invalid_status_details')
  }

  const failed = new Set(errors.flatMap(error => error.recordIndices))
  const indexed = failed.size > 0 && failed.size < events.length &&
    errors.every(error => error.recordCount === error.recordIndices.length)
  const eventProcessing = events.map((event, index) => {
    let processing = 'unknown'
    if (status === 'FAILED' || failed.has(index)) processing = 'failed'
    else if (status === 'SUCCESS' || (status === 'PARTIAL_SUCCESS' && indexed)) processing = 'processed'
    return { eventId: event.eventId, transactionId: event.transactionId, processing }
  })
  return {
    ok: true, requestId: receipt.requestId, account, action, observedAt, status, recordCount, errors,
    warnings, eventProcessing, attribution: 'unverified',
  }
}

export function correction(input: Record<string, unknown>) {
  const receipt = readReceipt(input.receipt)
  if (!receipt || !token(input.eventId)) return invalid('invalid_original')
  const { account, action, events } = receipt.disclosure
  const event = events.find(event => event.eventId === input.eventId)
  if (!event) return invalid('original_event_not_found')
  const original = { requestId: receipt.requestId, account, action, ...event }
  switch (input.kind) {
    case 'retract':
    case 'replace_identifiers':
      return { ok: true, original, capability: 'unsupported' }
    case 'restate': {
      const { valueMicros, currency: code } = input
      if (!micros(valueMicros) || !currency(code) || providerValue(valueMicros) === undefined) {
        return invalid('invalid_value_or_currency')
      }
      return {
        ok: true, original, valueMicros, currency: code, capability: 'supported_if_matched',
        code: 'unmatched_transaction_can_create_conversion',
      }
    }
    default: return invalid('invalid_correction_kind')
  }
}
