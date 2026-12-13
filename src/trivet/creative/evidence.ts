import { choice, instant, integer, invalid, list, record, string, through, unique, url } from './read.ts'

export function readEvidence(value: unknown, path: string) {
  const r = record(value, path)
  return { tool: string(r.tool, `${path}.tool`), ref: string(r.ref, `${path}.ref`), at: instant(r.at, `${path}.at`) }
}

type Evidence = ReturnType<typeof readEvidence>

export function afterReceipt(observation: Evidence, receipt: Evidence): boolean {
  return observation.at > receipt.at &&
    (observation.tool !== receipt.tool || observation.ref !== receipt.ref)
}

export function readCheckpoint(value: unknown, path: string) {
  const r = record(value, path)
  const id = string(r.id, `${path}.id`)
  const since = instant(r.since, `${path}.since`)
  const asOf = instant(r.asOf, `${path}.asOf`)
  through(since, asOf, `${path}.since`)
  return { id, since, asOf }
}

function readAsset(value: unknown, path: string) {
  const r = record(value, path)
  return {
    issuer: string(r.issuer, `${path}.issuer`),
    asset: string(r.asset, `${path}.asset`),
    revision: string(r.revision, `${path}.revision`),
  }
}

export function assetKey(asset: { issuer: string; asset: string }): string {
  return JSON.stringify([asset.issuer, asset.asset])
}

function readTarget(value: unknown, path: string) {
  const r = record(value, path)
  return {
    provider: string(r.provider, `${path}.provider`),
    account: string(r.account, `${path}.account`),
    campaign: string(r.campaign, `${path}.campaign`),
    ad: string(r.ad, `${path}.ad`),
  }
}

export function readCreative(value: unknown, path: string) {
  const r = record(value, path)
  const assets = list(r.assets, `${path}.assets`, readAsset)
  unique(assets, assetKey, `${path}.assets`)
  const size = r.dimensions === null ? null : record(r.dimensions, `${path}.dimensions`)
  const tracking = record(r.tracking, `${path}.tracking`)
  return {
    target: readTarget(r.target, `${path}.target`),
    revision: string(r.revision, `${path}.revision`),
    variation: string(r.variation, `${path}.variation`),
    goal: string(r.goal, `${path}.goal`),
    audience: string(r.audience, `${path}.audience`),
    offer: string(r.offer, `${path}.offer`),
    text: string(r.text, `${path}.text`),
    dimensions: size && {
      width: integer(size.width, `${path}.dimensions.width`, 1),
      height: integer(size.height, `${path}.dimensions.height`, 1),
    },
    finalUrl: url(r.finalUrl, `${path}.finalUrl`),
    tracking: Object.fromEntries(Object.keys(tracking).sort().map(key => [
      string(key, `${path}.tracking key`), string(tracking[key], `${path}.tracking[${JSON.stringify(key)}]`),
    ])),
    claims: list(r.claims, `${path}.claims`, (value, at) => {
      const claim = record(value, at)
      return { text: string(claim.text, `${at}.text`), evidence: readEvidence(claim.evidence, `${at}.evidence`) }
    }),
    assets,
  }
}

export function readDestination(value: unknown, path: string) {
  const r = record(value, path)
  return {
    evidence: readEvidence(r.evidence, `${path}.evidence`),
    requestedUrl: url(r.requestedUrl, `${path}.requestedUrl`),
    resolvedUrl: r.resolvedUrl === null ? null : url(r.resolvedUrl, `${path}.resolvedUrl`),
    status: r.status === null ? null : integer(r.status, `${path}.status`, 100, 599),
    revision: r.revision === null ? null : string(r.revision, `${path}.revision`),
    offers: list(r.offers, `${path}.offers`, string),
  }
}

function readRight(value: unknown, path: string) {
  const r = record(value, path)
  const asset = readAsset(r, path)
  const evidence = readEvidence(r.evidence, `${path}.evidence`)
  if (evidence.tool !== asset.issuer) invalid(`${path}.evidence.tool`, 'must identify the issuing library')
  const grant = r.grant === null ? null : string(r.grant, `${path}.grant`)
  const scopes = list(r.scopes, `${path}.scopes`, (value, at) => choice(value, at, ['website', 'paid']))
  if (grant === null && scopes.length > 0) invalid(`${path}.scopes`, 'must be empty when no current grant exists')
  return {
    ...asset,
    evidence,
    checkpoint: r.checkpoint === null ? null : string(r.checkpoint, `${path}.checkpoint`),
    grant,
    scopes,
    expiresAt: r.expiresAt === null ? null : instant(r.expiresAt, `${path}.expiresAt`),
  }
}

export function readRights(value: unknown, path: string, asOf: string) {
  const rights = list(value, path, readRight)
  for (const right of rights) through(right.evidence.at, asOf, `${path}.evidence.at`)
  return unique(rights, assetKey, path)
}

export function readBinding(value: unknown, path: string) {
  const r = record(value, path)
  const at = instant(r.at, `${path}.at`)
  const creative = readCreative(r.creative, `${path}.creative`)
  const observed = readEvidence(r.observed, `${path}.observed`)
  const destination = r.destination === null ? null : readDestination(r.destination, `${path}.destination`)
  const rights = readRights(r.rights, `${path}.rights`, at)
  through(observed.at, at, `${path}.observed.at`)
  for (const claim of creative.claims) through(claim.evidence.at, at, `${path}.creative.claims.evidence.at`)
  if (destination) through(destination.evidence.at, at, `${path}.destination.evidence.at`)
  for (const key of rights.keys()) {
    if (!creative.assets.some(asset => assetKey(asset) === key)) invalid(`${path}.rights`, 'contains an unrelated asset')
  }
  return { id: string(r.id, `${path}.id`), at, creative, observed, destination, rights: [...rights.values()] }
}

export type Binding = ReturnType<typeof readBinding>
export type Checkpoint = ReturnType<typeof readCheckpoint>
export type Destination = ReturnType<typeof readDestination>
export type Rights = ReturnType<typeof readRights>
