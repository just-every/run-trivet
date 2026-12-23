export function guideSections(): { title:string; pages:{slug:string; title:string; file:string; about:string}[] }[]
export function guide(file: string): { html:string; headings:{id:string;label:string}[] }
