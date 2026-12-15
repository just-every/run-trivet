// The run site `rer build --site` writes: the homepage with its Run action,
// /run, /docs/hosting, /contract when the seed has a CONTRACT.md, the not-found
// page and the public files they use. Every Run page string and command is in
// run.json; nothing here reads installation data.
import { contractPageHtml } from '../base/contract-page'
import { hostingPageHtml } from '../base/hosting-page'
import { runPageHtml, siteNotFoundHtml, type RunData, type SiteBuild, type SiteContext } from '../base/run-site'
import { identity } from '../identity'
import { runPricing } from '../base/run-pricing'
import { homeHtml } from './home'
import { guides } from './docs'
import { mast } from './shell'
import run from './run.json'

export function sitePages({ contract, hosting }: Partial<SiteContext> = {}): SiteBuild {
  const data: RunData = { ...run, pricing: runPricing }
  const header = { html:mast(), styles:["/site.css"] }
  return {
    pages: [
      { path: '/', html: homeHtml(data) },
      ...guides(),
      { path: '/run', html: runPageHtml(identity, data, contract, header) },
      // rer supplies hosting (null when the seed does not deploy to Workers); a caller without it gets no hosting page.
      ...(hosting !== undefined ? [{ path: '/docs/hosting', html: hostingPageHtml(identity, data, hosting, contract, header) }] : []),
      ...(contract ? [{ path: '/contract', html: contractPageHtml(identity, data, contract, header) }] : []),
      { path: '/404', html: siteNotFoundHtml(identity, data, contract, header) },
    ],
    assets: ['rer-theme.css', 'fonts', 'brand', 'paper', 'site.css', 'home.css', 'guide.css', 'site.js'],
  }
}
