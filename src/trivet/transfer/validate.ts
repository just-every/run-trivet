export type Read<T> = (value: unknown, field: string) => T

// A path is made of the declared field names and list positions only.
export function invalid(field: string, needs = ''): never {
  throw Object.assign(new TypeError(`Invalid transfer field: ${field}${needs}`), { plain: true })
}

export function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object') return invalid(field)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return invalid(field)
  return value as Record<string, unknown>
}

export function shape<T extends Record<string, Read<unknown>>>(fields: T) {
  return (value: unknown, field: string): { [K in keyof T]: ReturnType<T[K]> } => {
    const data = object(value, field)
    const keys = Object.keys(fields)
    if (Reflect.ownKeys(data).length !== keys.length) return invalid(field, `. It needs exactly ${keys.join(', ')}.`)
    const entries = keys.map(key => {
      const entry = Object.getOwnPropertyDescriptor(data, key)
      const path = `${field}.${key}`
      if (!entry?.enumerable || !('value' in entry)) return invalid(path)
      return [key, fields[key](entry.value, path)]
    })
    return Object.fromEntries(entries) as { [K in keyof T]: ReturnType<T[K]> }
  }
}

export function list<T>(read: Read<T>): Read<T[]> {
  return (value, field) => {
    if (!Array.isArray(value)) return invalid(field)
    return Array.from(value, (entry, index) => read(entry, `${field}[${index}]`))
  }
}

export function nullable<T>(read: Read<T>): Read<T | null> {
  return (value, field) => value === null ? null : read(value, field)
}

export function literal<const T extends string | number>(...choices: T[]): Read<T> {
  return (value, field) => choices.find(choice => choice === value) ?? invalid(field)
}

export function label(value: unknown, field: string): string {
  const credential = /-----BEGIN |\bbearer\s+\S+|\bbasic\s+[\w+/]{12,}={0,2}\b|\b(?:password|client[_ -]?secret|api[_ -]?key|(?:access|refresh)[_ -]?token|authorization)\s*[:=]|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\b(?:ya29\.|gh[pousr]_)/iu
  if (typeof value !== 'string' || value.trim() !== value || !value || value.length > 2048 ||
      /[\u0000-\u001f\u007f]/u.test(value) || credential.test(value)) return invalid(field)
  return value
}

export function pattern(expression: RegExp): Read<string> {
  return (value, field) => {
    const text = label(value, field)
    return expression.test(text) ? text : invalid(field)
  }
}

export const id = pattern(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u)
export const currency = pattern(/^[A-Z]{3}$/u)
export const month = pattern(/^\d{4}-(?:0[1-9]|1[0-2])$/u)
export const sha256 = pattern(/^[0-9a-f]{64}$/u)

export function day(value: unknown, field: string): string {
  const text = pattern(/^\d{4}-\d{2}-\d{2}$/u)(value, field)
  timestamp(`${text}T00:00:00Z`, field)
  return text
}

export function timestamp(value: unknown, field: string): string {
  const text = pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u)(value, field)
  const parsed = new Date(text)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== text.replace(/Z$/u, '.000Z')) {
    return invalid(field)
  }
  return text
}

export function micros(value: unknown, field: string): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value || 0 : invalid(field)
}

export function count(value: unknown, field: string): number {
  const amount = micros(value, field)
  return amount >= 0 ? amount : invalid(field)
}

export function https(value: unknown, field: string): string {
  const text = label(value, field)
  const url = URL.canParse(text) ? new URL(text) : invalid(field)
  if (!text.startsWith('https://') || url.username || url.password || text.includes('#') ||
      text.includes('\\')) return invalid(field)
  const seen = new Set<string>()
  url.searchParams.forEach((parameter, key) => {
    if (!['ocid', 'cid', 'accountId', 'campaignId', 'customerId'].includes(key) ||
        !/^\d{1,24}$/u.test(parameter) || seen.has(key)) return invalid(field)
    seen.add(key)
  })
  return url.href
}
