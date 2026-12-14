// ANSI styling as chalk 4 applies it, stripping as strip-ansi 6 does it, and text measuring by string-width 4.

import stringWidth from "string-width"

import { itemAt } from "../core/index.ts"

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

/** Columns of `text` in a terminal: the `string-width` package Spectral's `pretty` and `stylish` formatters use. */
export { stringWidth }
