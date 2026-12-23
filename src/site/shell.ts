import { iconHead } from '../base/icon-head'
import { escape } from '../base/run-site'
import run from './run.json'

export function mast(footer = false, guide = false) {
  const tag = footer ? 'footer' : 'header'
  return `<${tag} class="mast"><div>
    <a class="word" href="/"><img src="/brand/trivet-lockup.svg" alt="">Trivet</a>${footer ? '\n    <p class="part"><a href="https://justevery.com/">Part of JustEvery</a></p>' : ''}
    <nav aria-label="${footer ? 'Footer' : 'Site'}">
      <a href="/docs">Docs</a><a href="/contract">Contract</a><a href="${escape(run.repository)}">Source</a>
      ${guide ? '<a class="start" href="/run">Run Trivet →</a>' : ''}
    </nav></div></${tag}>`
}

export function site(title: string, description: string, body: string, guide = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escape(title)}</title><meta name="description" content="${escape(description)}">
    ${iconHead}<link rel="icon" sizes="16x16" href="/brand/favicon-16.png">
    <link rel="preload" href="/fonts/figtree/figtree-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/rer-theme.css"><link rel="stylesheet" href="/site.css">
    <link rel="stylesheet" href="/${guide ? 'guide' : 'home'}.css"><script src="/site.js" defer></script>
    </head><body>${mast(false,guide)}<main>${body}</main>${mast(true)}</body></html>`
}
