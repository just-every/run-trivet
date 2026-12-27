import { afterReceipt, assetKey, readBinding, readCreative, readEvidence, readRights } from './evidence.ts'
import type { Checkpoint } from './evidence.ts'
import { assess, readController } from './check.ts'
import { textOnly } from './history.ts'
import { choice, instant, invalid, record, string, through } from './read.ts'

export function handoff(input: Record<string, unknown>, checkpoint: Checkpoint) {
  const previous = readBinding(input.previous, 'previous')
  const data = record(input.correction, 'correction')
  const correction = {
    id: string(data.id, 'correction.id'),
    at: instant(data.at, 'correction.at'),
    kind: choice(data.kind, 'correction.kind', ['creative', 'destination']),
    reason: string(data.reason, 'correction.reason'),
    controller: readController(data.controller, 'correction.controller'),
    expected: readCreative(data.expected, 'correction.expected'),
    pageRevision: data.pageRevision == null ? null : string(data.pageRevision, 'correction.pageRevision'),
  }
  through(previous.at, correction.at, 'previous.at')
  through(correction.at, checkpoint.asOf, 'correction.at')
  for (const claim of correction.expected.claims) through(claim.evidence.at, correction.at, 'correction.expected.claims.evidence.at')
  const { target } = correction.expected
  const original = previous.creative.target
  if (target.provider !== original.provider || target.account !== original.account || target.campaign !== original.campaign) {
    invalid('correction.expected.target', 'must stay within the original provider account and campaign')
  }
  if (correction.kind === 'destination' && JSON.stringify(correction.expected) !== JSON.stringify(previous.creative)) {
    invalid('correction.expected', 'must retain the same creative for a destination correction')
  }
  if (correction.kind === 'creative' && correction.expected.revision === previous.creative.revision &&
      target.ad === original.ad) {
    invalid('correction.expected', 'must identify a new creative revision or ad')
  }

  const receiptData = input.receipt == null ? null : record(input.receipt, 'receipt')
  const receipt = receiptData && {
    correction: string(receiptData.correction, 'receipt.correction'),
    evidence: readEvidence(receiptData.evidence, 'receipt.evidence'),
  }
  if (receipt) {
    if (receipt.correction !== correction.id || receipt.evidence.tool !== correction.controller.tool) {
      invalid('receipt', 'must refer to this correction and controlling tool')
    }
    through(correction.at, receipt.evidence.at, 'correction.at')
    through(receipt.evidence.at, checkpoint.asOf, 'receipt.evidence.at')
  }
  const replacement = input.replacement == null ? null : readBinding(input.replacement, 'replacement')
  if (replacement) {
    if (replacement.id === previous.id) invalid('replacement.id', 'must identify a separate binding')
    through(correction.at, replacement.at, 'correction.at')
    through(replacement.at, checkpoint.asOf, 'replacement.at')
  }
  const rights = readRights(input.rights, 'rights', checkpoint.asOf)
  const expectedAssets = new Set(correction.expected.assets.map(assetKey))
  for (const key of rights.keys()) {
    if (!expectedAssets.has(key)) invalid('rights', 'contains an unrelated asset')
  }

  const open: string[] = []
  const matches = replacement && JSON.stringify(replacement.creative) === JSON.stringify(correction.expected)
  const assessment = matches && replacement
    ? assess(replacement, checkpoint, replacement.destination, rights, [...previous.rights, ...replacement.rights])
    : null
  let state = 'awaiting-verification'
  if (!receipt) {
    state = correction.controller.mode === 'managed' ? 'apply-via-tool' : 'request-custodian-correction'
    open.push('correction_receipt_missing')
  }
  if (!replacement) open.push('replacement_missing')
  else if (!matches) open.push('replacement_creative_mismatch')
  if (receipt && replacement) {
    if (correction.kind === 'creative' && (!afterReceipt(replacement.observed, receipt.evidence) ||
        (textOnly(replacement) && replacement.observed.at < checkpoint.since))) {
      open.push('creative_readback_missing')
    }
    if (!replacement.destination || !afterReceipt(replacement.destination.evidence, receipt.evidence) ||
        (previous.destination && replacement.destination.evidence.at <= previous.destination.evidence.at)) {
      open.push('destination_readback_missing')
    }
    if (correction.pageRevision !== null && replacement.destination?.revision !== correction.pageRevision) {
      open.push('replacement_page_revision_mismatch')
    }
  }
  if (assessment && !assessment.launchReady) open.push('replacement_checks_failed')
  if (open.length === 0) state = 'verified'
  return { checkpoint, state, open, correction, previous, receipt, replacement, assessment }
}
