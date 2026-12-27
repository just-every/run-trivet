import assert from 'node:assert/strict'
import test from 'node:test'
import { runCreative } from '../src/trivet/creative.ts'
import { plan } from '../src/trivet/planning.ts'

const time = clock => `2026-04-16T${clock}:00Z`
const proof = (tool, ref, clock) => ({ tool, ref, at: time(clock) })
const checkpoint = { id: 'test-preflight', since: time('10:00'), asOf: time('10:30') }
const url = 'https://clearwater.example/demo?utm_campaign=april-demo'
const creative = {
  target: { provider: 'meta', account: 'ac-91', campaign: 'cmp-42', ad: 'ad-18' },
  revision: 'ad-rev-1',
  variation: '15-second clip',
  goal: 'Demo bookings',
  audience: 'Regional facilities managers',
  offer: 'free-workflow-demo',
  text: 'Book a free workflow demo',
  dimensions: { width: 1080, height: 1920 },
  finalUrl: url,
  tracking: { utm_campaign: 'april-demo' },
  claims: [{ text: 'Free demo', evidence: proof('page-editor', 'offer-approved', '08:00') }],
  assets: [{ issuer: 'clip-library', asset: 'clip-104', revision: 'cut-3' }],
}

const page = (ref, clock, changes = {}) => ({
  evidence: proof('page-observer', ref, clock),
  requestedUrl: url, resolvedUrl: url, status: 200, revision: 'page-11',
  offers: ['free-workflow-demo'], ...changes,
})
const grant = (ref, clock, changes = {}) => ({
  ...creative.assets[0],
  evidence: proof('clip-library', ref, clock),
  checkpoint: 'test-preflight', grant: 'grant-22', scopes: ['website', 'paid'],
  expiresAt: time('19:00'), ...changes,
})
const binding = {
  id: 'served-1', at: time('09:30'), creative,
  observed: proof('ads-readback', 'ad-report-1', '09:00'),
  destination: page('capture-1', '09:10'),
  rights: [grant('saved-grant', '09:20', { checkpoint: null })],
}
const external = { mode: 'external', tool: 'agency-ads', custodian: 'Agency traffic desk', restriction: 'Sole account operator' }
const managed = { mode: 'managed', tool: 'ads-control', custodian: 'Media desk' }

function check(changes = {}) {
  return runCreative({
    operation: 'destination.check', checkpoint, bindings: [binding],
    destinations: [{ binding: binding.id, observation: page('capture-2', '10:03') }],
    rights: [grant('issuer-read-1', '10:05')], placements: [], ...changes,
  })
}

test('binds the ad and reports dated destination failures against its version', () => {
  const saved = runCreative({ operation: 'creative.bind', binding })
  assert.equal(saved.ok, true)
  assert.equal(saved.binding.creative.target.ad, 'ad-18')
  assert.equal(saved.binding.destination.revision, 'page-11')
  assert.equal(saved.assessment.launchReady, false)
  assert.equal(check().checks[0].launchReady, true)

  const redirect = page('redirect-capture', '10:03', {
    resolvedUrl: 'https://clearwater.example/pricing', offers: ['standard-plan'],
  })
  const result = check({ destinations: [{ binding: binding.id, observation: redirect }] })
  assert.deepEqual(result.checks[0].findings, [
    { code: 'redirect_wrong_offer' },
    { code: 'tracking_missing', parameter: 'utm_campaign' },
  ])
  for (const [changes, expected] of [
    [{ status: 404 }, { code: 'destination_http_status', status: 404 }],
    [{ offers: [] }, { code: 'offer_missing' }],
    [{ resolvedUrl: `${url}&utm_campaign=other` }, { code: 'tracking_incorrect', parameter: 'utm_campaign' }],
  ]) {
    const result = check({ destinations: [{ binding: binding.id, observation: page('failed-check', '10:03', changes) }] })
    assert.deepEqual(result.checks[0].findings, [expected])
  }
})

