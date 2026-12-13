import { ToolRefusal } from '../modules/agent-door/index.ts'

export function permit(person: {active:boolean;role:string}) {
  if (!person.active || !['owner','admin'].includes(person.role)) throw new ToolRefusal('forbidden')
}

export const facts = (count: number) => [{class:'sensitive' as const,facts:{kind:'personal',measure:count}}]
