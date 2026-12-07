// ANSI styling as chalk 4 applies it, and text measuring as strip-ansi 6 and string-width 4 do it.

import { itemAt } from "@api-spec/lint-core"

/** The chalk styles the formatters use, with their SGR open and close codes. */
const STYLES = {
  red: [31, 39],
  yellow: [33, 39],
  blue: [34, 39],
  white: [37, 39],
  gray: [90, 39],
  cyan: [36, 39],
  bold: [1, 22],
  dim: [2, 22],
  underline: [4, 24],
  inverse: [7, 27],
} as const satisfies Record<string, readonly [number, number]>

export type StyleName = keyof typeof STYLES

const sgr = (code: number): string => `\u001B[${code}m`

/** chalk's `stringReplaceAll`: every `close` becomes `close` + `open`. */
const reopenAfter = (text: string, close: string, open: string): string => text.split(close).join(close + open)

/** chalk's `stringEncaseCRLFWithFirstIndex`: closes the styles before each line break and reopens them after it. */
const encaseLineBreaks = (text: string, closeAll: string, openAll: string): string =>
  text.replace(/\r?\n/g, (lineBreak) => closeAll + lineBreak + openAll)

/**
 * `chalk.<styles[0]>.<styles[1]>…(text)` at colour level 1 or more; `text` unchanged when `color` is false. Styles
 * are listed outermost first, as in a chalk chain.
 */
export const paint = (text: string, styles: readonly StyleName[], color: boolean): string => {
  if (!color || text === "") return text
  let openAll = ""
  let closeAll = ""
  let painted = text
  for (const name of styles) {
    const [open, close] = STYLES[name]
    openAll += sgr(open)
    closeAll = sgr(close) + closeAll
  }
  if (painted.includes("\u001B")) {
    for (let i = styles.length - 1; i >= 0; i--) {
      const [open, close] = STYLES[itemAt(styles, i)]
      painted = reopenAfter(painted, sgr(close), sgr(open))
    }
  }
  return openAll + encaseLineBreaks(painted, closeAll, openAll) + closeAll
}

/** ansi-regex 5. */
const ANSI =
  // oxlint-disable-next-line no-control-regex -- ansi-regex matches escape sequences
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqry=><~]))/g

/** strip-ansi 6. */
export const stripAnsi = (text: string): string => text.replace(ANSI, "")

/**
 * Emoji as emoji-regex 8.0.0 (Unicode 12) matches them: the runtime's RGI emoji, minus the code points assigned after
 * Unicode 12 in the emoji blocks, plus the single code points that emoji-regex 8 matches but RGI does not. Compiling
 * the `v`-flag expression takes about 7 ms, so it is built on first use (only `pretty` measures widths).
 */
let emoji: RegExp | undefined
const emojiExpression = (): RegExp =>
  (emoji ??= new RegExp(
    String.raw`(?![\u{1F6D6}-\u{1F6DF}\u{1F6FB}-\u{1F6FF}\u{1F7F0}-\u{1F7FF}\u{1F90C}\u{1F972}\u{1F977}-\u{1F979}` +
      String.raw`\u{1F9A3}\u{1F9A4}\u{1F9AB}-\u{1F9AD}\u{1F9CB}\u{1F9CC}\u{1FA74}-\u{1FA77}\u{1FA7B}-\u{1FA7F}` +
      String.raw`\u{1FA83}-\u{1FA8F}\u{1FA96}-\u{1FAFF}])\p{RGI_Emoji}` +
      String.raw`|[\u261D\u26F9\u270C\u270D\u{1F1E6}-\u{1F1FF}\u{1F3CB}\u{1F3CC}\u{1F574}\u{1F575}\u{1F590}]`,
    "gv",
  ))

/** is-fullwidth-code-point 3: East Asian wide and fullwidth ranges. */
const FULLWIDTH: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0x3247],
  [0x3250, 0x4dbf],
  [0x4e00, 0xa4c6],
  [0xa960, 0xa97c],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6b],
  [0xff01, 0xff60],
  [0xffe0, 0xffe6],
  [0x1b000, 0x1b001],
  [0x1f200, 0x1f251],
  [0x20000, 0x3fffd],
]

const isFullwidth = (code: number): boolean => FULLWIDTH.some(([low, high]) => code >= low && code <= high)

/** Zero-width for string-width 4: C0 and C1 controls, DEL, combining diacritical marks. */
const isZeroWidth = (code: number): boolean =>
  code <= 0x1f || (code >= 0x7f && code <= 0x9f) || (code >= 0x300 && code <= 0x36f)

const PRINTABLE_ASCII = /^[ -~]*$/

/** string-width 4.2.3: columns of `text` in a terminal. */
export const stringWidth = (text: string): number => {
  if (PRINTABLE_ASCII.test(text)) return text.length
  const plain = stripAnsi(text).replace(emojiExpression(), "  ")
  let width = 0
  for (const char of plain) {
    // `for…of` yields whole code points, so `codePointAt(0)` is defined.
    const code = Number(char.codePointAt(0))
    if (!isZeroWidth(code)) width += isFullwidth(code) ? 2 : 1
  }
  return width
}