test('hands over dated text and page pairs without reviving a late capture or losing a corrected mismatch', async () => {
  const address = 'https://workshop.invalid/classes'
  const copy = (offer, text, clock) => ({
    observed: proof('copy-book', offer, clock),
    creative: {
      target: { provider: 'offline', account: 'studio', campaign: 'classes', ad: 'notice' },
      revision: offer, variation: text, goal: 'Choose a class', audience: 'Beginners',
      offer, text, finalUrl: address, dimensions: null, tracking: {}, claims: [], assets: [],
    },
  })
  const original = copy('ink', 'Try linocut', '08:00')
  const revised = copy('foil', 'Try gilding', '10:00')
  async function review(input) {
    const { output, providerWrites } = await plan('creative', JSON.stringify(input))
    assert.equal(providerWrites, 0)
    assert.ok(output.ok, output.error)
    return output
  }
  async function save(id, version, captured, offered, filed, details = {}) {
    const destination = page(id, captured, {
      requestedUrl: address, resolvedUrl: address, offers: [offered], ...details,
    })
    const { binding } = await review({
      operation: 'creative.bind', binding: { id, at: time(filed), ...version, destination, rights: [] },
    })
    return binding
  }
  const first = await save('first', original, '08:05', 'ink', '08:10')
  const mismatch = await save('changed', revised, '10:03', 'ink', '10:04', { status: null, resolvedUrl: null })
  const corrected = await save('corrected', revised, '10:12', 'foil', '10:13')
  const late = await save('late', original, '09:00', 'ink', '10:20', { revision: null })
  const bindings = [first, mismatch, corrected, late]
  const destinations = bindings.map(b => ({ binding: b.id, observation: b.destination }))
  const job = {
    operation: 'destination.check', checkpoint: { ...checkpoint, since: time('08:00') },
    bindings, destinations, rights: [], placements: [],
  }
  const result = await review(job)
  const reversed = await review({ ...job, bindings: bindings.toReversed(), destinations: destinations.toReversed() })
  for (const report of [result, reversed]) {
    assert.deepEqual(report.checks.filter(c => !c.findings.length).map(c => c.binding), [corrected.id])
    assert.deepEqual(report.bindings.find(b => b.id === mismatch.id), mismatch)
  }
  assert.deepEqual(result.textHistory, reversed.textHistory)
  assert.deepEqual(result.textHistory.map(row => [row.binding, row.previous, row.offerListed, row.changed]), [
    [first.id, null, true, []], [late.id, first.id, true, []],
    [mismatch.id, late.id, false, ['revision', 'variation', 'text', 'offer']],
    [corrected.id, mismatch.id, true, ['offers']],
  ])
  assert.deepEqual(result.textHistory.map(row => row.findings.map(f => f.code)), [
    [], [], ['destination_status_unknown', 'destination_resolution_missing', 'offer_missing'], [],
  ])
  const restarted = await review({ ...job, bindings: result.bindings, destinations: [] })
  assert.deepEqual(restarted.textHistory, result.textHistory)
  assert.ok(restarted.checks.every(c => c.findings.some(f => f.code === 'destination_unobserved')))
})

test('a landing page must carry each required tracking label exactly once after decoding', async () => {
  const base = 'https://clearwater.example/demo?'
  const campaign = 'utm_campaign=april%20demo'
  const source = 'utm_source=paper%2Bink'
  const requestedUrl = `${base}${campaign}&${source}`
  const saved = runCreative({
    operation: 'creative.bind',
    binding: {
      ...binding, rights: [],
      creative: {
        ...creative, variation: 'Demo text', assets: [], dimensions: null, finalUrl: requestedUrl,
        tracking: { utm_campaign: 'april demo', utm_source: 'paper+ink' },
      },
      destination: page('original', '09:10', { requestedUrl, resolvedUrl: requestedUrl }),
    },
  })
  assert.equal(saved.ok, true)

  const corrected = `view=map&${source}&utm_campaign=april+demo&view=list`
  const duplicateCampaign = { code: 'tracking_duplicate', parameter: 'utm_campaign' }
  const duplicateSource = { code: 'tracking_duplicate', parameter: 'utm_source' }
  for (const [id, query, findings] of [
    ['repeated', `${corrected}&${campaign}`, [duplicateCampaign]],
    ['corrected', corrected, []],
    ['encoded-name', `${campaign}&${source}&utm%5Fsource=paper%2Bink`, [duplicateSource]],
    ['both', `${source}&${campaign}&${source}&${campaign}`, [duplicateCampaign, duplicateSource]],
    ['conflict', `${campaign}&${source}&utm_campaign=may`, [{ code: 'tracking_incorrect', parameter: 'utm_campaign' }]],
    ['missing', source, [{ code: 'tracking_missing', parameter: 'utm_campaign' }]],
    ['altered', `${campaign}&utm_source=paper+ink`, [{ code: 'tracking_incorrect', parameter: 'utm_source' }]],
  ]) {
    const resolvedUrl = base + query
    const observation = page(id, '10:03', { requestedUrl, resolvedUrl })
    const result = await plan('creative', JSON.stringify({
      operation: 'destination.check', checkpoint: { ...checkpoint, id }, bindings: [saved.binding],
      destinations: [{ binding: saved.binding.id, observation }], rights: [], placements: [],
    }))
    assert.equal(result.providerWrites, 0)
    assert.equal(result.output.ok, true)
    const [check] = result.output.checks
    assert.equal(check.destination.resolvedUrl, resolvedUrl)
    assert.deepEqual(check.findings, findings, id)
    assert.deepEqual(check.stopReasons, findings, id)
    assert.equal(check.launchReady, findings.length === 0, id)
  }
})

