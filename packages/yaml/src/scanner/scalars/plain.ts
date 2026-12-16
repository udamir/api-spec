// Folder `scanner/scalars/`: the scalar scanners: plain, single- and double-quoted, literal and folded block.
// Plain scalars (YAML 1.2, 7.3.3). A one-line scalar is a span of the source and allocates nothing; a multi-line
// one is folded into a string from slices of its lines.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the class table is read for codes below its size */
import { isBreak, isDocumentMarker, isPlainSafe, isSpace, skipBreak } from "../input/characters.ts"
import { earlyKey, keyValue } from "../tokens/simple-keys.ts"
import type { ScanState } from "../tokens/state.ts"
import { PLAIN, SCALAR } from "../tokens/queue.ts"

const WHITE = 1
const BREAK = 2
const HASH = 3
const COLON = 4
const FLOW = 5
/** A C0 control other than tab and the line breaks (DEL and above are checked by code). */
const CONTROL = 6

/** What a character can do to a plain scalar (0: part of it). */
const CLASS = new Uint8Array(0x80)
CLASS[0x20] = WHITE
CLASS[0x09] = WHITE
CLASS[0x0a] = BREAK
CLASS[0x0d] = BREAK
CLASS[0x23] = HASH
CLASS[0x3a] = COLON
for (const code of [0x2c, 0x5b, 0x5d, 0x7b, 0x7d]) CLASS[code] = FLOW
for (let code = 0; code < 0x20; code++) if (CLASS[code] === 0 && code !== 0x09) CLASS[code] = CONTROL

/**
 * Whether a character of class `kind` at `pos` ends the scalar; `white`: white space precedes it (`#` then starts a
 * comment).
 */
const stops = (text: string, kind: number, pos: number, white: boolean): boolean => {
  if (kind === 0) return false
  if (kind === HASH) return white
  if (kind === COLON) return !isPlainSafe(text.charCodeAt(pos + 1), false)
  return kind === BREAK
}

/**
 * The end of the scalar's text on this line from `pos` (trailing white space excluded). Characters above `#` other
 * than `:` are text in block context, the common case, tested first; a control character, a byte order mark or a
 * lone surrogate is an error.
 */
export const plainLine = (s: ScanState, pos: number, flow: boolean): number => {
  if (flow) return plainFlowLine(s, pos)
  const text = s.text
  const length = s.length
  const start = pos
  let end = pos
  // bit 7 of `seen`: a common character from DEL up came (checked once the line's end is known)
  let seen = 0
  while (pos < length) {
    const code = text.charCodeAt(pos)
    if (code > 0x23 && code !== 0x3a) {
      end = ++pos
      seen |= code + 1
    } else if (code === 0x20 || code === 0x09) pos++
    else {
      const step = blockStep(s, code, pos, end !== pos)
      if (step === 0) break
      end = pos += step
    }
  }
  if (seen >= 0x80) s.chars(start, end)
  return end
}

/**
 * The length of the character `code` at `pos` (`#`, `:` or below) in a block plain scalar: 0 when it ends the scalar
 * (`white`: white space precedes it); a control character is an error.
 */
const blockStep = (s: ScanState, code: number, pos: number, white: boolean): number => {
  if (CLASS[code] === CONTROL) return s.char(pos, code)
  return stops(s.text, CLASS[code] as number, pos, white) ? 0 : 1
}

/** `plainLine` in flow context, where `,[]{}` end a scalar too and `:` before them is an indicator. */
const plainFlowLine = (s: ScanState, pos: number): number => {
  const text = s.text
  const length = s.length
  let end = pos
  while (pos < length) {
    const code = text.charCodeAt(pos)
    const kind = code < 0x7f ? (CLASS[code] as number) : CONTROL
    if (kind === WHITE) pos++
    else if (kind === CONTROL) end = pos += s.char(pos, code)
    else if (kind === FLOW || (kind === COLON && !isPlainSafe(text.charCodeAt(pos + 1), true))) break
    else if (kind !== COLON && stops(text, kind, pos, end !== pos)) break
    else end = ++pos
  }
  return end
}

