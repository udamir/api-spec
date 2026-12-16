// The scanner's dispatch: after white space and comments, the next character decides the token. Structure tokens
// (indicators, document markers, directives) are fetched here; scalars and properties by their own modules.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the per-level key arrays are sized past the flow level */
import { scanBlockScalar } from "../scalars/block.ts"
import { isBreak, isDocumentMarker, isPlainSafe, isSpace, skipBreak } from "../input/characters.ts"
import { addIndent, removeKey, saveKey, staleKeys, unwindIndent } from "./simple-keys.ts"
import { scanPlain } from "../scalars/plain.ts"
import { scanAnchor, scanDirective, scanTag } from "./properties.ts"
import { scanQuoted } from "../scalars/quoted.ts"
import { scanToNextToken } from "./whitespace.ts"
import type { ScanState } from "./state.ts"
import {
  ALIAS,
  ANCHOR,
  BLOCK_ENTRY,
  BLOCK_MAPPING_START,
  BLOCK_SEQUENCE_START,
  DOCUMENT_END,
  DOCUMENT_START,
  FLOW_ENTRY,
  FLOW_MAPPING_END,
  FLOW_MAPPING_START,
  FLOW_SEQUENCE_END,
  FLOW_SEQUENCE_START,
  KEY,
  STREAM_END,
  VALUE,
} from "./queue.ts"

/** Scans the next token (and the tokens it implies: block starts and ends, keys) into the queue. */
export const fetchMoreTokens = (s: ScanState): void => {
  scanToNextToken(s)
  if (s.keyFloor <= s.flowLevel) staleKeys(s)
  const column = s.pos - s.lineStart
  // The block ends are the whole fetch: the token after them is fetched when the parser needs it (by `fastKey`).
  if (s.indent > column && s.flowLevel === 0) return unwindIndent(s, column)
  if (s.pos >= s.length) return fetchStreamEnd(s)
  const code = s.text.charCodeAt(s.pos)
  if (column === 0 && code === 0xfeff && documentPrefix(s)) return fetchMoreTokens(s)
  if (column === 0 && fetchLineStart(s, code)) return
  s.prefix = false
  checkLine(s)
  s.tokenLine = s.lineStart
  s.tokensFetched++
  fetchToken(s, code)
}

/**
 * Nothing but a comment follows `...` on its line; a flow collection's lines are indented past its block. A line that
 * starts with a flow collection's closing `]` or `}` may stand at any indentation (an error in YAML 1.2, read leniently
 * because JSON-like examples are often written so); its offset is recorded in `looseFlowEnds`.
 */
const checkLine = (s: ScanState): void => {
  if (s.documentEndLine === s.lineStart) s.fail("unexpected-content", "only a comment may follow '...'", s.pos)
  if (s.flowLevel === 0 || s.tokenLine === s.lineStart || leadingSpaces(s) > s.indent) return
  if (!closesFlow(s.text.charCodeAt(s.pos))) {
    s.fail("bad-indentation", "a flow collection's line must be indented more than its block", s.pos)
  }
  ;(s.looseFlowEnds ??= []).push(s.pos)
}

const closesFlow = (code: number): boolean => code === 0x5d || code === 0x7d

const PLAIN_START = 0
const FLOW_INDICATOR = 1
const BLOCK_INDICATOR = 2
const NODE = 3
const INVALID = 4

/** What a token starting with a character can be (plain scalars start with any character not listed). */
const DISPATCH = new Uint8Array(0x80)
for (const char of "[]{},") DISPATCH[char.charCodeAt(0)] = FLOW_INDICATOR
for (const char of "-?:") DISPATCH[char.charCodeAt(0)] = BLOCK_INDICATOR
for (const char of "'\"|>*&!") DISPATCH[char.charCodeAt(0)] = NODE
for (const char of "#%@`") DISPATCH[char.charCodeAt(0)] = INVALID

/** The token at `s.pos`, starting with `code`. */
const fetchToken = (s: ScanState, code: number): void => {
  const kind = code < 0x80 ? DISPATCH[code] : PLAIN_START
  if (kind === FLOW_INDICATOR) return fetchFlow(s, code)
  if (kind === BLOCK_INDICATOR && indicator(s)) return fetchIndicator(s, code)
  if (kind === NODE && fetchNode(s, code)) return
  if (kind === PLAIN_START || kind === BLOCK_INDICATOR) return scanPlainKey(s)
  return s.fail("unexpected-character", `unexpected character '${String.fromCodePoint(code)}'`, s.pos)
}

