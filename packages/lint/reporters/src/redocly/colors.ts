// ANSI styling as colorette 2 applies it (Redocly CLI's `colorize`): an empty text stays empty, a nested close code
// is replaced by the style's open code, and without colours every style is `String`.

/** A colorette style: the text wrapped in its open and close codes. */
export type Style = (text: string) => string

export interface Palette {
  readonly red: Style
  readonly yellow: Style
  readonly blue: Style
  readonly gray: Style
  readonly green: Style
  readonly black: Style
  readonly bgRed: Style
  readonly bgYellow: Style
}

/** colorette's `replaceClose`: every `close` after the first character becomes `replace`. */
const replaceClose = (index: number, text: string, close: string, replace: string): string => {
  let head = ""
  let tail = text
  let at = index
  while (at >= 0) {
    head += tail.slice(0, at) + replace
    tail = tail.slice(at + close.length)
    at = tail.indexOf(close)
  }
  return head + tail
}

/** colorette's `init(open, close)`. */
const style = (openCode: number, closeCode: number): Style => {
  const open = `\u001B[${String(openCode)}m`
  const close = `\u001B[${String(closeCode)}m`
  return (text) => {
    if (text === "") return ""
    const index = text.indexOf(close, open.length + 1)
    return index < 0 ? open + text + close : open + replaceClose(index, text, close, open) + close
  }
}

const plain: Style = (text) => text

const COLORED: Palette = {
  red: style(31, 39),
  yellow: style(33, 39),
  blue: style(34, 39),
  gray: style(90, 39),
  green: style(32, 39),
  black: style(30, 39),
  bgRed: style(41, 49),
  bgYellow: style(43, 49),
}

const PLAIN: Palette = {
  red: plain,
  yellow: plain,
  blue: plain,
  gray: plain,
  green: plain,
  black: plain,
  bgRed: plain,
  bgYellow: plain,
}

/** The styles, coloured or plain. */
export const paletteOf = (color: boolean): Palette => (color ? COLORED : PLAIN)
