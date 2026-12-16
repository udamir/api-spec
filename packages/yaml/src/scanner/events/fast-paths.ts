// Fast paths for the most common lines of block mappings: a plain key, `: ` and a plain value on the same line, and
// the first such key of a mapping nested under a key or a `-`. Their tokens are not queued: the events are produced
// straight from the text, and the scanner's state is left as the regular path leaves it.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the class table is read for codes below its size */
import { isBlank, isSpace } from "../input/characters.ts"
import {
  BLOCK_MAPPING_KEY,
  BLOCK_MAPPING_TAKEN_VALUE,
  BLOCK_STYLE,
  MAPPING_START_EVENT,
  SCALAR_EVENT,
} from "./state.ts"
import type { EventState } from "./state.ts"
import { plainLine, scanPlain } from "../scalars/plain.ts"
import { scanQuoted } from "../scalars/quoted.ts"
import { take } from "../tokens/stream.ts"
import { scanToNextToken } from "../tokens/whitespace.ts"
import { MAX_KEY, type ScanState } from "../tokens/state.ts"
import { PLAIN } from "../tokens/queue.ts"

/** The first characters of a node the fast paths take: letters, digits, `_`, `$`, `/` (no indicator, no marker). */
const START = new Uint8Array(0x80)
for (let code = 0x30; code <= 0x39; code++) START[code] = 1
for (let code = 0x41; code <= 0x5a; code++) START[code] = 1
for (let code = 0x61; code <= 0x7a; code++) START[code] = 1
for (const char of "_$/") START[char.charCodeAt(0)] = 1

/** Whether nothing is queued in block context and no possible key is pending: white space is then skipped. */
const idle = (s: ScanState): boolean => {
  if (s.queue.head !== s.queue.tail || s.flowLevel !== 0 || s.keyToken[0] !== -1) return false
  scanToNextToken(s)
  return s.documentEndLine !== s.lineStart
}

/** The offset of the `:` (before a blank) after a plain one-line key at `s.pos`, or -1. */
const keyColon = (s: ScanState): number => {
  const text = s.text
  const start = s.pos
  const code = text.charCodeAt(start)
  if (code >= 0x80 || START[code] !== 1) return -1
  let colon = plainLine(s, start, false)
  while (isSpace(text.charCodeAt(colon))) colon++
  if (text.charCodeAt(colon) !== 0x3a || !isBlank(text.charCodeAt(colon + 1)) || colon - start > MAX_KEY) return -1
  return colon
}

/**
 * In a block mapping with nothing queued: a plain one-line key at the mapping's indentation and its `:`. Produces
 * the key's scalar event (the KEY, SCALAR and VALUE tokens taken); false when the next token is anything else.
 */
export const fastKey = (p: EventState): boolean => {
  const s = p.s
  if (!idle(s) || !s.allowSimpleKey || s.pos - s.lineStart !== s.indent) return false
  const colon = s.pos === p.knownKey ? p.knownColon : keyColon(s)
  if (colon === -1) return false
  const text = s.text
  const start = s.pos
  let end = colon
  while (isSpace(text.charCodeAt(end - 1))) end--
  s.tokenLine = s.lineStart
  s.tokensFetched += 2
  s.tokensTaken += 3
  s.pos = colon + 1
  s.allowSimpleKey = false
  s.compact = false
  p.clear()
  p.kind = SCALAR_EVENT
  p.start = p.valueStart = start
  p.end = p.valueEnd = end
  p.valueText = undefined
  p.style = PLAIN
  p.valueIndicatorEnd = colon + 1
  p.state = BLOCK_MAPPING_TAKEN_VALUE
  return true
}

/**
 * Where a block node may start with nothing queued: a block mapping whose first key `fastKey` takes (on a new line
 * indented past the block, or after `-` on its line). Produces its start event (`next` follows its end); false
 * when the node is anything else.
 */
export const fastMapping = (p: EventState, next: number): boolean => {
  const s = p.s
  if (!idle(s) || !s.allowSimpleKey || !s.compact) return false
  const column = s.pos - s.lineStart
  if (column <= s.indent) return false
  const colon = keyColon(s)
  if (colon === -1) return false
  p.knownKey = s.pos
  p.knownColon = colon
  s.prefix = false
  s.pushIndent(column)
  s.tokensTaken++
  p.clear()
  p.kind = MAPPING_START_EVENT
  p.start = p.end = s.pos
  p.style = BLOCK_STYLE
  p.push(next)
  p.state = BLOCK_MAPPING_KEY
  return true
}

/**
 * After a block mapping's `:` with nothing queued: a plain or quoted scalar on the same line is the value. Produces
 * its event and continues with `next`; false (nothing consumed but white space) when the value is anything else.
 */
export const fastValue = (p: EventState, next: number): boolean => {
  const s = p.s
  if (s.allowSimpleKey || !idle(s) || s.lineStart !== s.tokenLine) return false
  const code = s.text.charCodeAt(s.pos)
  if (code === 0x22 || code === 0x27) {
    s.tokensFetched++
    s.allowSimpleKey = false
    s.compact = false
    scanQuoted(s, code === 0x22)
    s.jsonNode = s.tokensFetched + 1
  } else if (code < 0x80 && START[code] === 1) {
    s.tokensFetched++
    s.allowSimpleKey = false
    s.compact = false
    scanPlain(s)
  } else return false
  scalarEvent(p, next)
  return true
}

/** The scalar token at the head (the only one queued) as the event; `next` follows. */
const scalarEvent = (p: EventState, next: number): void => {
  const s = p.s
  const q = s.queue
  const i = q.head
  p.clear()
  p.kind = SCALAR_EVENT
  p.start = q.start[i] as number
  p.end = q.end[i] as number
  p.style = q.style[i] as number
  p.valueText = q.value[i]
  p.valueStart = q.a[i] as number
  p.valueEnd = q.b[i] as number
  take(s)
  p.state = next
}
