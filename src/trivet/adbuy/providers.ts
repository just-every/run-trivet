import type { Bindings } from '../../auth.server'
import { httpNetwork } from './http.ts'
import { NetworkFailure, type AdNetwork } from './network.ts'

/**
 * Direct provider adapters are not in this version. Each refuses with what the owner must supply,
 * so an agent can ask for exactly that. Until a direct adapter lands, a network reached through
 * an HTTP broker that speaks docs/campaigns.md works today.
 */
const direct: Record<string, string[]> = {
  google: [
    'a Google Ads account with billing set up and its terms accepted',
    'a Google Ads API developer token with Basic or Standard access',
    "an OAuth client and the owner's consent to the adwords scope",
    'the 10-digit customer ID, and the manager account ID if one is used',
    'a direct Google Ads adapter, which this version of Trivet does not include; meanwhile connect Google Ads through an HTTP broker (TRIVET_AD_NETWORK=http)',
  ],
  meta: [
    'a Meta ad account with a payment method',
    'a Facebook Page the ads run as',
    'a system-user access token with ads_management and ads_read',
    'the ad account ID (act_...)',
    'a direct Meta adapter, which this version of Trivet does not include; meanwhile connect Meta through an HTTP broker (TRIVET_AD_NETWORK=http)',
  ],
  microsoft: [
    'a Microsoft Advertising account with a payment method',
    'a Microsoft Advertising developer token',
    "the owner's OAuth consent to the msads.manage scope",
    'the account ID and customer ID',
    'a direct Microsoft Advertising adapter, which this version of Trivet does not include; meanwhile connect it through an HTTP broker (TRIVET_AD_NETWORK=http)',
  ],
}

function unconnected(name: string, missing: string[]): AdNetwork {
  const refuse = async (): Promise<never> => {
    throw new NetworkFailure('not_connected', `No ${name} ad network is connected to Trivet.`, { needs: missing })
  }
  return { name, source: name, missing, create: refuse, find: refuse, read: refuse, update: refuse, setStatus: refuse, spend: refuse }
}

function loopback(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

export function adNetwork(env: Bindings): AdNetwork {
  const name = (env.TRIVET_AD_NETWORK ?? '').trim()
  if (!name) return unconnected('ad', ['TRIVET_AD_NETWORK set to google, meta, microsoft or http (see docs/campaigns.md)'])
  if (Object.hasOwn(direct, name)) return unconnected(name, direct[name])
  if (name !== 'http') return unconnected(name, [`TRIVET_AD_NETWORK set to google, meta, microsoft or http; "${name}" is not one of them`])
  const missing: string[] = []
  let url: URL | null = null
  try {
    url = new URL(env.TRIVET_AD_NETWORK_URL ?? '')
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url))) url = null
  } catch { url = null }
  if (!url) missing.push('TRIVET_AD_NETWORK_URL, the https address of the network or broker that speaks docs/campaigns.md')
  if (!env.TRIVET_AD_NETWORK_TOKEN) missing.push('TRIVET_AD_NETWORK_TOKEN, the bearer token that network issued for this ad account')
  if (!url || missing.length) return unconnected('http', missing)
  return httpNetwork(url, env.TRIVET_AD_NETWORK_TOKEN!)
}
