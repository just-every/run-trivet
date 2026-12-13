export class Invalid extends Error {}

export function invalid(path: string, rule: string): never {
  throw new Invalid(`${path} ${rule}`)
}

export function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return invalid(path, 'must be an object')
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return invalid(path, 'must be a JSON object')
  return value as Record<string, unknown>
}

export function string(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) return invalid(path, 'must be a non-blank string')
  return value
}

export function list<T>(value: unknown, path: string, read: (row: unknown, at: string) => T): T[] {
  if (!Array.isArray(value)) return invalid(path, 'must be an array')
  return Array.from(value, (row: unknown, i) => read(row, `${path}[${i}]`))
}

export function choice<T extends string>(value: unknown, path: string, choices: readonly T[]): T {
  return choices.find(option => option === value) ?? invalid(path, `must be one of ${choices.join(', ')}`)
}

export function integer(value: unknown, path: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    return invalid(path, `must be an integer between ${min} and ${max}`)
  }
  return value
}

export function instant(value: unknown, path: string): string {
  const text = string(value, path)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(text)) {
    return invalid(path, 'must be a UTC timestamp with seconds and optional milliseconds')
  }
  const canonical = text.length === 20 ? text.replace('Z', '.000Z') : text
  const date = new Date(canonical)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== canonical) {
    return invalid(path, 'must be a real calendar timestamp')
  }
  return canonical
}

export function url(value: unknown, path: string): string {
  const text = string(value, path)
  const parsed = URL.canParse(text) ? new URL(text) : null
  if (!/^https?:\/\/[^/?#]/i.test(text) || /[\u0000-\u0020\u007f\\]/u.test(text) ||
      !parsed || parsed.username || parsed.password || /^[^:]+:\/\/[^/?#]*@/.test(text)) {
    return invalid(path, 'must be an absolute HTTP(S) URL without credentials')
  }
  return text
}

export function unique<T>(rows: T[], key: (row: T) => string, path: string): Map<string, T> {
  const indexed = new Map<string, T>()
  for (const row of rows) {
    const id = key(row)
    if (indexed.has(id)) invalid(path, 'contains a duplicate identity')
    indexed.set(id, row)
  }
  return indexed
}

export function through(at: string, asOf: string, path: string): void {
  if (at > asOf) invalid(path, 'must be on or before the applicable snapshot time')
}
