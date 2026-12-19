import { ToolRefusal } from '../modules/agent-door/index.ts'
import { SourceError } from './source-error.ts'

export function permit(person: {active:boolean;role:string}) {
  if (!person.active || !['owner','admin'].includes(person.role)) throw new ToolRefusal('forbidden','Only an active Trivet owner or admin can use this tool, and the person this agent acts for is not one.')
}

/** A refused argument carries the validation sentence that says what is wrong, and the field when it is known. */
export function invalid(error: unknown, field?: string) {
  const known = error instanceof SourceError ? error.source : field
  return new ToolRefusal('invalid_arguments',error instanceof Error && error.message ? error.message : 'The arguments do not match this tool’s input schema.',
    known ? {field:known} : {})
}

export const facts = (count: number) => [{class:'sensitive' as const,facts:{kind:'personal',measure:count}}]
