import type { Bindings } from '../../auth.server'
import { httpNetwork } from './http.ts'
import { NetworkFailure, type AdNetwork } from './network.ts'

// These refusals cover campaign management. Google monthly reporting is read-only.
const direct: Record<string, string[]> = {
  google: [
    'for direct pause only see trivet.campaign.google_pause and docs/google-pause.md. For broker writes use an HTTP network for campaign management (TRIVET_AD_NETWORK=http)',
    'for reporting only, use trivet.campaign.read with account and month. The owner supplies an eligible Google Ads API Cloud project, offline OAuth configuration or a current access token, customer ID and optional manager ID in Worker bindings',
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

const choice = 'TRIVET_AD_NETWORK set to http to buy and change ads through a broker, or to google to read one Google Ads account (see docs/campaigns.md). '
  +'Meta and Microsoft have no direct connection in this version. Without a broker their ads are run at the network, and past months come in from its exported reports (docs/move-in.md).'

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
  if (!name) return unconnected('ad', [choice])
  if (Object.hasOwn(direct, name)) return unconnected(name, direct[name])
  if (name !== 'http') return unconnected(name, [choice+` "${name}" is neither.`])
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
