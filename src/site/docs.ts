import { guide, guideSections } from '../../scripts/guides.mjs'
import { escape } from '../base/run-site'
import { site } from './shell'

export function guides() {
  const sections = guideSections()
  const pages = sections.flatMap(section => section.pages.map(page =>
    ({ ...page, ...guide(page.file), section:section.title, path:'/docs/'+page.slug })))
  const nav = (current:string) => `<nav aria-label="Guides"><a href="/docs">Trivet docs</a>
    <label hidden>Search docs<input type="search" placeholder="Find a topic"></label>
    ${sections.map(section=>`<section><strong>${escape(section.title)}</strong>
    ${pages.filter(page=>page.section===section.title).map(page=>`<a href="${page.path}" data-topics="${escape(page.html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' '))}" ${page.slug===current?'aria-current="page"':''}>${escape(page.title)}</a>`).join('')}</section>`).join('')}
    <span role="status"></span></nav>`
  const pager = (page?:typeof pages[number],back=false) => page ? `<a href="${page.path}">${back?'← ':''}${escape(page.title)}${back?'':' →'}</a>` : ''
  const intro = 'Trace a month of ad spend to qualified leads and cash by hand, or let an AI agent of your own draft a first budget before you have history.'
  return [{path:'/docs',html:site('Trivet docs',intro,`${nav('')}<article><h1>Trivet docs</h1><p>${intro}</p>
    ${sections.map(s=>`<h2>${escape(s.title)}</h2>${pages.filter(p=>p.section===s.title).map(p=>`<div class="topic">${pager(p)}<p>${escape(p.about)}</p></div>`).join('')}`).join('')}</article>`,true)},
  ...pages.map((page,i)=>({path:page.path,html:site(page.title+' · Trivet docs',page.title,`${nav(page.slug)}
    <article><small>${escape(page.section)}</small><h1>${escape(page.title)}</h1>
      <div class="anchors">${page.headings.map(h=>`<a href="#${h.id}">${escape(h.label)}</a>`).join('')}</div>
      ${page.html}<nav aria-label="Reading order">${pager(pages[i-1],true)}${pager(pages[i+1])}</nav>
    </article>`,true)}))]
}