test('fresh issuer evidence controls launch and routes affected placements to their own controllers', () => {
  assert.equal(check({ rights: [] }).checks[0].findings[0].code, 'rights_unobserved')
  assert.equal(check({ rights: binding.rights }).checks[0].findings[0].code, 'rights_not_rechecked')
  assert.equal(check({ rights: [grant('expired', '10:05', { expiresAt: time('10:30') })] })
    .checks[0].findings[0].code, 'rights_expired')

  const other = { ...binding, id: 'served-2', creative: { ...creative, target: { ...creative.target, ad: 'ad-29' } } }
  const placement = (id, controller, owner = binding.id) => ({
    id, binding: owner, controller,
    observations: [{ evidence: proof('ads-readback', `live-${id}`, '10:10'), state: 'live' }],
  })
  const changed = grant('issuer-read-2', '10:08', { revision: 'cut-4', scopes: ['website'] })
  const placements = [placement('primary', managed), placement('agency', external, other.id)]
  const later = { ...other, at: time('10:12'), rights: [changed] }
  assert.equal(check({ bindings: [binding, later] }).checks[0].findings[0].code, 'rights_read_superseded')
  const result = check({ bindings: [binding, other], rights: [changed], placements })
  assert.deepEqual(result.checks[0].findings.map(f => f.code), ['asset_revision_changed', 'paid_scope_missing'])
  assert.deepEqual(result.stops.map(s => [s.target.ad, s.state]), [
    ['ad-18', 'stop-via-tool'], ['ad-29', 'request-custodian-stop'],
  ])

  placements[0].stopRequest = proof('ads-control', 'stop-accepted', '10:15')
  placements[1].stopRequest = proof('agency-ads', 'stop-request-1', '10:15')
  placements[0].observations.unshift({ evidence: proof('ads-readback', 'stop-observed', '10:20'), state: 'stopped' })
  const reconciled = check({ bindings: [binding, other], rights: [changed], placements })
  assert.deepEqual(reconciled.stops.map(s => s.state), ['confirmed-stopped', 'awaiting-readback'])
})

test('routes a correction and verifies the replacement through later readback', () => {
  const expected = { ...creative, revision: 'ad-rev-2', text: 'Reserve a free workflow demo' }
  const correction = {
    id: 'fix-18', at: time('09:40'), kind: 'creative', reason: 'Replace outdated offer text',
    controller: external, expected, pageRevision: 'page-12',
  }
  const job = { operation: 'creative.handoff', checkpoint, previous: binding, correction, rights: [] }
  assert.equal(runCreative(job).state, 'request-custodian-correction')

  const receipt = { correction: correction.id, evidence: proof('agency-ads', 'edit-accepted', '10:02') }
  assert.equal(runCreative({ ...job, receipt }).state, 'awaiting-verification')
  const replacement = {
    id: 'served-2', at: time('10:20'), creative: expected,
    observed: proof('ads-readback', 'ad-rev-2-observed', '10:06'),
    destination: page('rechecked-page', '10:09', { revision: 'page-12' }), rights: [],
  }
  const verified = runCreative({ ...job, receipt, replacement, rights: [grant('issuer-read-3', '10:11')] })
  assert.equal(verified.state, 'verified')
  assert.equal(verified.previous.destination.revision, 'page-11')
  assert.equal(verified.replacement.destination.revision, 'page-12')

  const early = { ...replacement, destination: page('before-submit', '10:01', { revision: 'page-12' }) }
  const waiting = runCreative({ ...job, receipt, replacement: early, rights: [grant('issuer-read-3', '10:11')] })
  assert.deepEqual(waiting.open, ['destination_readback_missing'])
})

test('rejects invalid dates, unscoped issuer evidence, and credential-bearing URLs', () => {
  assert.equal(runCreative({ operation: 'creative.bind', binding: { ...binding, at: '2026-02-30T10:00:00Z' } }).ok, false)
  assert.equal(check({ rights: [grant('library-copy', '10:06', { evidence: proof('cdn', 'copy', '10:06') })] }).ok, false)
  assert.equal(check({ destinations: [{
    binding: binding.id,
    observation: page('invalid-url', '10:02', { resolvedUrl: 'https://operator@example.test/demo' }),
  }] }).ok, false)
})
