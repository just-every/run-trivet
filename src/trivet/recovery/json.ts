export class InvalidInput extends Error {}

export function invalid(message: string): never {
  throw new InvalidInput(message)
}

export function object(value: unknown, keys: string) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid('Expected a JSON object')
  const fields: Record<string, unknown> = Object.create(null)
  const allowed = keys.split(' ')
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (typeof key !== 'string' || !allowed.includes(key) || !descriptor ||
        !descriptor.enumerable || !('value' in descriptor)) invalid('Unexpected JSON field')
    fields[key] = descriptor.value
  }
  return fields
}

export function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) invalid('Expected nonempty text')
  return value
}

export function oneOf<T extends string>(value: unknown, options: readonly T[]): T {
  const option = options.find(item => item === value)
  if (option === undefined) invalid(`Expected one of ${options.join(', ')}`)
  return option
}

export function integer(value: unknown, minimum = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    invalid('Expected a safe integer in range')
  }
  return value
}

export function time(value: unknown) {
  const instant = text(value)
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(instant)) invalid('Expected a UTC timestamp')
  const normalized = instant.length === 20 ? instant.replace('Z', '.000Z') : instant
  const date = new Date(instant)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== normalized) invalid('Invalid UTC timestamp')
  return normalized
}

export function url(value: unknown) {
  const address = text(value)
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    invalid('Invalid destination URL')
  }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    invalid('Expected an HTTP(S) destination without credentials')
  }
  return address
}

export function list<T>(value: unknown, read: (item: unknown) => T) {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) invalid('Expected a JSON array')
  const items: T[] = []
  for (let index = 0; index < value.length; index++) {
    const item = Object.getOwnPropertyDescriptor(value, String(index))
    if (!item?.enumerable || !('value' in item)) invalid('Expected a JSON array element')
    items.push(read(item.value))
  }
  return items
}

export function unique<T>(items: T[], key: (item: T) => string) {
  if (new Set(items.map(key)).size !== items.length) invalid('Duplicate evidence or identifier')
  return items
}
