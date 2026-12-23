// The Worker runs with nodejs_compat. This is the one call Trivet uses, because WebCrypto cannot hash without waiting.
declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(text: string): { digest(encoding: 'hex'): string } }
}
