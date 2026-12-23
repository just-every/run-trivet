# What each advert or letter cost and brought in

Ask which advert to keep, or what a buyer cost, with one call. The agent supplies no records.

~~~json
{"name":"trivet.results.read","arguments":{}}
~~~

It needs `campaigns:read`. Without arguments it covers the last four weeks, today included. `from` and `to` set other dates, `to` exclusive, up to 366 days. They are the company's own days, not UTC.

## Read the line

Each entry in `lines` is one advert or letter, by the `utm_source` and `utm_campaign` on its link. `says` puts it in a sentence:

> Spring boilers (ads.example / spring-boilers): spent 326.40 USD; 210 visits; 9 requests; 5 paid orders (4 buyers, 1 later payment), received 1240.00 USD, gave back 60.00 USD. One buyer cost 81.60 USD.

| Field | Meaning |
| --- | --- |
| `spent` | What the ad network charged for the campaigns Trivet bought under this label, one amount per currency. |
| `visits` | Website visits that came in on the label. |
| `requests` | Those visits in which the request goal was counted. Someone who only wrote by mail or rang is not in it. |
| `paidOrders` | Every payment on the line. It is `buyers` plus `laterPayments` plus the first orders refunded in full. |
| `buyers` | First orders paid in the window and not refunded in full. |
| `laterPayments` | Renewals and repeat purchases. Their money counts. They are never another buyer. |
| `money` | `received`, `refunded` and `kept`, one row per currency. Nothing is converted. A refund counts on the order it belongs to, whenever the money went back. |
| `oneBuyerCost` | `spent` divided by `buyers`, when the spend is in one currency. |

`null` is unknown, never zero. Before you compare lines, read these two:

- `unknownSource` holds the orders that came without a label, with their amount. They are not shared out. An advert that looks poor can have brought some of them.
- `gaps` says what is missing or can still change.

An order is on a line because it carries the label. That does not prove the advert caused it. Use the line to decide, then record the call with `trivet.campaign.decide` and carry it out with `trivet.campaign.apply` ([campaigns](campaigns.md)).

A letter, a newsletter or an advert bought outside Trivet has a line as soon as its label has a visit or an order. Trivet does not know what it cost, so `spent` and `oneBuyerCost` are `null`. Ask the owner what it cost and divide that by `buyers`.

## Connect it once

The owner does this one time. `connect` in the answer names whatever is still missing. All values are deployment secrets (`--env-file`, never Git).

