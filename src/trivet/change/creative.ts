import type { Json } from './types.ts'
import { check, list, str } from './validate.ts'

function assets(value: Json | undefined, label: string, min: number, max: number, length: number): string[] {
  const lines = list(value, label).map(line => str(line, label))
  check(lines.length >= min && lines.length <= max &&
    lines.every(line => line.length <= length) &&
    new Set(lines.map(line => line.trim().toLowerCase())).size === lines.length,
  'Invalid ' + label + ' count, length or uniqueness')
  return lines
}

export function responsive(headlines: Json | undefined, descriptions: Json | undefined, finalUrl: Json | undefined) {
  const url = new URL(str(finalUrl, 'finalUrl'))
  check((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password,
    'finalUrl must be an HTTP(S) URL without credentials')
  return {
    headlines: assets(headlines, 'headlines', 3, 15, 30),
    descriptions: assets(descriptions, 'descriptions', 2, 4, 90),
    finalUrl: url.href,
  }
}