/** The spaces that indent the current line. */
const leadingSpaces = (s: ScanState): number => {
  let pos = s.lineStart
  while (s.text.charCodeAt(pos) === 0x20) pos++
  return pos - s.lineStart
}

const fetchStreamEnd = (s: ScanState): void => {
  if (s.flowLevel > 0) s.fail("unclosed-flow", "a flow collection is not closed", s.pos)
  unwindIndent(s, -1)
  removeKey(s)
  s.allowSimpleKey = false
  s.queue.push(STREAM_END, s.pos, s.pos)
  s.done = true
}

/**
 * A byte order mark at a line start (YAML 1.2, 9.1.1, 9.2): skipped where a document may start, that is at the
 * stream's start, after `...`, or before `---` (comment lines between); elsewhere it is inside a document, where it
 * is an error (left to the token it starts).
 */
const documentPrefix = (s: ScanState): boolean => {
  if (!s.prefix && !startFollows(s, s.pos + 1)) return false
  s.pos = s.lineStart = s.pos + 1
  return true
}

/** Whether only white space and comment lines come from `pos` (after a byte order mark) to a `---` line. */
const startFollows = (s: ScanState, pos: number): boolean => {
  const text = s.text
  for (;;) {
    if (isStart(text, pos)) return true
    while (isSpace(text.charCodeAt(pos))) pos++
    if (text.charCodeAt(pos) === 0x23) while (pos < s.length && !isBreak(text.charCodeAt(pos))) pos++
    if (!isBreak(text.charCodeAt(pos))) return false
    pos = skipBreak(text, pos)
  }
}

const isStart = (text: string, pos: number): boolean => text.charCodeAt(pos) === 0x2d && isDocumentMarker(text, pos)

/** Directives and document markers, which only start a line. */
const fetchLineStart = (s: ScanState, code: number): boolean => {
  const isDirective = code === 0x25
  if (!isDirective && !isDocumentMarker(s.text, s.pos)) return false
  if (s.flowLevel > 0) s.fail("unclosed-flow", "a flow collection is not closed", s.pos)
  unwindIndent(s, -1)
  removeKey(s)
  s.allowSimpleKey = false
  s.compact = false
  if (isDirective) {
    s.prefix = false
    scanDirective(s)
    return true
  }
  const kind = code === 0x2d ? DOCUMENT_START : DOCUMENT_END
  s.prefix = kind === DOCUMENT_END
  s.queue.push(kind, s.pos, s.pos + 3)
  s.pos += 3
  if (kind === DOCUMENT_END) s.documentEndLine = s.lineStart
  return true
}

/** `[`, `{`, `]`, `}`, `,`. */
const fetchFlow = (s: ScanState, code: number): void => {
  if (code === 0x5b) fetchFlowStart(s, FLOW_SEQUENCE_START)
  else if (code === 0x7b) fetchFlowStart(s, FLOW_MAPPING_START)
  else if (code === 0x5d) fetchFlowEnd(s, FLOW_SEQUENCE_END)
  else if (code === 0x7d) fetchFlowEnd(s, FLOW_MAPPING_END)
  else fetchFlowEntry(s)
}

/** `-`, `?` or `:` as an indicator. */
const fetchIndicator = (s: ScanState, code: number): void => {
  if (code === 0x2d) fetchBlockEntry(s)
  else if (code === 0x3f) fetchKey(s)
  else fetchValue(s)
}

/**
 * Whether the `-`, `?` or `:` at `s.pos` is an indicator: followed by a blank, or in flow context by a flow
 * indicator; a `:` right after a JSON-like node in flow context is one too.
 */
const indicator = (s: ScanState): boolean =>
  !isPlainSafe(s.text.charCodeAt(s.pos + 1), s.flowLevel > 0) ||
  (s.flowLevel > 0 && s.jsonNode === s.tokensFetched && s.text.charCodeAt(s.pos) === 0x3a)

