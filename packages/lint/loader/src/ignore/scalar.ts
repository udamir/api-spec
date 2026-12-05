// YAML scalars as js-yaml's `dump` writes them in block context (the style rules of its `chooseScalarStyle`): plain
// when the text cannot be read as anything else, single-quoted otherwise, double-quoted (JSON escapes) when it holds
// a character that is not printable or a line break. Long single-line texts are not folded.

const PRINTABLE = /^[ -~ -퟿-￼\u{10000}-\u{10ffff}]*$/u

/** First characters that start another construct (indicators, quotes, comments, aliases, tags, block scalars). */
const UNSAFE_FIRST = new Set("-?:,[]{}#&*!|=>'\"%@` \t".split(""))

/** Texts a YAML 1.1 or 1.2 reader takes as null, a boolean, a number or a timestamp-like sexagesimal. */
const AMBIGUOUS =
  /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE|[yYnN]|yes|Yes|YES|no|No|NO|on|On|ON|off|Off|OFF|[-+]?(?:\.(?:inf|Inf|INF)|[0-9][0-9_]*(?::[0-5]?[0-9])*(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+]?[0-9]+)?|0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+)|\.(?:nan|NaN|NAN))$/

/** `: ` and ` #` end a plain scalar early; a trailing `:` or space changes it. */
const isPlain = (text: string): boolean =>
  !UNSAFE_FIRST.has(text.charAt(0)) && !/[\s:]$/.test(text) && !/:\s|\s#|\t/.test(text) && !AMBIGUOUS.test(text)

/** The scalar for `text`. */
export const yamlScalar = (text: string): string => {
  if (text === "") return "''"
  if (!PRINTABLE.test(text)) return JSON.stringify(text)
  return isPlain(text) ? text : `'${text.replaceAll("'", "''")}'`
}
