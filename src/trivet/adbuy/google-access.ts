import type { Bindings } from '../../auth.server'
import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { campaignAuthority } from '../authority.ts'

export class ReadFailure extends Error {}
export const version = 'v26'
const accountId = /^\d{10}$/
const scope = 'https://www.googleapis.com/auth/adwords'
type Grant = {client_id:string, client_secret:string, refresh_token:string}

export const missingGoogle = {
  status:'no_source', reasons:['network_not_connected'], needs:[
    'TRIVET_AD_NETWORK=google, TRIVET_GOOGLE_CUSTOMER_ID (10 digits), TRIVET_GOOGLE_DEVELOPER_TOKEN',
    'For adwords consent use TRIVET_GOOGLE_CLIENT_ID, TRIVET_GOOGLE_CLIENT_SECRET and TRIVET_GOOGLE_REFRESH_TOKEN together or TRIVET_GOOGLE_ACCESS_TOKEN alone',
    'TRIVET_GOOGLE_LOGIN_CUSTOMER_ID (10 digits) only for manager access',
  ],
}

async function exchange(grant: Grant, inventory: boolean) {
  const start = Date.now()
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method:'POST', redirect:'manual', signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'refresh_token', ...grant}).toString(),
    })
    if (response.status !== 200) {
      if (inventory && response.status === 429) throw new ReadFailure('rate_limited')
      if ([400,401,403].includes(response.status)) throw new ReadFailure('refresh_denied')
      throw new ReadFailure('refresh_failed')
    }
    const data = await response.json<Record<string,unknown>>()
    const {access_token, token_type, expires_in} = data
    if ('error' in data || typeof access_token !== 'string' || !/^[a-zA-Z0-9._~+/-]+=*$/.test(access_token) ||
        Object.values(grant).some(value => access_token.includes(value)) ||
        typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer' ||
        typeof expires_in !== 'number' || !Number.isSafeInteger(expires_in) || expires_in <= 0 ||
        data.scope !== undefined && (typeof data.scope !== 'string' || !data.scope.split(' ').includes(scope)))
      throw new ReadFailure('refresh_failed')
    const expires = start + expires_in * 1000
    if (!Number.isSafeInteger(expires) || expires <= Date.now()) throw new ReadFailure('refresh_failed')
    return {access:access_token, expires}
  } catch (error) {
    // No provider body or exception crosses the reporting boundary.
    throw error instanceof ReadFailure ? error : new ReadFailure('refresh_failed')
  }
}

// One report owns its bearer. Never share I/O, credentials or admission across Worker requests.
export function googleReporting(env: Bindings, ctx: ToolContext, account: string,
  inventoryGuard?: () => Promise<void>) {
  const login = env.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID
  const developer = env.TRIVET_GOOGLE_DEVELOPER_TOKEN
  const access = env.TRIVET_GOOGLE_ACCESS_TOKEN
  const client_id = env.TRIVET_GOOGLE_CLIENT_ID
  const client_secret = env.TRIVET_GOOGLE_CLIENT_SECRET
  const refresh_token = env.TRIVET_GOOGLE_REFRESH_TOKEN
  // Direct inventory has its own explicit admission and never routes through the broker.
  const network = env.TRIVET_AD_NETWORK?.trim()
  if (network !== 'google' && !(inventoryGuard && network === 'http')) return null
  const pause = inventoryGuard ? env.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN?.trim() : undefined
  if (pause && pause === access?.trim()) return null
  if (!accountId.test(env.TRIVET_GOOGLE_CUSTOMER_ID ?? '') ||
      (!inventoryGuard && !developer?.trim()) || (login !== undefined && !accountId.test(login))) return null
  let grant: Grant | undefined
  if (client_id !== undefined || client_secret !== undefined || refresh_token !== undefined) {
    if (access !== undefined || !client_id?.trim() || !client_secret?.trim() || !refresh_token?.trim()) return null
    grant = {client_id, client_secret, refresh_token}
  } else if (!access?.trim()) return null
  if (account !== env.TRIVET_GOOGLE_CUSTOMER_ID) throw new ToolRefusal('forbidden', 'Account is not connected.')

  const url = `https://googleads.googleapis.com/${version}/customers/${account}/googleAds:search`
  const headers = {'Content-Type':'application/json',
    ...(developer?.trim() ? {'developer-token':developer} : {}),
    ...(login ? {'login-customer-id':login} : {})}
  const secrets = [developer, login, access, client_id, client_secret, refresh_token, pause]
    .filter((value): value is string => !!value)
    .flatMap(value => [value.trim(), encodeURIComponent(value.trim())])
  let admitted: string | undefined
  async function check() {
    if (inventoryGuard) return inventoryGuard()
    const current = await campaignAuthority(ctx)
    if (!current) throw new ReadFailure('authority_changed')
    admitted ??= current
    if (current !== admitted) throw new ReadFailure('authority_changed')
  }

  let bearer = access ? {access, expires:Infinity} : undefined
  let exchanges = 0
  async function search(body: string): Promise<Response> {
    await check()
    if (!bearer || bearer.expires <= Date.now()) {
      if (!grant || exchanges >= 2) throw new ReadFailure('access_denied')
      exchanges++
      bearer = await exchange(grant, !!inventoryGuard)
      if (pause && bearer.access === pause) throw new ReadFailure('access_denied')
      secrets.push(bearer.access, encodeURIComponent(bearer.access))
      await check()
      if (bearer.expires <= Date.now()) throw new ReadFailure('refresh_failed')
    }
    const response = await fetch(url, {
      method:'POST', redirect:'manual', signal:AbortSignal.timeout(15000), body,
      headers:{...headers, Authorization:'Bearer ' + bearer.access},
    })
    // At most one replacement mid-report. Only repeat this exact Search page.
    if (response.status === 401 && grant && exchanges === 1) {
      await response.body?.cancel()
      bearer = undefined
      return search(body)
    }
    if (inventoryGuard && response.status === 429) throw new ReadFailure('rate_limited')
    if (response.status !== 200) throw new ReadFailure([401,403].includes(response.status) ? 'access_denied' : 'provider_error')
    return response
  }
  return {check, search, sensitive:(text:string) => secrets.some(value => text.includes(value))}
}