/** Quoted and block scalars, anchors, aliases and tags (block scalars not in flow context). */
const fetchNode = (s: ScanState, code: number): boolean => {
  if (code === 0x7c || code === 0x3e) {
    if (s.flowLevel > 0) return false
    removeKey(s)
    scanBlockScalar(s, code === 0x3e)
    return true
  }
  saveKey(s)
  s.allowSimpleKey = false
  s.compact = false
  if (code === 0x21) scanTag(s)
  else if (code === 0x2a || code === 0x26) scanAnchor(s, code === 0x2a ? ALIAS : ANCHOR)
  else {
    scanQuoted(s, code === 0x22)
    s.jsonNode = s.tokensFetched + 1
  }
  return true
}

const scanPlainKey = (s: ScanState): void => {
  saveKey(s)
  s.allowSimpleKey = false
  s.compact = false
  scanPlain(s)
}

const fetchFlowStart = (s: ScanState, kind: number): void => {
  saveKey(s)
  s.flowLevel++
  s.growKeys()
  s.keyToken[s.flowLevel] = -1
  s.allowSimpleKey = true
  s.compact = false
  s.queue.push(kind, s.pos, ++s.pos)
}

const fetchFlowEnd = (s: ScanState, kind: number): void => {
  if (s.flowLevel === 0) s.fail("unexpected-character", "a flow collection end without its start", s.pos)
  removeKey(s)
  s.flowLevel--
  s.allowSimpleKey = false
  s.queue.push(kind, s.pos, ++s.pos)
  s.jsonNode = s.tokensFetched + 1
}

const fetchFlowEntry = (s: ScanState): void => {
  if (s.flowLevel === 0) s.fail("unexpected-character", "a ',' outside a flow collection", s.pos)
  s.allowSimpleKey = true
  removeKey(s)
  s.queue.push(FLOW_ENTRY, s.pos, ++s.pos)
}

/** Opens a block collection of `kind` at `s.pos`'s column if it is deeper; only where one may start. */
const blockStart = (s: ScanState, kind: number, what: string): void => {
  if (!s.allowSimpleKey) s.fail("unexpected-indicator", `${what} are not allowed here`, s.pos)
  if (!addIndent(s, s.pos - s.lineStart)) return
  if (!s.compact) s.fail("unexpected-indicator", `a block collection cannot start here`, s.pos)
  s.queue.push(kind, s.pos, s.pos)
}

const fetchBlockEntry = (s: ScanState): void => {
  if (s.flowLevel > 0) s.fail("unexpected-indicator", "a block sequence entry inside a flow collection", s.pos)
  blockStart(s, BLOCK_SEQUENCE_START, "sequence entries")
  s.allowSimpleKey = true
  removeKey(s)
  s.compact = true
  s.queue.push(BLOCK_ENTRY, s.pos, ++s.pos)
}

const fetchKey = (s: ScanState): void => {
  if (s.flowLevel === 0) blockStart(s, BLOCK_MAPPING_START, "mapping keys")
  s.allowSimpleKey = s.flowLevel === 0
  removeKey(s)
  s.compact = true
  s.explicitKey = true
  s.queue.push(KEY, s.pos, ++s.pos)
}

const fetchValue = (s: ScanState): void => {
  const level = s.flowLevel
  if (s.pendingValue === s.pos) {
    s.pendingValue = -1
    s.allowSimpleKey = false
    s.compact = false
  } else if (s.keyToken[level] !== -1) implicitKey(s, level)
  else {
    if (level === 0) blockStart(s, BLOCK_MAPPING_START, "mapping values")
    s.allowSimpleKey = level === 0
    removeKey(s)
    s.compact = s.explicitKey
    s.explicitKey = false
  }
  s.queue.push(VALUE, s.pos, ++s.pos)
}

/** The saved possible key becomes a key: KEY (and BLOCK-MAPPING-START) inserted before its first token. */
const implicitKey = (s: ScanState, level: number): void => {
  const offset = (s.keyToken[level] as number) - s.tokensTaken
  const at = s.keyPos[level] as number
  s.queue.insert(offset, KEY, at, at)
  if (level === 0 && addIndent(s, at - (s.keyLine[level] as number))) {
    if (s.keyCompact[level] === 0) s.fail("unexpected-indicator", "a block mapping cannot start here", at)
    s.queue.insert(offset, BLOCK_MAPPING_START, at, at)
  }
  s.keyToken[level] = -1
  s.allowSimpleKey = false
  s.compact = false
}
