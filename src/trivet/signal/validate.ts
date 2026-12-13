export function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype === Object.prototype || prototype === null) {
    return value as Record<string, unknown>
  }
}

export function token(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~:/+=-]{0,127}$/.test(value)
}

export function accountId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{10}$/.test(value) && !/^0+$/.test(value)
}

export function actionId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
}

export function timestamp(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return
  const canonical = new Date(time).toISOString()
  if (canonical === value || canonical.replace('.000Z', 'Z') === value) return canonical
}

export function micros(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

const currencies = new Set(Intl.supportedValuesOf('currency'))

export function currency(value: unknown): value is string {
  return typeof value === 'string' && currencies.has(value)
}

export function providerValue(value: number): number | undefined {
  const units = value / 1_000_000
  // Keep the decimal in the provider JSON exact to the stored micro.
  const [whole = '', fraction = ''] = String(units).split('.')
  if (fraction.length <= 6 && Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0')) === value) {
    return units
  }
}

export const eventSources = ['WEB', 'APP', 'IN_STORE', 'PHONE', 'MESSAGE', 'OTHER'] as const
export type EventSource = typeof eventSources[number]

export function eventSource(value: unknown): value is EventSource {
  return eventSources.some(source => source === value)
}

export const batchLimit = 2000
export const dayMs = 86_400_000

export function invalid(code: string) {
  return { ok: false as const, code }
}

export function readDestination(value: unknown, asOf: string) {
  const destination = record(value)
  if (!destination) return 'destination_required'
  const { account, loginAccount, action, type, enabled, evidence, windowDays } = destination
  if (!accountId(account) || !accountId(loginAccount) || !actionId(action)) return 'invalid_destination_identity'
  if (type !== 'UPLOAD_CLICKS') return 'unsupported_conversion_action'
  if (enabled !== true) return 'conversion_action_disabled'
  const checkedAt = timestamp(destination.checkedAt)
  if (!token(evidence) || !checkedAt || checkedAt > asOf) return 'invalid_destination_evidence'
  if (typeof windowDays !== 'number' || !Number.isInteger(windowDays) ||
      windowDays < 1 || windowDays > 90) return 'invalid_click_window'
  return { account, loginAccount, action, type, enabled, evidence, checkedAt, windowDays }
}

export function providerRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,1024}$/.test(value)
}
