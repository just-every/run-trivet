import { PlainError } from '../source-error.ts'

export class InvalidBudget extends PlainError {}

export function invalid(message: string): never {
  throw new InvalidBudget(message)
}

export function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    invalid('Expected a JSON object')
  }
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !keys.includes(key)) invalid('Unexpected field')
    fields[key] = dataField(value, key)
  }
  return fields
}

function dataField(value: object, key: string | number): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key)
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) invalid('Expected a JSON data field')
  return field.value
}

export function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid('Invalid ' + field)
  return value
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], field: string): T {
  const match = options.find(option => option === value)
  return match ?? invalid('Invalid ' + field)
}

export function integer(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid('Invalid ' + field)
  return value === 0 ? 0 : value
}

export function date(value: unknown, field: string): string {
  const day = text(value, field)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) invalid('Invalid ' + field)
  const parsed = new Date(day)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) invalid('Invalid ' + field)
  return day
}

export function array<T>(value: unknown, parse: (item: unknown) => T, field: string): T[] {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) invalid('Invalid ' + field)
  return Array.from({ length: value.length }, (_, index) => parse(dataField(value, index)))
}

export function unique<T>(values: T[], key: (item: T) => string, field: string): Set<string> {
  const keys = new Set(values.map(key))
  if (keys.size !== values.length) invalid('Duplicate ' + field)
  return keys
}

export function safe(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) {
    invalid('Budget arithmetic exceeds safe integer range')
  }
  return Number(value)
}

export const sum = (values: number[]) => safe(values.reduce((total, value) => total + BigInt(value), 0n))

export function scale(value: number, numerator: number, denominator: number): number {
  const divisor = BigInt(denominator)
  return safe((BigInt(value) * BigInt(numerator) + divisor / 2n) / divisor)
}
