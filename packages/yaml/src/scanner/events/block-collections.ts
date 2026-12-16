// Block sequences (with indentless sequences as mapping values) and block mappings (with explicit and empty keys).

import {
  BLOCK_MAPPING_KEY,
  BLOCK_MAPPING_VALUE,
  BLOCK_SEQUENCE_ENTRY,
  INDENTLESS_SEQUENCE_ENTRY,
  MAPPING_END_EVENT,
  SEQUENCE_END_EVENT,
} from "./state.ts"
import type { EventState } from "./state.ts"
import { fastKey, fastMapping, fastValue } from "./fast-paths.ts"
import { parseNode } from "./nodes.ts"
import { take } from "../tokens/stream.ts"
import { BLOCK_END, BLOCK_ENTRY, KEY, VALUE } from "../tokens/queue.ts"

/** Whether a token of `kind` ends a block entry's node (the node is then empty). */
const endsEntry = (kind: number): boolean => kind === BLOCK_ENTRY || kind === BLOCK_END

/** The block end that closes a collection with `event`. */
const blockEnd = (p: EventState, event: number, what: string): void => {
  if (p.token() !== BLOCK_END) p.unexpected("expected-block-end", `the ${what} was expected to end here`)
  const start = p.tokenStart()
  p.set(event, start, p.takeEnd())
  p.pop()
}

/** BLOCK-SEQUENCE-START, then the first entry. */
export const blockSequenceFirstEntry = (p: EventState): void => {
  take(p.s)
  blockSequenceEntry(p)
}

export const blockSequenceEntry = (p: EventState): void => {
  if (p.token() !== BLOCK_ENTRY) return blockEnd(p, SEQUENCE_END_EVENT, "block sequence")
  const end = p.takeEnd()
  if (fastMapping(p, BLOCK_SEQUENCE_ENTRY)) return
  if (endsEntry(p.token())) {
    p.state = BLOCK_SEQUENCE_ENTRY
    p.empty(end)
    return
  }
  p.push(BLOCK_SEQUENCE_ENTRY)
  parseNode(p, true, false)
}

/** A `-` entry of a sequence at its mapping's indentation; anything else ends it. */
export const indentlessSequenceEntry = (p: EventState): void => {
  if (p.token() !== BLOCK_ENTRY) {
    const start = p.tokenStart()
    p.set(SEQUENCE_END_EVENT, start, start)
    p.pop()
    return
  }
  const end = p.takeEnd()
  if (fastMapping(p, INDENTLESS_SEQUENCE_ENTRY)) return
  const kind = p.token()
  if (endsEntry(kind) || kind === KEY || kind === VALUE) {
    p.state = INDENTLESS_SEQUENCE_ENTRY
    p.empty(end)
    return
  }
  p.push(INDENTLESS_SEQUENCE_ENTRY)
  parseNode(p, true, false)
}

/** BLOCK-MAPPING-START, then the first key. */
export const blockMappingFirstKey = (p: EventState): void => {
  take(p.s)
  blockMappingKey(p)
}

/** A key (explicit, implicit or empty) or the mapping's end. */
export const blockMappingKey = (p: EventState): void => {
  if (fastKey(p)) return
  const kind = p.token()
  if (kind === VALUE) {
    p.state = BLOCK_MAPPING_VALUE
    p.empty(p.tokenStart())
    return
  }
  if (kind !== KEY) return blockEnd(p, MAPPING_END_EVENT, "block mapping")
  mappingPart(p, BLOCK_MAPPING_VALUE)
}

/** A value, or an empty one when the next key comes. */
export const blockMappingValue = (p: EventState): void => {
  if (p.token() !== VALUE) {
    p.state = BLOCK_MAPPING_KEY
    p.empty(p.tokenStart())
    return
  }
  mappingPart(p, BLOCK_MAPPING_KEY)
}

/** The KEY or VALUE token at the head and its node (empty when none follows); `next` comes after. */
const mappingPart = (p: EventState, next: number): void => {
  const end = p.takeEnd()
  if (next === BLOCK_MAPPING_KEY && (fastValue(p, next) || fastMapping(p, next))) return
  partNode(p, end, next)
}

/** The node after a KEY or VALUE token that ends at `end`. */
const partNode = (p: EventState, end: number, next: number): void => {
  const kind = p.token()
  if (kind === KEY || kind === VALUE || kind === BLOCK_END) {
    p.state = next
    p.empty(end)
    return
  }
  p.push(next)
  parseNode(p, true, true)
}

/** The value after a `:` that `fastKey` took. */
export const blockMappingTakenValue = (p: EventState): void => {
  if (fastValue(p, BLOCK_MAPPING_KEY) || fastMapping(p, BLOCK_MAPPING_KEY)) return
  partNode(p, p.valueIndicatorEnd, BLOCK_MAPPING_KEY)
}
