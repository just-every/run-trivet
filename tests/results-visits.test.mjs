import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readVisits } from '../src/trivet/results/visits.ts'
import { rankedLabels, resultLines } from '../src/trivet/results/line.ts'

const source = 'leaf.example', campaign = 'orchid', from = '2027-03-01', last = '2027-03-28'
const target = [source, campaign, 4, 2]
const env = {TRIVET_VISITS_URL:'https://stats.invalid', TRIVET_VISITS_SITE:'garden.example', TRIVET_VISITS_KEY:'unused', TRIVET_VISITS_GOAL:'ask'}

// Each tuple is a source, a campaign, visits and visits with the goal. Sort by the metric being queried.
function crowded(dimension, size = 10_000) {
  const other = Array.from({length:size}, (_, i) => {
    if (dimension === 'source') return ['source-' + i, 'other', 5, 1]
    return [source, 'other-' + i, ...(dimension === 'goal' ? [3, 3] : [5, 0])]
  })
  return [...other, target]
}

async function report(t, data, {unpaged = false, repeat = false, down, limit = 10_000, wanted = [source]} = {}) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init)
    const body = await request.json()
    calls.push({url:request.url, method:request.method, ...body})
    const {filters, dimensions, include, pagination} = body
    if (down === 'all' || (down === 'next' && pagination?.offset) || calls.length > 22) return new Response(null, {status:503})
    const filter = name => filters.find(row => row[1] === name)?.[2][0]
    const only = filter('visit:utm_source'), goal = filter('event:goal')
    const sums = new Map()
    for (const [origin, name, visits, requests] of data) {
      if (only && origin !== only) continue
      const metric = goal ? goal === 'ask' ? requests : 0 : visits
      const value = !dimensions ? '' : dimensions[0] === 'visit:utm_source' ? origin : name
      if (metric || !dimensions) sums.set(value, (sums.get(value) ?? 0) + metric)
    }
    const rows = [...sums].sort((a, b) => b[1] - a[1])
    const meta = {time_zone:'America/Chicago'}
    if (include?.total_rows && !unpaged) meta.total_rows = rows.length
    const offset = repeat || unpaged ? 0 : pagination?.offset ?? 0
    const page = rows.slice(offset, offset + Math.min(limit, pagination?.limit ?? 10_000))
    return Response.json({meta, results:page.map(([label, count]) => ({dimensions:dimensions ? [label] : [], metrics:[count]}))})
  })
  const counted = await readVisits(env, from, last, wanted)
  for (const {url, method, site_id, metrics, date_range} of calls) {
    assert.deepEqual([url, method, site_id, metrics, date_range], ['https://stats.invalid/api/v2/query', 'POST', 'garden.example', ['visits'], [from, last]])
  }
  assert.ok(calls.length <= 22)
  const visits = counted === 'none' ? null : counted
  if (visits) assert.equal(visits.timeZone, 'America/Chicago')
  const campaigns = [campaign, 'other-0', 'absent'].map(key => ({source, key, spec:{name:key}}))
  const evidence = {visits, campaigns, from, spend:{rows:[]}, orders:{sums:[]}, wholeOrders:false}
  const {lines} = resultLines(evidence, rankedLabels(evidence), new Map())
  const pair = (name = campaign) => {
    const line = lines.find(row => row.source === source && row.campaign === name)
    return [line.visits, line.requests]
  }
  return {pair, calls, counted, line:lines.find(row => row.source === source && row.campaign === campaign)}
}

for (const dimension of ['campaign', 'goal', 'source']) {
  test('a label past the first 10,000 ' + dimension + ' rows still has four visits and two requests', async t => {
    const {pair, calls} = await report(t, crowded(dimension))
    assert.deepEqual(pair(), [4, 2])
    assert.deepEqual(pair('absent'), [0, 0])
    assert.equal(calls.length, {campaign:5, goal:6, source:22}[dimension])
  })
}

