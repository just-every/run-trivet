import type { AuthHooks, MailSender } from './modules/operator-auth/index.mjs'
import type { Bindings } from './auth.server'
export function operatorMail(env: Bindings): MailSender | undefined
export function operatorMailHooks(env: Bindings): Pick<AuthHooks, 'mailReaches'>
