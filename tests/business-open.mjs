// The Business's side when its owner opens Trivet from there: a one-time row in the store, then the two form posts
// of the owner's browser. Like the Business, it signs the Open only for a version that asks for that.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { signJws } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { ownerSigninDigest } from '../src/modules/operator-auth/owner-signin-grant.mjs'
import { person } from './paired.mjs'

export const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')

/** The cookies of the owner's new session. `send` takes a path and {method,headers,body} to the installation. */
export async function openFromBusiness({db,keys,origin,send}) {
  const path = '/auth/business-open', asks = (await send(path,{method:'HEAD',headers:{}})).headers.get('rer-business-open-signed') === '1'
  const id = 'business_open:'+crypto.randomUUID(), token = randomBytes(32).toString('base64url'), now = Date.now(), iat = Math.floor(now/1000)
  await db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
    SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=o.id`)
    .bind(id,await ownerSigninDigest(token),now,now+60_000,keys.issuer,origin).run()
  const statement = asks ? {signed:await signJws(keys.pair.privateKey,keys.kid,'rer-business-open+jwt',
    {v:1,iss:keys.issuer,aud:origin,installationId:keys.installationId,sub:person.sub,jti:id,iat,exp:iat+60})} : {}
  const form = (path,from,fields,cookie='') => send(path,{method:'POST',body:new URLSearchParams({...fields,...statement}).toString(),headers:{
    host:new URL(origin).host,origin:from,cookie,'content-type':'application/x-www-form-urlencoded','sec-fetch-mode':'navigate','sec-fetch-dest':'document','cf-connecting-ip':'192.0.2.4'}})
  const page = await form(path,keys.issuer,{token})
  assert.equal(page.status,200)
  const done = await form('/auth/owner-signin',origin,{businessOpen:id},cookies(page))
  assert.equal(done.status,303)
  return cookies(done)
}