test('an exact full page with a total proves a missing campaign had no visits', async t => {
  const {pair, calls} = await report(t, crowded('campaign', 9_999))
  assert.deepEqual(pair(), [4, 2])
  assert.deepEqual(pair('absent'), [0, 0])
  assert.equal(calls.length, 4)
})

test('a full page without a total cannot prove absence when the edge ignores pagination', async t => {
  const {pair, calls, line} = await report(t, crowded('campaign'), {unpaged:true})
  assert.deepEqual(pair(), [null, 2])
  assert.deepEqual(pair('other-0'), [5, 0])
  assert.match(line.says, /visits unknown; 2 requests/)
  assert.equal(calls.length, 5)
})

test('two copies of half the goal rows do not make a complete breakdown', async t => {
  const data = [[source, 'both', 5, 4], ...crowded('goal', 2)]
  const {pair, calls, line} = await report(t, data, {limit:2, repeat:true})
  assert.deepEqual(pair(), [4, null])
  assert.deepEqual(pair('other-0'), [null, 3])
  assert.deepEqual(pair('both'), [5, 4])
  assert.match(line.says, /4 visits; requests unknown/)
  assert.equal(calls.length, 6)
})

test('a refused second page preserves the first page and the independent goal count', async t => {
  const {pair, calls} = await report(t, crowded('campaign', 1), {limit:1, down:'next'})
  assert.deepEqual(pair(), [null, 2])
  assert.deepEqual(pair('other-0'), [5, 0])
  assert.equal(calls.length, 5)
})

test('a campaign still beyond the second page remains unknown', async t => {
  const {pair, calls} = await report(t, crowded('campaign', 2), {limit:1})
  assert.deepEqual(pair(), [null, 2])
  assert.equal(calls.length, 5)
})

test('a crowded source cannot take a read from another of the first ten wanted sources', async t => {
  const wanted = [source, ...Array.from({length:10}, (_, i) => 'source-' + i)]
  const data = [...crowded('campaign', 1), ...wanted.slice(1).map(name => [name, campaign, 1, 1])]
  const {pair, calls} = await report(t, data, {limit:1, wanted})
  assert.deepEqual(pair(), [null, 2])
  const reads = calls.filter(call => call.dimensions?.[0] === 'visit:utm_campaign')
  const selected = wanted.slice(0, 10)
  assert.deepEqual(reads.map(call => call.filters[0][2][0]), [...selected, ...selected])
  assert.equal(calls.length, 22)
})

test('a short compatible response needs no total and a missing tag is zero', async t => {
  const {pair, calls, line} = await report(t, [target], {unpaged:true})
  assert.deepEqual(pair(), [4, 2])
  assert.deepEqual(pair('absent'), [0, 0])
  assert.match(line.says, /4 visits; 2 requests/)
  assert.equal(calls.length, 4)
})

test('a source absent from a complete breakdown has zero visits and requests', async t => {
  const {pair, calls} = await report(t, [['other.example', campaign, 4, 2]])
  assert.deepEqual(pair(), [0, 0])
  assert.equal(calls.length, 4)
})

test('a goal never seen in the window leaves requests unknown', async t => {
  const {pair, calls} = await report(t, [[source, campaign, 4, 0]])
  assert.deepEqual(pair(), [4, null])
  assert.equal(calls.length, 3)
})

test('no visits anywhere remains distinct from an unavailable edge', async t => {
  const {pair, calls, counted} = await report(t, [])
  assert.equal(counted, 'none')
  assert.deepEqual(pair(), [null, null])
  assert.equal(calls.length, 2)
})

test('a negative metric remains unusable', async t => {
  const {pair, counted} = await report(t, [[source, campaign, -1, 0]])
  assert.equal(counted, null)
  assert.deepEqual(pair(), [null, null])
})

test('an unavailable edge leaves both counts unknown', async t => {
  const {pair, calls, counted} = await report(t, [], {down:'all'})
  assert.equal(counted, null)
  assert.deepEqual(pair(), [null, null])
  assert.equal(calls.length, 1)
})
