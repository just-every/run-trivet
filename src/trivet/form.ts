import { SourceError, type Source } from './source-error.ts'
import { csvLimit, submission } from './period.ts'

export async function fieldsFrom(request: Request) {
  if (!request.body || !request.headers.get('content-type')?.startsWith('multipart/form-data;'))
    throw Error('Submit the comparison form with CSV data.')
  const reader = request.body.getReader()
  const chunks: ArrayBuffer[] = []
  let length = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    length += part.value.byteLength
    if (length > 5*csvLimit) { await reader.cancel(); throw Error('Use exports for one account and month only.') }
    chunks.push(new Uint8Array(part.value).buffer)
  }
  return new Response(new Blob(chunks), {headers:request.headers}).formData()
}

export async function readForm(request: Request) {
  const form = await fieldsFrom(request)
  const get = (key: string) => String(form.get(key) ?? '')
  const fields = ['account','month','control','currency','timeZone','windowDays','asOf','extracted','qualification']
  const values = Object.fromEntries(fields.map(k => [k,get(k)]))
  const csv = async (key: Source) => {
    const file = form.get(key)
    if (file && typeof file !== 'string' && file.size) {
      try { return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()) }
      catch { throw new SourceError(key,'Choose a UTF-8 file or paste the data.') }
    }
    return get(key+'Text')
  }
  const data = {...values,historyCsv:get('historyCsvText'),evidenceCsv:get('evidenceCsvText')}
  return {data, async validate() {
    for (const key of ['historyCsv','evidenceCsv'] as const) data[key] = await csv(key)
    for (const key of ['historyCsv','evidenceCsv'] as const) {
      if (!data[key].trim() || data[key].length > csvLimit || data[key].includes('\0'))
        throw new SourceError(key,`Supply CSV data within ${csvLimit.toLocaleString('en-US')} characters.`)
    }
    if (!/^\d+(\.\d{1,6})?$/.test(values.control)) throw Error('Enter the account spend as a positive decimal or zero.')
    return submission({...data,controlMicros:Math.round(Number(values.control)*1e6)})
  }}
}
