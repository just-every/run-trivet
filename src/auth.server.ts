import type { CloudflareEmailBinding } from './modules/mail/index.mjs'
import { rejectedResponse } from './base/rejected-response'
import { createDependencies } from './modules/dependencies/index.mjs'
import { createIdpOwnerClaimHandler, createOwnerClaimHandler } from './modules/owner-claim/index.mjs'
import { finishOwnerClaim, firstRunResponse } from './base/setup'
import { createBusinessSettings } from './modules/business-settings/index.ts'
import { workspace } from './trivet/routes.ts'
import { fontDocumentResponse } from './base/font-response'
import { createOperatorAuth, createAuthHandler, createSignInHandler, type AuthConfig } from './modules/operator-auth/index.mjs'
import { businessOpenProof } from './modules/owner-claim/business-open.mjs'
import type { Trust } from './modules/agent-door/index.ts'
import { operatorMail, operatorMailHooks } from './mail.server.mjs'
import branding from './branding.json'

// The edition's declared theme (public/rer-theme.css), as Base frames link it.
const theme = { href: '/rer-theme.css', productName: branding.name, accentColor: branding.primaryColor }

export interface Bindings {
 DB: D1Database
 RER_BUSINESS_TRUST?: string
 /** The ad network campaigns run at (docs/campaigns.md): google, meta, microsoft or http. */
 TRIVET_GOOGLE_PAUSE_CUSTOMER_ID?: string
 TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN?: string
 TRIVET_GOOGLE_CUSTOMER_ID?: string
 TRIVET_GOOGLE_LOGIN_CUSTOMER_ID?: string
 TRIVET_GOOGLE_ACCESS_TOKEN?: string
 TRIVET_GOOGLE_CLIENT_ID?: string
 TRIVET_GOOGLE_CLIENT_SECRET?: string
 TRIVET_GOOGLE_REFRESH_TOKEN?: string
 TRIVET_GOOGLE_DEVELOPER_TOKEN?: string
 TRIVET_AD_NETWORK?: string
 TRIVET_AD_NETWORK_URL?: string
 TRIVET_AD_NETWORK_TOKEN?: string
 TRIVET_ORDERS_KEY?: string
 TRIVET_VISITS_URL?: string
 TRIVET_VISITS_KEY?: string
 TRIVET_VISITS_SITE?: string
 TRIVET_VISITS_GOAL?: string
 TRIVET_TIME_ZONE?: string
 RER_AGENT_INSTALLER_KEYS?: string
 RER_OWNER_CLAIM_ISSUER?: string
 RER_OWNER_CLAIM_INSTALLATION_ID?: string
 RER_OWNER_CLAIM_APP_ORIGIN?: string
 RER_OWNER_CLAIM_PUBLIC_KEYS?: string
 /** `off` keeps agents from bringing records in while Trivet is linked to a Business, whatever the owner chose on Agents. */
 RER_IMPORT_DOOR?: string
 /** Built browser files; hosted deploys run the Worker first (staticAssetResponse). */
 ASSETS?: Fetcher
 RER_DEPLOY_SOURCE?: string
 RER_DEPLOY_FINGERPRINT?: string
 RER_DEPLOY_VERSION?: string
 RER_VERSION?: { id: string }
 IDENTITY_PROVIDER?: string
 AUTH_ORIGIN: string
 RER_REVIEW_FIRST_RUN?: string
 AUTH_LOCAL?: string
 RER_DEV_ORIGIN?: string
 /** Local runtimes only: the checkout's key gate and dev identity switch. Deploy refuses both. */
 RER_MODELS_SERVICE?: string
 RER_MODELS_KEY?: string
 RER_DEMO?: string
 RER_DEV_KEY?: string
 RER_DEV_IDENTITY?: string
 RER_INSTALLATION_ID?: string
 RER_MANAGEMENT_ORIGIN?: string
 OWNER_EMAIL: string
 SESSION_SECRET: string
 INSTALLATION_KEY: string
 INSTALLATION_KEY_PREVIOUS?: string
 SETUP_TOKEN?: string
 EMAIL?: CloudflareEmailBinding
 MAIL_PROVIDER?: 'none' | 'development' | 'rer' | 'resend' | 'sendgrid' | 'cloudflare'
 MAIL_FROM?: string
 MAIL_RELAY_URL?: string
 MAIL_API_KEY?: string
 MAIL_ACCOUNT_ID?: string
}

