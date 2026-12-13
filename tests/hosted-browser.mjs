// Forward browser traffic to an isolated, emitted Worker with its declared HTTPS origin.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export async function serveBrowser(hosted) {
  let local
  const server = createServer(async (request,response) => {
    try {
      const url = new URL(request.url,local)
      if (url.origin !== local || request.headers.host !== new URL(local).host) {
        response.writeHead(400).end()
        return
      }
      const headers = new Headers()
      for (const [name,value] of Object.entries(request.headers)) {
        if (value && !['accept-encoding','host','connection','transfer-encoding','content-length'].includes(name))
          headers.set(name,Array.isArray(value) ? value.join(', ') : value)
      }
      if (headers.get('origin') === local) headers.set('origin',hosted.origin)
      const method = request.method
      const body = ['GET','HEAD'].includes(method) ? undefined : await Array.fromAsync(request).then(chunks => Buffer.concat(chunks))
      const result = await hosted.fetch(url.pathname.slice(1)+url.search,{method,headers:Object.fromEntries(headers),body})
      const output = Object.fromEntries(result.headers)
      const cookies = result.headers.getSetCookie()
      delete output['content-encoding']
      delete output['content-length']
      if (cookies.length) output['set-cookie'] = cookies
      if (output.location?.startsWith(hosted.origin+'/')) output.location = local + output.location.slice(hosted.origin.length)
      response.writeHead(result.status,output)
      if (result.body) await pipeline(Readable.fromWeb(result.body),response)
      else response.end()
    } catch (error) {
      if (!response.headersSent) response.writeHead(502)
      response.end(error instanceof Error ? error.name : 'Worker request failed')
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  local = 'http://127.0.0.1:'+server.address().port
  return {origin:local,close:()=>new Promise((resolve,reject)=>server.close(error=>error ? reject(error) : resolve()))}
}
