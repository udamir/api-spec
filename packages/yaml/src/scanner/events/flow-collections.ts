// Flow sequences (with single-pair mappings: `[a: b]`, `[? a : b]`, `[: b]`) and flow mappings (with keys without
// values and empty keys).

import {
  FLOW_MAPPING_EMPTY_VALUE,
  FLOW_MAPPING_KEY,
  FLOW_MAPPING_VALUE,
  FLOW_SEQUENCE_ENTRY,
  FLOW_SEQUENCE_PAIR_END,
  FLOW_SEQUENCE_PAIR_KEY,
  FLOW_SEQUENCE_PAIR_VALUE,
  FLOW_STYLE,
  MAPPING_END_EVENT,
  MAPPING_START_EVENT,
  SEQUENCE_END_EVENT,
} from "./state.ts"
import type { EventState } from "./state.ts"
import { parseNode } from "./nodes.ts"
import { take } from "../tokens/stream.ts"
import { FLOW_ENTRY, FLOW_MAPPING_END, FLOW_SEQUENCE_END, KEY, VALUE } from "../tokens/queue.ts"

/** The `,` before an entry that is not the first; the head token after it. */
const separator = (p: EventState, first: boolean, close: string): number => {
  if (first) return p.token()
  if (p.token() !== FLOW_ENTRY) p.unexpected("expected-flow-separator", `',' or '${close}' was expected`)
  take(p.s)
  return p.token()
}

/** The collection's end token, as `event`. */
const close = (p: EventState, event: number): void => {
  const start = p.tokenStart()
  p.set(event, start, p.takeEnd())
  p.pop()
}

/** The node after a KEY or VALUE token taken at `end`; empty when one of `stops` follows. */
const part = (p: EventState, end: number, next: number, closing: number): void => {
  const kind = p.token()
  if (kind === VALUE || kind === FLOW_ENTRY || kind === closing) {
    p.state = next
    p.empty(end)
    return
  }
  p.push(next)
  parseNode(p, false, false)
}

export const flowSequenceFirstEntry = (p: EventState): void => {
  take(p.s)
  flowSequenceEntry(p, true)
}

export const flowSequenceEntry = (p: EventState, first: boolean): void => {
  let kind = p.token()
  if (kind !== FLOW_SEQUENCE_END) kind = separator(p, first, "]")
  if (kind === FLOW_SEQUENCE_END) return close(p, SEQUENCE_END_EVENT)
  if (kind === KEY || kind === VALUE) {
    const start = p.tokenStart()
    p.set(MAPPING_START_EVENT, start, start)
    p.style = FLOW_STYLE
    p.state = FLOW_SEQUENCE_PAIR_KEY
    return
  }
  p.push(FLOW_SEQUENCE_ENTRY)
  parseNode(p, false, false)
}

/** A single-pair mapping's key. */
export const flowSequencePairKey = (p: EventState): void => {
  if (p.token() === VALUE) {
    p.state = FLOW_SEQUENCE_PAIR_VALUE
    p.empty(p.tokenStart())
    return
  }
  part(p, p.takeEnd(), FLOW_SEQUENCE_PAIR_VALUE, FLOW_SEQUENCE_END)
}

/** A single-pair mapping's value. */
export const flowSequencePairValue = (p: EventState): void => {
  if (p.token() !== VALUE) {
    p.state = FLOW_SEQUENCE_PAIR_END
    p.empty(p.tokenStart())
    return
  }
  const end = p.takeEnd()
  const kind = p.token()
  if (kind === FLOW_ENTRY || kind === FLOW_SEQUENCE_END) {
    p.state = FLOW_SEQUENCE_PAIR_END
    p.empty(end)
    return
  }
  p.push(FLOW_SEQUENCE_PAIR_END)
  parseNode(p, false, false)
}

/** A single-pair mapping's end (no token). */
export const flowSequencePairEnd = (p: EventState): void => {
  const start = p.tokenStart()
  p.set(MAPPING_END_EVENT, start, start)
  p.state = FLOW_SEQUENCE_ENTRY
}

export const flowMappingFirstKey = (p: EventState): void => {
  take(p.s)
  flowMappingKey(p, true)
}

export const flowMappingKey = (p: EventState, first: boolean): void => {
  let kind = p.token()
  if (kind !== FLOW_MAPPING_END) kind = separator(p, first, "}")
  if (kind === FLOW_MAPPING_END) return close(p, MAPPING_END_EVENT)
  if (kind === KEY) return part(p, p.takeEnd(), FLOW_MAPPING_VALUE, FLOW_MAPPING_END)
  if (kind === VALUE) {
    p.state = FLOW_MAPPING_VALUE
    p.empty(p.tokenStart())
    return
  }
  p.push(FLOW_MAPPING_EMPTY_VALUE)
  parseNode(p, false, false)
}

export const flowMappingValue = (p: EventState): void => {
  if (p.token() !== VALUE) {
    p.state = FLOW_MAPPING_KEY
    p.empty(p.tokenStart())
    return
  }
  const end = p.takeEnd()
  const kind = p.token()
  if (kind === FLOW_ENTRY || kind === FLOW_MAPPING_END) {
    p.state = FLOW_MAPPING_KEY
    p.empty(end)
    return
  }
  p.push(FLOW_MAPPING_KEY)
  parseNode(p, false, false)
}

/** After a flow mapping key without a KEY token: a `:` on a later line (YAML 1.2 allows it), or an empty value. */
export const flowMappingEmptyValue = (p: EventState): void => {
  if (p.token() === VALUE) return flowMappingValue(p)
  p.state = FLOW_MAPPING_KEY
  p.empty(p.tokenStart())
}
