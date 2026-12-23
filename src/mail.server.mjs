import { createMailSender } from './modules/mail/index.mjs'

/** Where a tool's own mail stops: the Business relay delivers to the owner of the Business only. */
export function operatorMailHooks(env) {
 if (env.MAIL_PROVIDER !== 'rer' || env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') return {}
 return { mailReaches: ({ email }) => email.trim().toLowerCase() === env.OWNER_EMAIL?.trim().toLowerCase() }
}

export function operatorMail(env) {
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') {
  return createMailSender({ provider: 'development', mode: 'development' })
 }
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development' || env.MAIL_PROVIDER === 'none') return undefined
 return {
  async send(message) {
   return createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }, env.MAIL_PROVIDER === 'cloudflare' ? { EMAIL: env.EMAIL } : {}).send(message)
  },
 }
}