1. **Orders.** Save `TRIVET_ORDERS_KEY`, a signing key of the form `whsec_` followed by at least 16 random bytes in base64. Give the payment tool the same key and the address `https://<your Trivet>/api/orders`. Several keys can stand side by side, separated by a space. Use that for a second payment tool, or while you change a key.
2. **Visits and requests.** Save `TRIVET_VISITS_URL`, `TRIVET_VISITS_SITE` and `TRIVET_VISITS_KEY`, a read-only stats key. `TRIVET_VISITS_GOAL` is the name of the goal the website counts when someone sends a request. Any tool that answers the [Stats API v2 query](https://plausible.io/docs/stats-api) at `/api/v2/query` works, such as Vane or Plausible.
3. **The company's day.** Trivet uses the time zone in the company's Business settings. An installation without them uses `TRIVET_TIME_ZONE`, such as `America/New_York`. With neither, days are UTC and `connect` says so.
4. **Spend.** Nothing more to do. It comes from the [connected ad network](campaigns.md#connect-a-network), which reports in UTC days.

## Get the label onto the order

Trivet puts `utm_source` and `utm_campaign` on every advert it buys. Put a pair of your own on the link in a letter, such as `utm_source=letter&utm_campaign=march`. The order needs the same pair, written the same way. Capital letters count.

- **The buyer pays on the site.** Keep both values from the landing address through to the checkout.
- **The buyer first asks by form or mail and pays later.** This is where labels get lost. Keep the label with the request. When you answer, put it on the payment link you send. An order without it lands in `unknownSource`.
- **The label turns up later.** Send the same order again with it. Trivet fills in a missing label and never replaces one.

## Post an order from any payment tool

`POST /api/orders` takes one JSON message, signed as [Standard Webhooks](https://www.standardwebhooks.com) describes. Libraries exist for most languages. Without one:

```js
import { createHmac, randomUUID } from 'node:crypto'

export async function sendOrder(url, key, type, data) {
  const id = randomUUID(), at = Math.floor(Date.now() / 1000), body = JSON.stringify({type, data})
  const signature = createHmac('sha256', Buffer.from(key.replace('whsec_', ''), 'base64')).update(`${id}.${at}.${body}`).digest('base64')
  const response = await fetch(url, {method: 'POST', body, headers: {'content-type': 'application/json',
    'webhook-id': id, 'webhook-timestamp': String(at), 'webhook-signature': 'v1,' + signature}})
  if (!response.ok) throw Error(`${response.status} ${await response.text()}`)
}
```

When money arrives, send `order.paid`:

~~~json
{"type":"order.paid","data":{"orderId":"A-1041","paidAt":"2027-03-04T17:05:00Z","currency":"USD","amountMinor":24000,
  "source":"ads.example","campaign":"spring-boilers"}}
~~~

- `orderId` is your own ID for this payment. Use one ID per payment, and never the same ID in two tools.
- `paidAt` is an instant with its offset, or a plain date that is already the company's own day.
- `amountMinor` is what was paid, in the currency's smallest unit: cents for dollars, whole yen for yen.
- `source` and `campaign` are the `utm_source` and `utm_campaign` the buyer came with. Leave both out when you do not know.
- `firstOrderId` belongs on every renewal and repeat purchase. It names the same buyer's first order. The payment then joins that order's line, unless it has a label of its own. Without `firstOrderId` a renewal counts as a new buyer.

When money goes back, send `order.refunded` with the **total** refunded on that order so far:

~~~json
{"type":"order.refunded","data":{"orderId":"A-1041","currency":"USD","refundedMinor":6000}}
~~~

A chargeback is a refund too. Send the message once the money has really gone back.

Messages can arrive twice, late or in any order. The same order counts once. The highest refund total stands. A refund that arrives before its payment waits for it. Retry on any answer that is not 2xx.

| Answer | What to do |
| --- | --- |
| `200 {"recorded":true}` | Done. The same answer comes back for a repeat. |
| `200 {"recorded":false,"ignored":true}` | The message is of another type. Nothing was kept, so a tool may post all its events here. |
| `400 invalid_order` | Correct the named `field`. Unknown fields are refused, because a misspelled one would cost the order its advert. |
| `401 invalid_signature` | Check the key and the clock. A signature is good for five minutes. |
| `409 order_conflict` | The order is already there with another amount, currency, time, label or first order, or the refund is more than was paid. Nothing changed. |
| `503 orders_not_connected` | The owner has not saved a usable key. |

### What to send from Stripe or a shop

| Trivet | Stripe | A shop |
| --- | --- | --- |
| `orderId` | the PaymentIntent ID | the order's payment ID |
| `paidAt`, `currency`, `amountMinor` | `charge.succeeded`: `created` as an instant, `currency`, `amount_captured` | time paid, currency and total paid |
| `source`, `campaign` | the `metadata` you set when you created the Checkout Session or subscription | the landing page values kept on the order |
| `firstOrderId` | the customer's first PaymentIntent, for every later one | the customer's first order |
| `refundedMinor` | `charge.refunded`: `amount_refunded`, already a total | the sum refunded so far |

Neither posts this message by itself. A small function in between receives the provider's own webhook, checks its signature and calls `sendOrder`. Nectar posts it without one, from the first version with **Send only paid orders and refunds** under **More**, then **Outbound webhooks**. Register `https://<your Trivet>/api/orders` there with that box ticked, and save the key that starts with `whsec_` as `TRIVET_ORDERS_KEY`.

## What is kept, and erasing a person

For each order Trivet keeps a digest of the order ID, the time, currency, amount, refund total, label and a digest of the first order. It takes no name, address, customer ID or note. When a person asks to be erased, erase them in the payment tool, the website and the mailbox. The line keeps its count and amount, which name nobody.

Orders are recorded while agents are paused, and nobody can read them through an agent until Pause ends. A local archive includes them.
