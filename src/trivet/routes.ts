import { SourceError } from './source-error.ts'
import { entry } from './entry.ts'
import type { Bindings } from '../auth.server'
import type { Submission } from './model.ts'
import { exportComparison } from './decision.ts'
import { load, recent, reconcile } from './store.ts'
import { keepOrigin, revise, saveRevision, versions } from './revisions.ts'
import { readForm } from './form.ts'
import { deletedNotice, deletedRows } from './people.ts'
import { loadDraft, draftChains } from './budget/drafts.ts'
import { budgetView } from './budget/view.ts'
import { byAdPage, page, workspacePage } from './page.ts'
import { byAdView } from './close/by-ad.ts'
import { lookBack } from './decision/look-back.ts'
import { save } from './record.ts'
import { monthLeft } from './budget/month-left.ts'
import { campaignsView } from './adbuy/page.ts'
import { campaignDecisions } from './adbuy/decisions.ts'
import { closeByPerson } from './adbuy/lost.ts'
import { allowAgain, canTell, confirmedStop, personStops, stopByPerson } from './adbuy/stop.ts'
import { firstTry, runningLine, stopView } from './adbuy/stop-page.ts'
import { allCampaigns, campaignTags, commitments, foundAgain, listCampaigns, loadCampaign } from './adbuy/store.ts'

