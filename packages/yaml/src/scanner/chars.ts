// Character classes of YAML 1.2 used by the scanner. `charCodeAt` past the end gives NaN, which is in no class but
// "blank", so a check at the end of the text needs no bounds test.

/** Space, tab, a line break or the end of the text (`NaN`). */
export const isBlank = (code: number): boolean =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code !== code

export const isBreak = (code: number): boolean => code === 0x0a || code === 0x0d

export const isSpace = (code: number): boolean => code === 0x20 || code === 0x09

/** `,` `[` `]` `{` `}`. */
export const isFlowIndicator = (code: number): boolean =>
  code === 0x2c || code === 0x5b || code === 0x5d || code === 0x7b || code === 0x7d

/** Whether a scalar may continue with `code` after a `-`, `?` or `:` (ns-plain-safe). */
export const isPlainSafe = (code: number, flow: boolean): boolean => !isBlank(code) && !(flow && isFlowIndicator(code))

/** An anchor name's character (ns-anchor-char) as far as ASCII goes: other characters are checked by `charLength`. */
export const isAnchorChar = (code: number): boolean => !isBlank(code) && !isFlowIndicator(code)

/** ns-word-char: `[0-9A-Za-z-]`. */
export const isWordChar = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2d

const URI_MARKS = "#;/?:@&=+$_.~*'()%!,[]"

/** ns-uri-char (with `!`, `,`, `[`, `]`). */
export const isUriChar = (code: number): boolean => isWordChar(code) || URI_MARKS.includes(String.fromCharCode(code))

/** ns-tag-char: a URI character other than `!` and the flow indicators. */
export const isTagChar = (code: number): boolean => isUriChar(code) && code !== 0x21 && !isFlowIndicator(code)

/**
 * The length (1, or 2 for a surrogate pair) of the character at `pos`, a C0 control or a code of DEL or above, when
 * it is an nb-char (YAML 1.2, 5.1: printable, not a byte order mark); else 0. Tab and the line breaks are the
 * caller's.
 */
export const charLength = (text: string, pos: number, code: number): number => {
  if (code < 0xa0) return code === 0x85 ? 1 : 0
  if (code >= 0xd800 && code < 0xe000) return surrogateLength(text, pos, code)
  return code === 0xfeff || code >= 0xfffe ? 0 : 1
}

/** A high surrogate followed by a low one is a character (2); a lone surrogate is not (0). */
const surrogateLength = (text: string, pos: number, code: number): number => {
  if (code >= 0xdc00) return 0
  const low = text.charCodeAt(pos + 1)
  return low >= 0xdc00 && low <= 0xdfff ? 2 : 0
}

/** Why the character `code` cannot stand where it is (`charLength` gave 0). */
export const invalidCharacter = (code: number): string => {
  if (code === 0xfeff) return "a byte order mark may only start a document"
  if (code >= 0xd800 && code <= 0xdfff) return "a lone surrogate is not a character"
  const hex = code.toString(16).toUpperCase().padStart(4, "0")
  return `the non-printable character U+${hex} must be escaped in a double-quoted scalar`
}

/** The offset after the line break at `pos` (`\r\n` counts as one). */
export const skipBreak = (text: string, pos: number): number =>
  text.charCodeAt(pos) === 0x0d && text.charCodeAt(pos + 1) === 0x0a ? pos + 2 : pos + 1

/** `---` or `...` at `pos` followed by a blank (the caller checks that `pos` starts a line). */
export const isDocumentMarker = (text: string, pos: number): boolean => {
  const code = text.charCodeAt(pos)
  return (
    (code === 0x2d || code === 0x2e) &&
    text.charCodeAt(pos + 1) === code &&
    text.charCodeAt(pos + 2) === code &&
    isBlank(text.charCodeAt(pos + 3))
  )
}
