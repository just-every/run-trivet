import type { Bindings } from '../../auth.server'
import { hash } from '../adbuy/store.ts'
import { boundedBody } from '../bounded-body.ts'

// The order door: any payment tool posts paid orders and refunds here, signed as standardwebhooks.com
// describes. docs/results.md is its contract. Nothing here identifies a buyer.
export const ordersPath = '/api/orders'
const maximumBytes = 64 * 1024, toleranceSeconds = 300

type Fields = Record<string, unknown>
class Refusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly field?: string) { super(message) }
}

/** Signing keys the owner saved, separated by spaces so that two tools, or an old and a new key, work at once. */
function signingKeys(env: Bindings) {
  return (env.TRIVET_ORDERS_KEY ?? '').split(/\s+/).filter(Boolean).flatMap(key => {
    try {
      const bytes = Uint8Array.from(atob(key.replace(/^whsec_/, '')), c => c.charCodeAt(0))
      return bytes.length >= 16 ? [bytes] : []
    } catch { return [] }
  })
}
export const ordersConnected = (env: Bindings) => signingKeys(env).length > 0

async function signed(request: Request, body: string, keys: Uint8Array[]) {
  const id = request.headers.get('webhook-id') ?? '', at = request.headers.get('webhook-timestamp') ?? ''
  if (!id || !/^\d{1,12}$/.test(at) || Math.abs(Date.now() / 1000 - Number(at)) > toleranceSeconds) return false
  const content = new TextEncoder().encode(`${id}.${at}.${body}`)
  const signatures = (request.headers.get('webhook-signature') ?? '').split(' ').filter(value => value.startsWith('v1,')).slice(0, 8)
  for (const signature of signatures) for (const key of keys) {
    let bytes
    try { bytes = Uint8Array.from(atob(signature.slice(3)), c => c.charCodeAt(0)) } catch { continue }
    const secret = await crypto.subtle.importKey('raw', key as BufferSource, {name: 'HMAC', hash: 'SHA-256'}, false, ['verify'])
    if (await crypto.subtle.verify('HMAC', secret, bytes, content)) return true
  }
  return false
}

const invalid = (field: string, message: string): never => { throw new Refusal(400, 'invalid_order', message, field) }
function text(data: Fields, field: string, required = false) {
  const value = data[field]
  if (value === undefined || value === null || value === '') return required ? invalid(field, `${field} is required.`) : null
  if (typeof value !== 'string' || value.length > 200) return invalid(field, `${field} must be text of at most 200 characters.`)
  return value.trim() || (required ? invalid(field, `${field} is required.`) : null)
}
function minor(data: Fields, field: string, least: number) {
  const value = data[field]
  return Number.isSafeInteger(value) && value as number >= least ? value as number
    : invalid(field, `${field} must be a whole number of the currency's smallest unit, ${least} or more.`)
}
const isDay = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && new Date(value + 'T00:00:00Z').toISOString().startsWith(value)
/** An instant with its offset, or a date that is already the company's own day. */
function paidAt(data: Fields) {
  const value = text(data, 'paidAt', true)!
  try { if (isDay(value)) return value } catch {}
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))) return new Date(value).toISOString()
  return invalid('paidAt', 'paidAt must be an instant with its offset, such as 2027-03-01T17:05:00Z, or the company\'s own day, YYYY-MM-DD.')
}

/** A misspelled field would silently cost an order its advert, so every unknown one is named. */
function only(data: Fields, fields: string[]) {
  const unknown = Object.keys(data).find(key => !fields.includes(key))
  if (unknown) invalid(unknown.slice(0, 60), `Send only ${fields.join(', ')}. Leave out names, addresses and customer IDs.`)
}

const orderId = (value: string) => hash('trivet.order', value)
async function record(db: D1Database, type: string, data: Fields) {
  only(data, type === 'order.paid' ? ['orderId', 'paidAt', 'currency', 'amountMinor', 'source', 'campaign', 'firstOrderId'] : ['orderId', 'currency', 'refundedMinor', 'refundRevision'])
  const id = await orderId(text(data, 'orderId', true)!), currency = text(data, 'currency', true)!.toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) invalid('currency', 'currency must be a three-letter ISO code.')
  const now = new Date().toISOString()
  if (type === 'order.refunded') {
    const total = minor(data, 'refundedMinor', 0)
    const revision = data.refundRevision === undefined ? null : minor(data, 'refundRevision', 1)
    // Compare and replace in one statement. A source revision supersedes every
    // unnumbered total, even when the new total is zero or payment is pending.
    return db.prepare(`INSERT INTO trivet_orders(id,currency,refunded_minor,refund_revision,received_at) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        refunded_minor=CASE WHEN excluded.refund_revision IS NULL THEN max(refunded_minor,excluded.refunded_minor)
                            ELSE excluded.refunded_minor END,
        refund_revision=excluded.refund_revision
      WHERE currency=excluded.currency AND (amount_minor IS NULL OR excluded.refunded_minor<=amount_minor)
        AND (refund_revision IS NULL OR excluded.refund_revision>refund_revision
          OR (excluded.refund_revision=refund_revision AND excluded.refunded_minor=refunded_minor))`)
      .bind(id, currency, total, revision, now).run()
  }
  const paid = paidAt(data), amount = minor(data, 'amountMinor', 1), source = text(data, 'source'), campaign = text(data, 'campaign')
  if (campaign && !source) invalid('source', 'campaign needs the source it belongs to.')
  const first = text(data, 'firstOrderId'), firstOrder = first && await orderId(first)
  // Facts of an order never change. A label or first order that was missing can arrive later.
  return db.prepare(`INSERT INTO trivet_orders(id,paid_at,currency,amount_minor,source,campaign,first_order,received_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET paid_at=excluded.paid_at,amount_minor=excluded.amount_minor,
      source=coalesce(source,excluded.source),campaign=CASE WHEN source IS NULL THEN excluded.campaign ELSE campaign END,
      first_order=coalesce(first_order,excluded.first_order)
    WHERE currency=excluded.currency AND refunded_minor<=excluded.amount_minor
      AND (amount_minor IS NULL OR (amount_minor=excluded.amount_minor AND paid_at=excluded.paid_at))
      AND (source IS NULL OR excluded.source IS NULL OR (source=excluded.source AND campaign IS excluded.campaign))
      AND (first_order IS NULL OR excluded.first_order IS NULL OR first_order=excluded.first_order)`)
    .bind(id, paid, currency, amount, source, campaign, firstOrder === id ? null : firstOrder, now).run()
}