const headers = {
  'cache-control':'private, no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'strict-origin',
  'content-security-policy':"default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

export async function workspace(request: Request, env: Bindings, actor: {id:string;name:string}, name: string, owner: boolean, waitUntil: (work: Promise<unknown>) => void = () => {}) {
  const params = new URL(request.url).searchParams
  // The page Trivet opens with says first which ads can run, and leads to their stop.
  const running = [...params].length || request.method !== 'GET' ? '' : runningLine(await allCampaigns(env.DB),await personStops(env.DB),Date.now())
  const html = (body: string, status = 200) => new Response(running ? body.replace('<main>',() => '<main>'+running) : body,{ status, headers:{...headers,'content-type':'text/html; charset=utf-8'} })
  if (params.has('stop')) {
    if (!['GET','POST'].includes(request.method)) return new Response(null,{status:405,headers})
    if (request.method === 'POST' && request.headers.get('origin') !== env.AUTH_ORIGIN) return new Response('Forbidden',{status:403,headers})
    const row = await loadCampaign(env.DB,params.get('stop')!), by = {...actor,role:owner ? 'owner' as const : 'admin' as const}
    if (!row) return new Response('Trivet has no such ad. If you just stopped a purchase that was still on its way, the ad network refused it, so no ad was bought.',{status:404,headers})
    if (request.method === 'POST') {
      if (params.has('again')) await allowAgain(env.DB,row.id,by)
      else await stopByPerson(env,row,by,waitUntil)
      return new Response(null,{status:303,headers:{...headers,location:'/app?stop='+row.id}})
    }
    const [stop] = await personStops(env.DB,[row.id]), now = Date.now()
    const page = html(workspacePage(name,stopView(row,stop,by,now,canTell(env)),'campaigns',(await recent(env.DB)).length > 0))
    // The first try is still running behind the press.
    if (stop && firstTry(stop,now)) page.headers.set('refresh','5')
    return page
  }
  let note: string | null = null, closed: string | null = null
  if (request.method === 'POST' && params.has('close')) {
    if (request.headers.get('origin') !== env.AUTH_ORIGIN) return new Response('Forbidden',{status:403,headers})
    const row = await loadCampaign(env.DB,params.get('close')!)
    if (!row) return new Response('Unknown campaign',{status:404,headers})
    note = await closeByPerson(env,row,actor,new Date().toISOString())
    if (!note) return new Response(null,{status:303,headers:{...headers,location:`/app?campaigns=${row.id}#${row.id}`}})
    closed = row.id
  } else if (request.method === 'POST') {
    if (request.headers.get('origin') !== env.AUTH_ORIGIN) return new Response('Forbidden',{status:403,headers})
    const action = params.get('action')
    if (action) {
      const source = await load(env.DB,params.get('id') ?? '')
      if (!source) return new Response('Unknown comparison',{status:404,headers})
      let next
      try { next = await revise(request,source,action) }
      catch (failure) {
        const message = failure instanceof Error ? failure.message : 'Check your changes.'
        return html(page(name,await recent(env.DB),source,false,{message},params,await versions(env.DB,source.input)),422)
      }
      const {id} = await saveRevision(env.DB,next.input,next.report,actor)
      return new Response(null,{status:303,headers:{...headers,location:'/app?id='+id}})
    }
    let input: Submission | undefined
    let form
    let report
    let sameMonth = false
    try {
      form = await readForm(request)
      input = await form.validate()
      const back = await deletedRows(env.DB,input.evidenceCsv)
      if (back.length) throw new SourceError('evidenceCsv',deletedNotice(back)+'. Nothing was saved, because it would bring them back. Take these rows out and send the file again.')
      const previous = params.has('revise') ? await load(env.DB,params.get('id') ?? '') : null
      sameMonth = previous?.input.account === input.account && previous.input.month === input.month
      if (sameMonth && previous?.input.sheet) input = {...input,sheet:previous.input.sheet}
      report = keepOrigin(reconcile(input),previous?.decision.report)
    } catch (failure) {
      const error = failure instanceof Error ? failure.message : 'Check the source exports.'
      const original = params.has('revise') && params.get('id')
      const record = original ? await load(env.DB,original) : null
      const source = failure instanceof SourceError ? failure.source : undefined
      return html(page(name,await recent(env.DB),record,!!record,{message:error,values:form?.data,source}),422)
    }
    const {id} = sameMonth ? await saveRevision(env.DB,input,report,actor) : await save(env.DB,input,report,{kind:'person',person:actor})
    return new Response(null,{status:303,headers:{...headers,location:'/app?id='+id}})
  }
  if (request.method !== 'GET' && !closed) return new Response(null,{status:405,headers})
  const list = await recent(env.DB)
  if (params.has('campaigns') || closed) {
    // A decision links to its own campaign, which can be older than the first page.
    const id = closed ?? params.get('campaigns'), after = params.get('after')
    const linked = id ? await loadCampaign(env.DB,id) : null
    if (id && !linked || after && !await loadCampaign(env.DB,after)) return new Response('Unknown campaign',{status:404,headers})
    const {campaigns,nextCursor} = await listCampaigns(env.DB,after || undefined,50)
    if (linked && !campaigns.some(row => row.id === linked.id)) campaigns.unshift(linked)
    const [latest] = await draftChains(env.DB), bought = await allCampaigns(env.DB), now = Date.now()
    const turnedUp = bought.filter(row => !confirmedStop(row) && (foundAgain(row)?.foundAt ?? '') > new Date(now-30*864e5).toISOString())
    return html(workspacePage(name,campaignsView(campaigns,await campaignDecisions(env.DB,campaigns.map(row => row.id)),
      commitments(bought),await campaignTags(env.DB),latest?.[0],nextCursor,await monthLeft(env.DB,bought,now),now,turnedUp,note ?? '',await personStops(env.DB,campaigns.map(row => row.id))),'campaigns',list.length > 0),closed ? 409 : 200)
  }
  if (params.has('ads') && list.length) {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/, asked = (key: string) => month.test(params.get(key) ?? '') ? params.get(key)! : null
    // The list starts with the newest month that counts.
    const to = asked('to') ?? list[0].month, from = asked('from') ?? new Date(Date.UTC(Number(to.slice(0,4)),Number(to.slice(5))-24,1)).toISOString().slice(0,7)
    return html(byAdPage(name,list,byAdView(await lookBack(env.DB,from,to,120))))
  }
  const drafts = params.has('budgets')
  if (params.has('budget') || drafts || (!list.length && !params.has('new') && !params.has('id'))) {
    const id = params.get('budget')
    const draft = id ? await loadDraft(env.DB,id) : null
    if (id !== null && !draft) return new Response('Unknown budget proposal',{status:404,headers})
    const saved = await draftChains(env.DB)
    return html(saved.length ? workspacePage(name,budgetView(saved,draft,(await allCampaigns(env.DB)).length > 0),'drafts',list.length > 0)
      : workspacePage(name,entry(drafts,owner),'entry',list.length > 0))
  }
  const id = params.get('id') ?? (params.has('new') ? undefined : list[0]?.id)
  const record = id ? await load(env.DB,id) : null
  if (id && !record) return new Response('Unknown comparison',{status:404,headers})
  if (record && params.has('csv')) return new Response(exportComparison(record.decision),{
    headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="trivet-'+record.input.month+'.csv"'},
  })
  return html(page(name,list,record,params.has('revise'),undefined,params,record ? await versions(env.DB,record.input) : []))
}
