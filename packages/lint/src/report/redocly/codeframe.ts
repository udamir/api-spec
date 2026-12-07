// Redocly CLI's `getCodeframe` (`format/codeframes.ts`): two lines before and after the problem, the problem's lines
// marked (red when coloured, a `^` underline line otherwise), long spans cut to their last line, every line dedented
// by the smallest indentation and cut at 150 characters.

import { itemAt } from "../../core/index.ts"

import type { Loc } from "./problem.ts"
import type { Palette, Style } from "./colors.ts"

const MAX_LINE_LENGTH = 150
const MAX_CODEFRAME_LINES = 3

/** A prefix (line number, `…` or nothing) and a line; `undefined` lines (before the first, after the last) are left out. */
type Prefixed = readonly [string, string | undefined]

const padSize = (line: string): number => {
  for (let i = 0; i < line.length; i++) if (line[i] !== " ") return i
  return line.length
}

/** `String.prototype.substr(start, length)` for the non-negative starts the frame uses. */
const substr = (line: string, start: number, length?: number): string =>
  length === undefined ? line.slice(start) : line.slice(start, start + Math.max(length, 0))

interface Marker {
  readonly startIdx?: number
  readonly endIdx?: number
  readonly variant: Style
}

/** `markLine`: the part from `startIdx` (default: the indentation) to `endIdx` painted. */
const markLine = (line: string | undefined, marker: Marker): string | undefined => {
  if (line === undefined || line === "") return line
  const start = marker.startIdx === undefined || marker.startIdx === -1 ? padSize(line) : marker.startIdx
  const end = Math.min(marker.endIdx ?? Infinity, line.length)
  return substr(line, 0, start) + marker.variant(line.substring(start, end)) + substr(line, end)
}

/** `underlineLine`: spaces up to `startIdx`, then at least one `^`. */
const underlineLine = (line: string, startIdx: number, endIdx: number): string => {
  const start = startIdx === -1 ? padSize(line) : startIdx
  const end = Math.min(endIdx, line.length)
  return " ".repeat(Math.max(start, 0)) + "^".repeat(Math.max(end - start, 1))
}

const limitLineLength = (line: string, colors: Palette): string => {
  const overflow = line.length - MAX_LINE_LENGTH
  if (overflow <= 0) return line
  const more = colors.gray(`...<${String(overflow)} chars>`)
  return line.substring(0, MAX_LINE_LENGTH - more.length) + more
}

const printPrefixedLines = (lines: readonly Prefixed[], colors: Palette): string => {
  const existing = lines.filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
  const padLen = Math.max(...existing.map(([prefix]) => prefix.length))
  const dedentLen = Math.min(...existing.map(([, line]) => (line === "" ? Infinity : padSize(line))))
  return existing
    .map(
      ([prefix, line]) =>
        colors.gray(`${prefix.padStart(padLen)} |`) +
        (line === "" ? "" : ` ${limitLineLength(line.substring(dedentLen), colors)}`),
    )
    .join("\n")
}

interface Frame {
  readonly lines: readonly string[]
  readonly start: Loc
  readonly end: Loc
  readonly colors: Palette
  readonly colored: boolean
}

/** Lines left out of a long span (Redocly never leaves out a single line). */
const skippedOf = (start: Loc, endLine: number): number => {
  const skip = Math.max(endLine - start.line - MAX_CODEFRAME_LINES + 1, 0)
  return skip < 2 ? 0 : skip
}

/** The marked lines of the problem, with the `< n more lines >` cut of a long span. */
const markedLines = (frame: Frame, endLine: number): Prefixed[] => {
  const { lines, start, end, colors, colored } = frame
  const skip = skippedOf(start, endLine)
  const last = skip > 0 ? endLine - skip - 1 : endLine
  const out: Prefixed[] = []
  let pad = 0
  for (let i = start.line; i <= last; i++) {
    const line = lines[i - 1] ?? ""
    if (line !== "") pad = padSize(line)
    const startIdx = i === start.line ? start.col - 1 : pad
    const endIdx = i === endLine ? end.col - 1 : line.length
    out.push([String(i), markLine(line, { startIdx, endIdx, variant: colors.red })])
    if (!colored) out.push(["", underlineLine(line, startIdx, endIdx)])
  }
  return skip > 0 ? [...out, ...skippedTail(frame, { skip, pad, endLine })] : out
}

/** The `…` line and the last line of a long span. */
const skippedTail = (frame: Frame, cut: { skip: number; pad: number; endLine: number }): Prefixed[] => {
  // a cut span ends on a line of the text
  const last = itemAt(frame.lines, cut.endLine - 1)
  const marked = markLine(last, { startIdx: -1, endIdx: frame.end.col - 1, variant: frame.colors.red })
  const tail: Prefixed[] = [
    ["…", `${" ".repeat(cut.pad)}${frame.colors.gray(`< ${String(cut.skip)} more lines >`)}`],
    [String(cut.endLine), marked],
  ]
  return frame.colored ? tail : [...tail, ["", underlineLine(last, -1, frame.end.col - 1)]]
}

/** Redocly's `getCodeframe(location, color)` over the lines of the source text. */
export const codeframe = (text: string, start: Loc, end: Loc, colors: Palette): string => {
  const lines = text.split(/\r\n|[\n\r]/g)
  const colored = colors.red !== colors.gray
  const endLine = Math.max(Math.min(end.line, lines.length), start.line)
  const gray = { variant: colors.gray }
  const frame: Frame = { lines, start, end, colors, colored }
  return printPrefixedLines(
    [
      [String(start.line - 2), markLine(lines[start.line - 3], gray)],
      [String(start.line - 1), markLine(lines[start.line - 2], gray)],
      ...markedLines(frame, endLine),
      [String(endLine + 1), markLine(lines[endLine], gray)],
      [String(endLine + 2), markLine(lines[endLine + 1], gray)],
    ],
    colors,
  )
}
