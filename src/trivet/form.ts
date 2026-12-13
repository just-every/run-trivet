import { submission } from './period.ts'

export async function readForm(request: Request) {
  if (!request.body || !request.headers.get('content-type')?.startsWith('multipart/form-data;'))
    throw Error('Submit the comparison form with CSV data.')
  const reader = request.body.getReader()
  const chunks: ArrayBuffer[] = []
  let length = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    length += part.value.byteLength
    if (length > 1600000) { await reader.cancel(); throw Error('Use exports for one account and month only.') }
    chunks.push(new Uint8Array(part.value).buffer)
  }
  const form = await new Response(new Blob(chunks), {headers:request.headers}).formData()
  const get = (key: string) => String(form.get(key) ?? '')
  const values = Object.fromEntries(['account','month','currency','timeZone','windowDays','asOf','extracted','qualification'].map(k => [k,get(k)]))
  const csv = async (key: string) => {
    const file = form.get(key)
    if (file && typeof file !== 'string' && file.size) return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    return get(key+'Text')
  }
  const total = get('control')
  if (!/^\d+(\.\d{1,6})?$/.test(total)) throw Error('Enter the account spend as a positive decimal or zero.')
  return submission({ ...values, controlMicros: Math.round(Number(total)*1e6),
    historyCsv: await csv('historyCsv'), evidenceCsv: await csv('evidenceCsv') })
}
