import type { CampaignSpec } from './network.ts'

/** A refused argument with the field it concerns. */
export class FieldError extends Error {
  constructor(readonly field: string, message: string) { super(message) }
}
const fail = (field: string, message: string): never => { throw new FieldError(field, message) }

const day = (value: unknown, field: string) => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value)
    fail(field, `${field} must be a real date, YYYY-MM-DD.`)
  return value as string
}
const trimmed = (value: string[]) => value.map(item => item.trim())

const strings = {type: 'array', maxItems: 200, items: {type: 'string', minLength: 1, maxLength: 120}}
const micros = {type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER}
export const audienceSchema = {
  type: 'object', additionalProperties: false, required: ['locations'],
  description: 'Who sees the ads. locations are ISO 3166-1 alpha-2 country codes.',
  properties: {
    locations: {type: 'array', minItems: 1, maxItems: 250, items: {type: 'string', pattern: '^[A-Z]{2}$'}},
    ageMin: {type: 'integer', minimum: 13, maximum: 65}, ageMax: {type: 'integer', minimum: 13, maximum: 65},
    languages: strings, keywords: strings, interests: strings,
  },
}
export const creativeSchema = {
  type: 'object', additionalProperties: false, required: ['headline', 'body', 'destination'],
  properties: {
    headline: {type: 'string', minLength: 1, maxLength: 90}, body: {type: 'string', minLength: 1, maxLength: 500},
    destination: {type: 'string', minLength: 1, maxLength: 2000, description: 'https landing page. Trivet sets utm_source, utm_medium=paid and utm_campaign=key on it.'},
    imageUrl: {type: 'string', minLength: 1, maxLength: 2000},
  },
}
export const campaignSchema = {
  type: 'object', additionalProperties: false,
  required: ['key', 'name', 'currency', 'dailyBudgetMicros', 'capMicros', 'audience', 'creative'],
  properties: {
    key: {type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$', description: 'utm_campaign value; spend and visits join on it.'},
    name: {type: 'string', minLength: 1, maxLength: 120}, currency: {type: 'string', pattern: '^[A-Z]{3}$'},
    dailyBudgetMicros: {...micros, description: 'What the network aims to spend a day, in millionths. A single day can cost more; only capMicros is a hard limit.'},
    capMicros: {...micros, description: 'Hard lifetime cap in millionths. The network stops delivery here; raising it is new money under company policy.'},
    startDate: {type: 'string', format: 'date'}, endDate: {type: 'string', format: 'date'},
    audience: audienceSchema, creative: creativeSchema,
  },
}
export const changeSchema = {
  type: 'object', additionalProperties: false, minProperties: 1,
  properties: {
    name: campaignSchema.properties.name, dailyBudgetMicros: micros, capMicros: micros,
    endDate: campaignSchema.properties.endDate, audience: audienceSchema, creative: creativeSchema,
  },
}

// These addresses are published and shown to reviewers. Keep credentials
// out of both, including common signed URL and OAuth parameters.
export function publicUrl(value: string) {
  if (!/^https:\/\//i.test(value)) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  const privateField = /^(?:(?:access|refresh|id)[_-]?token|token|api[_-]?key|password|secret|client_secret|signature|sig|x-(?:amz|goog)-signature)$/i
  for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1))])
    for (const name of params.keys()) if (privateField.test(name)) return null
  return url
}

function destination(value: string, source: string, key: string) {
  const url = publicUrl(value)
  if (!url) return fail('creative.destination', 'creative.destination must be a public https address without credentials.')
  url.searchParams.set('utm_source', source)
  url.searchParams.set('utm_medium', 'paid')
  url.searchParams.set('utm_campaign', key)
  return url.href
}