const isFlowEnd = (code: number): boolean => code === 0x5d || code === 0x7d

/**
 * Whether a continuation line at `pos` (after `indent` spaces, its text at `content`) ends the scalar: a comment, a
 * document marker, the end, or a byte order mark (no plain character: what it starts is for the fetcher).
 */
const ends = (s: ScanState, pos: number, indent: number, content: number): boolean => {
  const code = s.text.charCodeAt(content)
  return content >= s.length || code === 0x23 || code === 0xfeff || (indent === 0 && isDocumentMarker(s.text, pos))
}

/**
 * The line breaks after a scalar's line at `pos` (a break) and the indentation of the next line with content:
 * the offset of that content, or -1 when the scalar ends (a comment, a document marker, the end, a line indented
 * less than `minIndent` in block context). Updates `lineStart`; `s.pos` is where scanning resumes after an end.
 */
const plainBreaks = (s: ScanState, pos: number, minIndent: number): number => {
  const text = s.text
  let breaks = 0
  for (;;) {
    pos = skipBreak(text, pos)
    breaks++
    s.lineStart = pos
    while (text.charCodeAt(pos) === 0x20) pos++
    const indent = pos - s.lineStart
    let content = pos
    while (isSpace(text.charCodeAt(content))) content++
    if (isBreak(text.charCodeAt(content))) {
      pos = content
      continue
    }
    s.pos = pos
    if (ends(s, pos, indent, content)) return -1
    if (indent < minIndent) {
      // A flow collection's end may stand at any indentation (`checkLine`); it ends the scalar.
      if (s.flowLevel === 0 || isFlowEnd(text.charCodeAt(content))) return -1
      s.fail("bad-indentation", "a flow scalar's line must be indented more than its block", pos)
    }
    s.folds = breaks
    return content
  }
}

/** A `:` value indicator after white space from `end` on a one-line scalar's line makes it a key (`earlyKey`). */
const keyColon = (s: ScanState, start: number, end: number, flow: boolean): void => {
  const text = s.text
  while (isSpace(text.charCodeAt(end))) end++
  if (text.charCodeAt(end) === 0x3a && !isPlainSafe(text.charCodeAt(end + 1), flow)) earlyKey(s, start, end)
}

/** Scans a plain scalar at `s.pos`. */
export const scanPlain = (s: ScanState): void => {
  const text = s.text
  const flow = s.flowLevel > 0
  const start = s.pos
  const minIndent = s.indent + 1
  let end = plainLine(s, start, flow)
  let value: string | undefined
  let segment = start
  s.pos = end
  for (;;) {
    let pos = end
    while (isSpace(text.charCodeAt(pos))) pos++
    if (!isBreak(text.charCodeAt(pos))) break
    const next = plainBreaks(s, pos, minIndent)
    if (next === -1) break
    const lineEnd = plainLine(s, next, flow)
    if (lineEnd === next) {
      s.pos = next
      break
    }
    value = `${value ?? ""}${text.slice(segment, end)}${s.folds === 1 ? " " : "\n".repeat(s.folds - 1)}`
    segment = next
    end = s.pos = lineEnd
  }
  if (value === undefined) {
    keyColon(s, start, end, flow)
    pushPlain(s, start, end, undefined)
  } else pushPlain(s, start, end, value + text.slice(segment, end))
}

/** Queues the scalar `[start, end)` (its `value` when folded from several lines), and a key's `:` in block context. */
const pushPlain = (s: ScanState, start: number, end: number, value: string | undefined): void => {
  const queue = s.queue
  const i = queue.push(SCALAR, start, end)
  queue.style[i] = PLAIN
  queue.value[i] = value
  if (value === undefined) {
    queue.a[i] = start
    queue.b[i] = end
  }
  const fresh = s.pos !== end
  s.allowSimpleKey = fresh
  s.compact = fresh
  if (s.pendingValue !== -1 && s.flowLevel === 0) keyValue(s)
}
