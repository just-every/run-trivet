import { readFileSync } from 'node:fs'
import { Marked } from 'marked'

export function guideSections() {
  return JSON.parse(readFileSync('docs/site.json','utf8')).sections
}

export function guide(file) {
  const headings = []
  const md = new Marked({renderer:{
    html(){ throw Error('Unexpected HTML in '+file) },
    heading({depth,tokens}) {
      if (depth === 1) return ''
      const label = this.parser.parseInline(tokens, this.parser.textRenderer)
      const id = label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')
      headings.push({label,id})
      return `<h${depth} id="${id}"><a href="#${id}">${this.parser.parseInline(tokens)}</a></h${depth}>`
    },
    link({href,tokens}) {
      const path = href.replace(/^([a-z-]+)\.md(?=#|$)/,'/docs/$1')
      if (!/^\/(?:run|docs\/[a-z-]+)(?:#[a-z0-9-]+)?$/.test(path)) throw Error('Unexpected guide link '+path)
      return `<a href="${path}">${this.parser.parseInline(tokens)}</a>`
    },
  }})
  const html = md.parse(readFileSync('docs/'+file,'utf8'),{async:false})
  return {html,headings}
}
