// One node: an alias, or properties (anchor, tag, in either order) and content: a scalar, a collection start, or
// nothing (an empty scalar carrying the properties). Tags resolve against the document's `%TAG` handles.

/* oxlint-disable typescript/no-unsafe-type-assertion -- queue fields are read at the head index `peek` returns */
import {
  ALIAS_EVENT,
  BLOCK_MAPPING_FIRST_KEY,
  BLOCK_SEQUENCE_FIRST_ENTRY,
  BLOCK_STYLE,
  FLOW_MAPPING_FIRST_KEY,
  FLOW_SEQUENCE_FIRST_ENTRY,
  FLOW_STYLE,
  INDENTLESS_SEQUENCE_ENTRY,
  MAPPING_START_EVENT,
  SCALAR_EVENT,
  SEQUENCE_START_EVENT,
} from "./state.ts"
import type { EventState } from "./state.ts"
import { peek, take } from "../tokens/stream.ts"
import {
  ALIAS,
  ANCHOR,
  BLOCK_ENTRY,
  BLOCK_MAPPING_START,
  BLOCK_SEQUENCE_START,
  FLOW_MAPPING_START,
  FLOW_SEQUENCE_START,
  SCALAR,
  TAG,
} from "../tokens/queue.ts"

const DEFAULT_HANDLES: Readonly<Record<string, string>> = { "!": "!", "!!": "tag:yaml.org,2002:" }

/** A tag's percent-encoded suffix, decoded. */
const decode = (p: EventState, suffix: string, at: number): string => {
  if (!suffix.includes("%")) return suffix
  try {
    return decodeURIComponent(suffix)
  } catch {
    return p.s.fail("invalid-tag", "a tag has an invalid percent escape", at)
  }
}

/** A global tag: a URI, which starts with its scheme. */
const URI = /^[A-Za-z][-+.0-9A-Za-z]*:/

/**
 * The tag of the TAG token at queue index `i`, resolved: a verbatim tag as it is written, a shorthand as its
 * handle's prefix and its decoded suffix. Either must be a local tag (`!` and a name) or a URI; the non-specific
 * tag `!` is only written as itself.
 */
const resolveTag = (p: EventState, i: number): string => {
  const q = p.s.queue
  const at = q.start[i] as number
  const written = p.text.slice(q.c[i], q.d[i])
  let tag: string
  if (q.a[i] === -1) tag = written
  else {
    const handle = p.text.slice(q.a[i], q.b[i])
    const prefix = p.handles?.get(handle) ?? DEFAULT_HANDLES[handle]
    if (prefix === undefined) return p.s.fail("undefined-tag-handle", `the tag handle '${handle}' is not declared`, at)
    // `!` alone is the non-specific tag, whatever %TAG gives its handle (the scanner fails on others with no suffix)
    if (written === "") return "!"
    tag = prefix + decode(p, written, at)
  }
  if ((tag.charCodeAt(0) === 0x21 && tag.length > 1) || URI.test(tag)) return tag
  return p.s.fail("invalid-tag", `the tag '${tag}' is neither a local tag ('!name') nor a URI`, at, q.end[i])
}

/** Takes the node's properties; the offset of the first one, or -1. */
const properties = (p: EventState): number => {
  const q = p.s.queue
  p.clear()
  let start = -1
  for (;;) {
    const i = peek(p.s)
    const kind = q.kind[i]
    if (kind === ANCHOR) {
      if (p.anchorStart !== -1) p.unexpected("duplicate-anchor", "a node has two anchors")
      p.anchorStart = q.a[i] as number
      p.anchorEnd = q.b[i] as number
    } else if (kind === TAG) {
      if (p.tagStart !== -1) p.unexpected("duplicate-tag", "a node has two tags")
      p.tag = resolveTag(p, i)
      p.tagStart = q.start[i] as number
      p.tagEnd = q.end[i] as number
    } else return start
    if (start === -1) start = q.start[i] as number
    p.end = q.end[i] as number
    take(p.s)
  }
}

/** The state that parses a collection opened by a token of `kind`, or -1. */
const collectionState = (kind: number, block: boolean): number => {
  if (kind === FLOW_SEQUENCE_START) return FLOW_SEQUENCE_FIRST_ENTRY
  if (kind === FLOW_MAPPING_START) return FLOW_MAPPING_FIRST_KEY
  if (!block) return -1
  if (kind === BLOCK_SEQUENCE_START) return BLOCK_SEQUENCE_FIRST_ENTRY
  return kind === BLOCK_MAPPING_START ? BLOCK_MAPPING_FIRST_KEY : -1
}

/** Parses a node and emits its first event (`block`: block collections allowed; `indentless`: `-` at the key's indentation). */
export const parseNode = (p: EventState, block: boolean, indentless: boolean): void => {
  const q = p.s.queue
  let i = peek(p.s)
  const first = q.kind[i]
  if (first === SCALAR) {
    p.clear()
    return scalar(p, i, q.start[i] as number)
  }
  if (first === ALIAS) return alias(p, i)
  const start = properties(p)
  i = peek(p.s)
  const kind = q.kind[i] as number
  const from = start === -1 ? (q.start[i] as number) : start
  if (kind === SCALAR) return scalar(p, i, from)
  const state = indentless && kind === BLOCK_ENTRY ? INDENTLESS_SEQUENCE_ENTRY : collectionState(kind, block)
  if (state !== -1) return collection(p, state, from, state === INDENTLESS_SEQUENCE_ENTRY ? q.start[i] : q.end[i])
  propertiesOnly(p, start, kind)
}

/** A node of properties alone (an empty scalar carrying them); without properties, or before an alias, an error. */
const propertiesOnly = (p: EventState, start: number, kind: number): void => {
  if (start === -1 || kind === ALIAS) p.unexpected("expected-node", "a node was expected")
  p.scalar(p.end)
  p.start = start
  p.pop()
}

/** A collection's start event; `state` parses its entries. */
const collection = (p: EventState, state: number, start: number, end: number | undefined): void => {
  const sequence =
    state === FLOW_SEQUENCE_FIRST_ENTRY || state === BLOCK_SEQUENCE_FIRST_ENTRY || state === INDENTLESS_SEQUENCE_ENTRY
  p.kind = sequence ? SEQUENCE_START_EVENT : MAPPING_START_EVENT
  p.start = start
  p.end = end as number
  p.style = state >= FLOW_SEQUENCE_FIRST_ENTRY ? FLOW_STYLE : BLOCK_STYLE
  p.state = state
}

const alias = (p: EventState, i: number): void => {
  const q = p.s.queue
  p.set(ALIAS_EVENT, q.start[i] as number, q.end[i] as number)
  p.valueStart = q.a[i] as number
  p.valueEnd = q.b[i] as number
  take(p.s)
  p.pop()
}

const scalar = (p: EventState, i: number, start: number): void => {
  const q = p.s.queue
  p.kind = SCALAR_EVENT
  p.start = start
  p.end = q.end[i] as number
  p.style = q.style[i] as number
  p.valueText = q.value[i]
  p.valueStart = q.a[i] as number
  p.valueEnd = q.b[i] as number
  take(p.s)
  p.pop()
}
