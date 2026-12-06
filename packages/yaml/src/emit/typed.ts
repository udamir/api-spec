// Strings a YAML reader types as something else when they are written plain: the union of what YAML 1.2's core
// schema (yaml 2), YAML 1.1 (yaml 2 with `version: '1.1'`, PyYAML's rules) and js-yaml 4's default schema read as
// null, a boolean, an integer (decimal, octal, hexadecimal, binary, sexagesimal, with `_`), a float (`.5`, `1.`,
// `e5`, `.inf`, `.nan`), a timestamp or a merge key. Used only for strings whose first character can start one.

/** Integers and floats of every reader, sexagesimal included (a superset: `+`, `-` and `.` alone are kept quoted). */
const NUMBER =
  /^[-+]?(?:(?:[0-9][0-9_]*(?::[0-5]?[0-9])*)?(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?|0b[01_]+|0o[0-7]+|0x[0-9a-fA-F_]+|\.(?:inf|Inf|INF|nan|NaN|NAN))$/

/** YAML 1.1 timestamps (yaml 2's and js-yaml's patterns together). */
const TIMESTAMP =
  /^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:(?:[Tt]|[ \t]+)[0-9]{1,2}:[0-9]{1,2}:[0-9]{1,2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)?$/

/** YAML 1.1 and 1.2 booleans and null words. */
const WORD = /^(?:[yYnN]|[yY]es|YES|[nN]o|NO|[tT]rue|TRUE|[fF]alse|FALSE|[oO]n|ON|[oO]ff|OFF|[nN]ull|NULL|~|<<)$/

/** Whether a reader may type `s` (one row, no indicator first) as something other than this string. */
export const typed = (s: string): boolean => {
  const c = s.charCodeAt(0)
  if (c <= 0x39 || c === 0x65 || c === 0x45) return NUMBER.test(s) || (c >= 0x30 && TIMESTAMP.test(s))
  return s.length <= 5 && WORD.test(s)
}