export async function ordersDoor(request: Request, env: Bindings): Promise<Response> {
  const answer = (body: unknown, status = 200) => Response.json(body, {status, headers: {'cache-control': 'no-store', ...(status === 405 ? {allow: 'POST'} : {})}})
  try {
    if (request.method !== 'POST') throw new Refusal(405, 'method_not_allowed', 'POST a signed order.')
    const keys = signingKeys(env)
    if (!keys.length) throw new Refusal(503, 'orders_not_connected', 'The owner has not saved a usable TRIVET_ORDERS_KEY.')
    const body = await (await boundedBody(request, maximumBytes))?.text()
    if (body === undefined) throw new Refusal(413, 'body_too_large', 'Send one order per request.')
    if (!await signed(request, body, keys)) throw new Refusal(401, 'invalid_signature', 'Sign id.timestamp.body with the shared key, within five minutes.')
    let message: Fields
    try { message = JSON.parse(body) as Fields } catch { throw new Refusal(400, 'invalid_order', 'Send JSON.') }
    const {type, data} = message ?? {}
    // A payment tool that sends every event to one address gets a plain yes for the others, which are not kept.
    if (type !== 'order.paid' && type !== 'order.refunded') return answer({recorded: false, ignored: true})
    if ('refundRevision' in message) invalid('refundRevision', 'refundRevision belongs inside data on order.refunded.')
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Refusal(400, 'invalid_order', 'data must be an object.', 'data')
    if (!(await record(env.DB, type, data as Fields)).meta.changes)
      throw new Refusal(409, 'order_conflict', type === 'order.refunded'
        ? 'Check currency, payment amount and refundRevision against the source. Missing, stale or conflicting revisions cannot replace a numbered total. Nothing changed.'
        : 'This order is already recorded with a different amount, currency, time, label or first order, or the refund is more than was paid. Nothing changed.')
    return answer({recorded: true})
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    return answer({error: error.code, message: error.message, ...(error.field ? {field: error.field} : {})}, error.status)
  }
}

export interface OrderSum { source: string | null; campaign: string | null; currency: string; later: number; inherited: number; orders: number; undone: number; paid: number; refunded: number }
export interface LooseOrder { reference: string; paidAt: string; currency: string; amount: number; refunded: number; later: number }
const looseOrders = 50

/** Paid orders of a window by label. A later payment without a label of its own takes its buyer's first order's. */
export async function orderSums(db: D1Database, days: {from: string; to: string}, instants: {from: string; to: string}) {
  const own = (field: string) => `CASE WHEN o.source IS NULL THEN f.${field} ELSE o.${field} END`
  const inWindow = `FROM trivet_orders o LEFT JOIN trivet_orders f ON f.id=o.first_order
      WHERE o.paid_at>=min(?1,?3) AND o.paid_at<max(?2,?4) AND CASE WHEN length(o.paid_at)=10
        THEN o.paid_at>=?1 AND o.paid_at<?2 ELSE o.paid_at>=?3 AND o.paid_at<?4 END`
  const window = [days.from, days.to, instants.from, instants.to]
  const [sums, held, since, loose] = await db.batch([
    db.prepare(`SELECT ${own('source')} AS source,${own('campaign')} AS campaign,o.currency,o.first_order IS NOT NULL AS later,
        o.source IS NULL AND f.source IS NOT NULL AS inherited,
        count(*) AS orders,sum(o.refunded_minor=o.amount_minor) AS undone,sum(o.amount_minor) AS paid,sum(o.refunded_minor) AS refunded
      ${inWindow} GROUP BY 1,2,3,4,5`).bind(...window),
    db.prepare('SELECT count(*) AS orders FROM trivet_orders WHERE paid_at IS NULL AND refunded_minor>0'),
    db.prepare('SELECT min(received_at) AS received FROM trivet_orders'),
    db.prepare(`SELECT o.id AS reference,o.paid_at AS paidAt,o.currency,o.amount_minor AS amount,o.refunded_minor AS refunded,o.first_order IS NOT NULL AS later
      ${inWindow} AND ${own('source')} IS NULL ORDER BY o.paid_at DESC,o.id LIMIT ${looseOrders}`).bind(...window),
  ])
  return {
    sums: sums.results as unknown as OrderSum[], heldRefunds: (held.results[0] as {orders: number}).orders,
    /** The newest orders without a label, so that someone can look them up in the payment tool. */
    loose: loose.results as unknown as LooseOrder[],
    /** When the first message arrived, or null when none ever has. Of what was paid before, only what was sent later is known. */
    since: (since.results[0] as {received: string | null}).received,
  }
}