function audience(value: Record<string, unknown>): CampaignSpec['audience'] {
  const a = value as unknown as CampaignSpec['audience']
  if (a.ageMin !== undefined && a.ageMax !== undefined && a.ageMin > a.ageMax) fail('audience.ageMin', 'audience.ageMin must not exceed audience.ageMax.')
  return {
    locations: [...new Set(a.locations)],
    ...(a.ageMin === undefined ? {} : {ageMin: a.ageMin}), ...(a.ageMax === undefined ? {} : {ageMax: a.ageMax}),
    ...(a.languages ? {languages: trimmed(a.languages)} : {}),
    ...(a.keywords ? {keywords: trimmed(a.keywords)} : {}),
    ...(a.interests ? {interests: trimmed(a.interests)} : {}),
  }
}

function creative(value: Record<string, unknown>, source: string, key: string): CampaignSpec['creative'] {
  const c = value as unknown as CampaignSpec['creative']
  if (c.imageUrl !== undefined && !publicUrl(c.imageUrl)) fail('creative.imageUrl', 'creative.imageUrl must be a public https address without credentials.')
  return {headline: c.headline.trim(), body: c.body.trim(), destination: destination(c.destination, source, key),
    ...(c.imageUrl === undefined ? {} : {imageUrl: c.imageUrl})}
}

function bounded(spec: CampaignSpec) {
  if (spec.dailyBudgetMicros > spec.capMicros) fail('dailyBudgetMicros', 'dailyBudgetMicros must not exceed capMicros, the hard cap.')
  if (spec.startDate && spec.endDate && spec.endDate < spec.startDate) fail('endDate', 'endDate must be on or after startDate.')
  return spec
}

/** A new campaign's spec, as the network receives it. */
export function newCampaign(value: Record<string, unknown>, source: string): {key: string; spec: CampaignSpec} {
  const key = value.key as string
  return {key, spec: bounded({
    name: (value.name as string).trim(), currency: value.currency as string,
    dailyBudgetMicros: value.dailyBudgetMicros as number, capMicros: value.capMicros as number,
    startDate: day(value.startDate, 'startDate'), endDate: day(value.endDate, 'endDate'),
    audience: audience(value.audience as Record<string, unknown>),
    creative: creative(value.creative as Record<string, unknown>, source, key),
  })}
}

/** The changed fields, and the whole spec after them. */
export function changed(current: CampaignSpec, value: Record<string, unknown>, source: string, key: string) {
  const set: Partial<CampaignSpec> = {}
  if (value.name !== undefined) set.name = (value.name as string).trim()
  if (value.dailyBudgetMicros !== undefined) set.dailyBudgetMicros = value.dailyBudgetMicros as number
  if (value.capMicros !== undefined) set.capMicros = value.capMicros as number
  if (value.endDate !== undefined) set.endDate = day(value.endDate, 'endDate')
  if (value.audience !== undefined) set.audience = audience(value.audience as Record<string, unknown>)
  if (value.creative !== undefined) set.creative = creative(value.creative as Record<string, unknown>, source, key)
  return {set, next: bounded({...current, ...set})}
}

export function currencyDigits(currency: string) {
  return new Intl.NumberFormat('en', {style: 'currency', currency}).resolvedOptions().maximumFractionDigits ?? 2
}

/** CSV Cost is a source amount. Split nonnegative integer micros before any display rounding. */
export function historyCost(micros: number, currency: string) {
  const digits = String(micros).padStart(7, '0')
  const fraction = digits.slice(-6).replace(/0+$/, '').padEnd(currencyDigits(currency), '0')
  return digits.slice(0, -6) + (fraction ? '.' + fraction : '')
}

/** Minor units of a currency, rounded up, for the money class measure. */
export function minorUnits(microsAmount: number, currency: string) {
  const digits = currencyDigits(currency)
  return Math.ceil(microsAmount / 10 ** (6 - digits))
}

export function decimal(microsAmount: number, currency: string) {
  const digits = currencyDigits(currency)
  return (microsAmount / 1e6).toFixed(digits)
}