export const runtimeBindings = (env: Bindings): Bindings => env.RER_DEV_ORIGIN && env.AUTH_LOCAL === 'true' ? { ...env, AUTH_ORIGIN: env.RER_DEV_ORIGIN } : env
export const authConfig = (env: Bindings): AuthConfig => ({ dependencies: true, origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true', OWNER_EMAIL: env.OWNER_EMAIL, SESSION_SECRET: env.SESSION_SECRET, INSTALLATION_KEY: env.INSTALLATION_KEY, INSTALLATION_KEY_PREVIOUS: env.INSTALLATION_KEY_PREVIOUS, SETUP_TOKEN: env.SETUP_TOKEN, MAIL_FROM: env.MAIL_FROM, branding: { productName: branding.name, accentColor: branding.primaryColor, signInPath: '/signin', theme: theme.href, wording: branding.wording, logoUrl: branding.logoUrl ?? undefined } })
/** The address a limit counts. An IPv6 line holds a whole /64, so its first four groups stand for it, as one IPv4 address does. */
function clientIp(request: Request) {
 const ip = request.headers.get('CF-Connecting-IP') ?? ''
 if (!ip.includes(':') || ip.includes('.')) return ip
 const [head, tail] = ip.toLowerCase().split('::').map(part => part ? part.split(':') : [])
 const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head
 return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}
function options(env: Bindings, waitUntil?: (work: Promise<unknown>) => void) {
 return { waitUntil, db: env.DB, config: authConfig(env), mailSender: operatorMail(env), hooks: operatorMailHooks(env), mailProofDeployment: env, clientIp }
}
export function business(env: Bindings) {
 return createBusinessSettings({db:env.DB,trust:env.RER_BUSINESS_TRUST,team:createOperatorAuth(options(env)).businessTeam,
  business:{settings:1,values:['display_name','brand_color','logo','timezone'],team:{roles:{admin:'admin',member:'member'}}}})
}
/** What the Business signs with, or null for an installation that is not linked to one. */
export function businessTrust(env: Bindings): Trust | null {
 const issuer = env.RER_OWNER_CLAIM_ISSUER, installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID, keys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
 return issuer && installationId && keys
  ? {issuer,installationId,appOrigin:env.RER_OWNER_CLAIM_APP_ORIGIN ?? env.AUTH_ORIGIN,publicKeys:JSON.parse(keys)} : null
}
export function operatorAuth(env: Bindings, waitUntil?: (work: Promise<unknown>) => void) {
 const trust = businessTrust(env)
 return createOperatorAuth({...options(env,waitUntil), businessSettings:business(env),
  // An owner who opens Trivet from the Business shows that they are there, so a first yes needs no mail.
  ...(trust ? {businessOpenProof:businessOpenProof({db:env.DB,trust})} : {})})
}

const privateHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow' }
async function handleAuthResponse(request: Request, original: Bindings, waitUntil?: (work: Promise<unknown>) => void): Promise<Response | null> {
 const env = runtimeBindings(original), url = new URL(request.url)
 if (url.pathname.startsWith('/.well-known/rer-') || url.pathname.startsWith('/auth/dependencies/')) {
  const linked = await createDependencies({ db: env.DB, INSTALLATION_KEY: env.INSTALLATION_KEY, INSTALLATION_KEY_PREVIOUS: env.INSTALLATION_KEY_PREVIOUS, origin: env.AUTH_ORIGIN, name: branding.name, provider: env.IDENTITY_PROVIDER, local: env.AUTH_LOCAL === 'true', auth: operatorAuth(env), claimOwner: token => createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp:()=>clientIp(request)})(new Request(env.AUTH_ORIGIN+'/auth/owner-claim',{method:'POST',headers:{Host:new URL(env.AUTH_ORIGIN).host,Origin:env.AUTH_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({token})})) }).handle(request)
  if (linked) return linked
 }
 if (url.pathname === '/auth/owner-claim' && env.RER_OWNER_CLAIM_PUBLIC_KEYS) {
  return createOwnerClaimHandler({db:env.DB, authConfig:authConfig(env), clientIp,
   issuer:env.RER_OWNER_CLAIM_ISSUER ?? '', installationId:env.RER_OWNER_CLAIM_INSTALLATION_ID ?? '',
   appOrigin:env.RER_OWNER_CLAIM_APP_ORIGIN ?? env.AUTH_ORIGIN, expectedEmail:env.OWNER_EMAIL,
   publicKeys:JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS)})(request)
 }
 if (url.pathname === '/auth/owner-claim') return createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp})(request)
 // The shared server-rendered sign-in page: plain forms that work before any script.
 if (url.pathname === '/signin') {
  const page = await createSignInHandler(operatorAuth(env), {
   defaultReturnTo: '/setup',
  })(request)
  if (page) return fontDocumentResponse(page)
 }
 if (url.pathname.startsWith('/auth/')) return fontDocumentResponse(await createAuthHandler(operatorAuth(env, waitUntil))(request))
 if (url.pathname === '/setup' || url.pathname === '/app' || url.pathname.startsWith('/app/')) {
  const setup = await firstRunResponse(request, env, operatorAuth(env), { theme: {...theme,businessSettings:business(env)} })
  if (setup) return setup
 }
 if (url.pathname === '/app') {
  const session = await operatorAuth(env).getSession(request)
  // A link in a mail still opens its ad after the sign-in.
  if (!session) return new Response(null, { status: 303, headers: { ...privateHeaders, location: '/signin'+(url.search ? '?returnTo='+encodeURIComponent('/app'+url.search) : '') } })
  if (!['owner','admin'].includes(session.operator.role)) return new Response(url.searchParams.has('stop') ? 'Only an owner or admin of Trivet can stop an ad. Ask one of them now. Nothing was changed.' : 'Forbidden',{status:403,headers:privateHeaders})
  const brand = await business(env).publicBrand()
  return workspace(request,env,{id:session.operator.id,name:session.operator.displayName},brand.displayName ?? branding.name,session.operator.role === 'owner',waitUntil)
 }
 return null
}

export async function authResponse(request: Request, original: Bindings, waitUntil?: (work: Promise<unknown>) => void): Promise<Response | null> {
 const response = await handleAuthResponse(request, original, waitUntil)
 return response ? rejectedResponse(request, await finishOwnerClaim(request, original, response)) : null
}
