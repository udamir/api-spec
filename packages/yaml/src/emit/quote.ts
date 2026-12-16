// One-row quoted scalars. A double-quoted scalar is a JSON string (JSON's escapes are YAML's), with DEL, the C1
// controls, U+2028, U+2029, the BOM, U+FFFE and U+FFFF escaped as well: YAML 1.2 does not allow DEL, the C1 controls
// (but U+0085), U+FFFE and U+FFFF unescaped (they are not printable) and YAML 1.1 readers take U+0085, U+2028 and
// U+2029 for line breaks. Lone surrogates are escaped by JSON.stringify.

const EXTRA = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/
const EXTRA_ALL = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g

const hex = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`

/** `s` double-quoted: writes every string. */
export const doubleQuoted = (s: string): string => {
  const json = JSON.stringify(s)
  return EXTRA.test(json) ? json.replace(EXTRA_ALL, hex) : json
}

/** `s` single-quoted (a string without a character that needs an escape and without a line break). */
export const singleQuoted = (s: string): string => `'${s.includes("'") ? s.replaceAll("'", "''") : s}'`
