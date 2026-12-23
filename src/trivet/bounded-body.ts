/** The same request with its body read up to `most` bytes, or null when it holds more. Nothing past the limit is kept. */
export async function boundedBody<T extends Request>(request: T, most: number): Promise<T | null> {
  if (!request.body) return request
  const chunks: Uint8Array<ArrayBuffer>[] = [], reader = request.body.getReader()
  let size = 0
  for (;;) {
    const {value, done} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > most) {
      void reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return new Request(request, {body: new Blob(chunks)}) as T
}
