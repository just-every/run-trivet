import { withDemo } from './modules/demo/index.mjs'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { expireReplayCalls, isAgentDoorPath } from './modules/agent-door/index.ts'
import { expireSignInRows } from './modules/operator-auth/index.mjs'
import { agentDoor } from './trivet/agent.ts'
import { boundedBody } from './trivet/bounded-body.ts'
import { lookAgain } from './trivet/adbuy/lost.ts'
import { endPassed, tellEnded } from './trivet/adbuy/dates.ts'
import { endBefore, withAdNotes } from './trivet/adbuy/door-notes.ts'
import { stopAgain } from './trivet/adbuy/stop.ts'
import { ordersDoor, ordersPath } from './trivet/results/orders.ts'
import { dropAbandoned } from './trivet/staged.ts'
import { business, authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', (context) => context.json({ status: 'ok', ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo<Bindings, ExportedHandler<Bindings>>({
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const path = new URL(request.url).pathname
    const bindings = runtimeBindings(env)
    if (path === '/api/rer/agent-policy' || path === '/api/rer/agent-grants') {
      // Anyone can post here, and the whole body is parsed before its signature is checked. A policy is kept in one
      // D1 row of at most 2,000,000 bytes and arrives a third larger, so none that could be saved is refused. A grant request is far smaller.
      const bounded = await boundedBody(request, 3 * 1024 * 1024)
      if (!bounded) return new Response('Request body too large', { status: 413, headers: { 'cache-control': 'no-store' } })
      request = bounded
    }
    if (['/api/rer/business-settings','/rer-business-logo','/rer-business.css'].includes(path)) {
      const settings = await business(bindings).handle(request)
      if (settings) return rejectedResponse(request,settings)
    }
    if (isAgentDoorPath(path)) {
      await endBefore(path, bindings)
      const response = await agentDoor(bindings, [], request).handle(request)
      if (response) return rejectedResponse(request,await withAdNotes(request,bindings,response))
    }
    // Payment tools carry their own signature, so this door comes before sign-in.
    if (path === ordersPath) return rejectedResponse(request,await ordersDoor(request,bindings))
    const auth = await authResponse(request, env, work => execution.waitUntil(work))
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity, undefined, request => operatorAuth(runtimeBindings(env)).getSession(request))
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
  // Without this, files in a call nobody decided stay stored until the next agent call.
  async scheduled(_controller, env) {
    // First of all the ads a person told Trivet to stop and the network has not confirmed. Those can still cost money.
    // A fault there is reported at the end and keeps nothing below from running.
    const [stops] = await Promise.allSettled([stopAgain(runtimeBindings(env), Date.now())])
    // A request for an ad whose last day is over can buy nothing any more. It ends before its contents are dropped below.
    await endPassed(env.DB, Date.now())
    await tellEnded(runtimeBindings(env), Date.now())
    await expireReplayCalls({ options: { db: env.DB }, now: Date.now })
    // An import or a deletion that stopped halfway leaves customer rows it never saved.
    await dropAbandoned(env.DB, Date.now())
    // Anyone can add a sign-in counter by asking for a link. Past its window it counts nothing.
    await operatorAuth(runtimeBindings(env)).expireLimits()
    // An ad purchase whose answer was lost can still turn up at the network and cost money.
    await lookAgain(runtimeBindings(env), Date.now())
    // Sessions and links that ended over 30 days ago. People, open invitations, the owner's key and the audit record stay.
    await expireSignInRows(env.DB)
    if (stops.status === 'rejected') throw stops.reason
  },
} satisfies ExportedHandler<Bindings>)
