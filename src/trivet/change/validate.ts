import type { Fields, Json, Kind, Owner, Provider, Ref, Scope } from './types.ts'

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function object(value: Json | undefined, label: string, allowed?: string[]): Fields {
  check(value && typeof value === 'object' && !Array.isArray(value), label + ' must be an object')
  for (const key of Object.keys(value)) {
    check(!allowed || allowed.includes(key), label + ' has unsupported field ' + key)
  }
  return value
}

export function json(value: unknown): Json {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return Array.from(value, json)
  check(value && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'Expected JSON data')
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, json(child)]))
}

export function list(value: Json | undefined, label: string): Json[] {
  check(Array.isArray(value), label + ' must be an array')
  return value
}

export function str(value: Json | undefined, label: string, pattern?: RegExp): string {
  check(typeof value === 'string' && value.trim() && (!pattern || pattern.test(value)),
    'Invalid ' + label)
  return value
}

export function integer(value: Json | undefined, label: string, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
    'Invalid ' + label + ' (expected safe integer in range)')
  return value
}

export function oneOf<const T extends string>(value: Json | undefined, choices: readonly T[], label: string): T {
  const choice = choices.find(option => option === value)
  check(choice !== undefined, 'Unsupported ' + label)
  return choice
}

export function date(value: Json | undefined, label: string, timestamp = false): string {
  const text = str(value, label, timestamp ? /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/ : /^\d{4}-\d\d-\d\d$/)
  const time = new Date(text)
  check(Number.isFinite(time.getTime()) && time.toISOString().replace('.000Z', 'Z').startsWith(text), 'Invalid ' + label)
  return text
}

export function provider(value: Json | undefined): Provider {
  return oneOf(value, ['google', 'microsoft', 'meta'], 'provider')
}

export const kinds = ['budget', 'campaign', 'adGroup', 'keyword', 'negative', 'adSet', 'ad'] as const
export const keyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/
const decimalId = /^[1-9]\d{0,19}$/
const signedMax = 9_223_372_036_854_775_807n
const unsignedMax = 18_446_744_073_709_551_615n

function serviceId(value: Json | undefined, network: Provider, label: string): string {
  const id = str(value, label, decimalId)
  check(BigInt(id) <= (network === 'meta' ? unsignedMax : signedMax), 'Invalid ' + label)
  return id
}
const googleCollections: Partial<Record<Kind, string>> = {
  budget: 'campaignBudgets', campaign: 'campaigns', adGroup: 'adGroups',
  keyword: 'adGroupCriteria', negative: 'campaignCriteria', ad: 'adGroupAds',
}

export function account(value: Json | undefined, network: Provider): string {
  return network === 'google' ? str(value, 'account', /^\d{10}$/) : serviceId(value, network, 'account')
}

export function nativeId(scope: Scope, kind: Kind, value: Json | undefined): string {
  if (scope.provider !== 'google') return serviceId(value, scope.provider, kind + ' ID')
  const collection = googleCollections[kind]
  check(collection, 'Unsupported Google resource ' + kind)
  const stem = 'customers/' + scope.account + '/' + collection + '/'
  const suffix = ['keyword', 'negative', 'ad'].includes(kind) ? '[1-9]\\d*~[1-9]\\d*' : '[1-9]\\d*'
  const name = str(value, kind + ' resource name', new RegExp('^' + stem + suffix + '$'))
  for (const id of name.slice(stem.length).split('~')) serviceId(id, 'google', kind + ' ID')
  return name
}

export function parentKind(kind: Kind): Kind | null {
  if (kind === 'adGroup' || kind === 'adSet' || kind === 'negative') return 'campaign'
  if (kind === 'keyword' || kind === 'ad') return 'adGroup'
  return null
}

export function owner(value: Json | undefined): Owner {
  return oneOf(value, ['trivet', 'stump', 'external', 'unknown'], 'management owner')
}

export function ref(value: Json | undefined): Ref {
  const row = object(value, 'reference', ['id', 'change'])
  check(Object.keys(row).length === 1, 'Expected exactly one id or change reference')
  return Object.hasOwn(row, 'id') ? { id: str(row.id, 'resource ID') } : { change: str(row.change, 'change key', keyPattern) }
}

export function stable(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']'
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}'
}
