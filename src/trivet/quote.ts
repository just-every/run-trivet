// The person door escapes HTML, but normal HTML collapses whitespace. Quote
// each value independently and make controls, bidi overrides, extra spaces and
// characters that show as nothing visible. An emoji keeps its own selector.
// Literal backslashes are escaped first, so this is reversible.
export function quote(value: string) {
  return JSON.stringify(value).replace(/(?<= ) |(?<!\p{Emoji})\ufe0f|(?![ \ufe0f])[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu, character =>
    character.split('').map(unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0')).join(''))
}
