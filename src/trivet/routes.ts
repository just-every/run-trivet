import type { Bindings } from '../auth.server'
import type { Submission } from './model.ts'
import { exportComparison } from './decision.ts'
import { load, recent, reconcile } from './store.ts'
import { readForm } from './form.ts'
import { page } from './page.ts'
import { save } from './record.ts'

const headers = {
  'cache-control':'private, no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'strict-origin',
  'content-security-policy':"default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

export async function workspace(request: Request, env: Bindings, actor: {id:string;name:string}, name: string) {
  const params = new URL(request.url).searchParams
  const html = (body: string, status = 200) => new Response(body,{ status, headers:{...headers,'content-type':'text/html; charset=utf-8'} })
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== env.AUTH_ORIGIN) return new Response('Forbidden',{status:403,headers})
    let input: Submission | undefined
    let report
    try {
      input = await readForm(request)
      report = reconcile(input)
    } catch (failure) {
      const error = failure instanceof Error ? failure.message : 'Check the source exports.'
      return html(page(name,await recent(env.DB),undefined,input,error),422)
    }
    const {id} = await save(env.DB,input,report,{kind:'person',person:actor})
    return new Response(null,{status:303,headers:{...headers,location:'/app?id='+id}})
  }
  if (request.method !== 'GET') return new Response(null,{status:405,headers})
  const list = await recent(env.DB)
  const id = params.get('id') ?? (params.has('new') ? undefined : list[0]?.id)
  const record = id ? await load(env.DB,id) : null
  if (id && !record) return new Response('Unknown comparison',{status:404,headers})
  if (record && params.has('csv')) return new Response(exportComparison(record.decision),{
    headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="trivet-'+record.input.month+'.csv"'},
  })
  return html(page(name,list,params.has('revise') ? undefined : record?.decision,record?.input))
}
