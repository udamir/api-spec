// Node properties and directives: anchors and aliases (`&name`, `*name`), tags (`!<verbatim>`, `!`, `!suffix`,
// `!!suffix`, `!handle!suffix`) and `%YAML`, `%TAG` and reserved directives. Each token records the spans of its
// parts; the parser resolves tags against the document's `%TAG` handles.

import {
  isAnchorChar,
  isBlank,
  isBreak,
  isFlowIndicator,
  isSpace,
  isTagChar,
  isUriChar,
  isWordChar,
} from "../input/characters.ts"
import { comment } from "./whitespace.ts"
import type { ScanState } from "./state.ts"
import { RESERVED_DIRECTIVE, TAG, TAG_DIRECTIVE, VERSION_DIRECTIVE } from "./queue.ts"

/** A property must be followed by white space, or in flow context by a flow indicator. */
const separated = (s: ScanState, pos: number, what: string): void => {
  const code = s.text.charCodeAt(pos)
  if (isBlank(code) || (s.flowLevel > 0 && isFlowIndicator(code))) return
  s.fail("unexpected-character", `${what} must be followed by white space`, pos)
}

/** `&name` or `*name` at `s.pos` as a token of `kind`. */
export const scanAnchor = (s: ScanState, kind: number): void => {
  const text = s.text
  const start = s.pos
  let pos = start + 1
  for (let code = text.charCodeAt(pos); isAnchorChar(code); code = text.charCodeAt(pos)) {
    pos += code > 0x20 && code < 0x7f ? 1 : s.char(pos, code)
  }
  if (pos === start + 1) s.fail("invalid-anchor", "an anchor or alias needs a name", start)
  const queue = s.queue
  const i = queue.push(kind, start, pos)
  queue.a[i] = start + 1
  queue.b[i] = pos
  s.pos = pos
  separated(s, pos, "an anchor or alias")
}

const scanWhile = (text: string, pos: number, test: (code: number) => boolean): number => {
  while (test(text.charCodeAt(pos))) pos++
  return pos
}

/** A tag at `s.pos`. */
export const scanTag = (s: ScanState): void => {
  const text = s.text
  const start = s.pos
  const queue = s.queue
  const i = queue.push(TAG, start, start)
  let pos = start + 1
  if (text.charCodeAt(pos) === 0x3c) {
    const end = scanWhile(text, pos + 1, isUriChar)
    if (text.charCodeAt(end) !== 0x3e || end === pos + 1) s.fail("invalid-tag", "a verbatim tag is not closed", start)
    queue.a[i] = queue.b[i] = -1
    queue.c[i] = pos + 1
    queue.d[i] = end
    pos = end + 1
  } else {
    const word = scanWhile(text, pos, isWordChar)
    const handleEnd = text.charCodeAt(word) === 0x21 ? word + 1 : pos
    queue.a[i] = start
    queue.b[i] = handleEnd
    pos = scanWhile(text, handleEnd, isTagChar)
    queue.c[i] = handleEnd
    queue.d[i] = pos
    if (pos === handleEnd && handleEnd > start + 1) s.fail("invalid-tag", "a tag handle needs a suffix", start)
  }
  queue.end[i] = pos
  s.pos = pos
  separated(s, pos, "a tag")
}

/** A %TAG prefix: local (`!` and URI characters) or global (a tag character, then URI characters). */
const TAG_PREFIX =
  /^(?:!|[-0-9A-Za-z#;/?:@&=+$_.~*'()]|%[0-9A-Fa-f]{2})(?:[-0-9A-Za-z#;/?:@&=+$_.~*'()!,[\]]|%[0-9A-Fa-f]{2})*$/

/** White space before a directive's parameter (at least one character). */
const parameter = (s: ScanState, pos: number): number => {
  const end = scanWhile(s.text, pos, isSpace)
  if (end === pos || isBlank(s.text.charCodeAt(end)))
    s.fail("invalid-directive", "a directive parameter is missing", pos)
  return end
}

const notBlank = (code: number): boolean => !isBlank(code)

/** The rest of a directive's line: white space and a comment. */
const lineEnd = (s: ScanState, pos: number): number => {
  pos = scanWhile(s.text, pos, isSpace)
  if (s.text.charCodeAt(pos) === 0x23) pos = comment(s, pos)
  if (pos < s.length && !isBreak(s.text.charCodeAt(pos))) {
    s.fail("invalid-directive", "unexpected text after a directive", pos)
  }
  return pos
}

/** The end of a reserved directive's parameters from `pos` (a comment or the line's end follows). */
const reserved = (text: string, pos: number): number => {
  for (;;) {
    const space = scanWhile(text, pos, isSpace)
    const code = text.charCodeAt(space)
    if (space === pos || code === 0x23 || isBlank(code)) return pos
    pos = scanWhile(text, space, notBlank)
  }
}

/** A directive at `s.pos` (column 0). */
export const scanDirective = (s: ScanState): void => {
  const text = s.text
  const start = s.pos
  const nameEnd = scanWhile(text, start + 1, notBlank)
  const name = text.slice(start + 1, nameEnd)
  const queue = s.queue
  let pos: number
  let i: number
  if (name === "YAML") {
    const version = parameter(s, nameEnd)
    pos = scanWhile(text, version, notBlank)
    if (!/^\d+\.\d+$/.test(text.slice(version, pos))) s.fail("invalid-directive", "an invalid %YAML version", version)
    i = queue.push(VERSION_DIRECTIVE, start, pos)
    queue.a[i] = version
    queue.b[i] = pos
  } else if (name === "TAG") {
    const handle = parameter(s, nameEnd)
    const handleEnd = scanWhile(text, handle, notBlank)
    const prefix = parameter(s, handleEnd)
    pos = scanWhile(text, prefix, notBlank)
    if (!/^!(?:[0-9A-Za-z-]*!)?$/.test(text.slice(handle, handleEnd))) {
      s.fail("invalid-directive", "an invalid %TAG handle", handle)
    }
    if (!TAG_PREFIX.test(text.slice(prefix, pos))) s.fail("invalid-directive", "an invalid %TAG prefix", prefix)
    i = queue.push(TAG_DIRECTIVE, start, pos)
    queue.a[i] = handle
    queue.b[i] = handleEnd
    queue.c[i] = prefix
    queue.d[i] = pos
  } else {
    pos = reserved(text, nameEnd)
    queue.push(RESERVED_DIRECTIVE, start, pos)
  }
  s.chars(start, pos)
  s.pos = lineEnd(s, pos)
}
