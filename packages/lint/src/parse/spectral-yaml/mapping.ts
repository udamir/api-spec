// `readBlockMapping` of yaml-ast-parser's loader as a state machine. Each entry: an explicit `?`/`:` indicator or an
// implicit key read by a nested `composeNode` in the flow-out context (phase MAPPING_KEY), then the value read by a
// nested `composeNode` in the block-out context (phase MAPPING_VALUE). A key without a colon that is not part of a
// mapping makes the reader return true with that key as the result: that is how block scalars are read.

import { beginCollection, call, nodeOf, PHASE, SIGNAL, storeMappingPair } from "./frame.ts"
import type { Frame, Signal } from "./frame.ts"
import { isEol, isWhiteSpace, isWsOrEol, skipSeparationSpace, testDocumentSeparator } from "./scan.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

/** How an entry's key part ended. */
const STEP = { NEXT: 10, BREAK: 11, EARLY: 12 } as const
type Step = (typeof STEP)[keyof typeof STEP]

const storePending = (frame: Frame): void => {
  storeMappingPair(nodeOf(frame), frame.keyNode, null)
  frame.keyNode = null
  frame.valueNode = null
}

/** `?` or `:` followed by a space: an explicit key or value indicator. */
const indicator = (state: State, frame: Frame, following: number): void => {
  if (frame.code === 0x3f) {
    if (frame.atExplicitKey) storePending(frame)
    frame.detected = true
    frame.atExplicitKey = true
    frame.compact = true
  } else if (frame.atExplicitKey) {
    frame.atExplicitKey = false
    frame.compact = true
  } else {
    throwError(state, "incomplete explicit mapping pair; a key node is missed")
  }
  state.position += 1
  frame.code = following
}

/** The value of an entry, when it is on the key's line or indented more than the mapping. */
const valuePart = (state: State, frame: Frame): Signal | Step => {
  if (state.line === frame.line || state.lineIndent > frame.blockIndent) {
    return call(state, frame, PHASE.MAPPING_VALUE)
  }
  return tail(state, frame)
}

/** The indentation check after an entry. */
const tail = (state: State, frame: Frame): Step => {
  if (state.lineIndent > frame.blockIndent && frame.code !== 0) {
    throwError(state, "bad indentation of a mapping entry")
  } else if (state.lineIndent < frame.blockIndent) {
    return STEP.BREAK
  }
  return STEP.NEXT
}

/** The loop of entries, from `frame.code`. */
const loop = (state: State, frame: Frame): Signal => {
  while (frame.code !== 0) {
    const following = state.input.charCodeAt(state.position + 1)
    frame.line = state.line
    if ((frame.code !== 0x3f && frame.code !== 0x3a) || !isWsOrEol(following)) {
      return call(state, frame, PHASE.MAPPING_KEY)
    }
    indicator(state, frame, following)
    // still on the indicator's line: the value's `composeNode` follows
    return call(state, frame, PHASE.MAPPING_VALUE)
  }
  return end(state, frame)
}

/** `return true` in the middle of the reader: the key node is the result, the tag and anchor restored. */
const early = (state: State, frame: Frame): Step => {
  state.tag = frame.tag
  state.anchor = frame.anchor
  return STEP.EARLY
}

/** A key on the line where it started: a colon makes it a key, else the reader stops or returns early. */
const keyOnLine = (state: State, frame: Frame): Step => {
  const input = state.input
  let code = input.charCodeAt(state.position)
  while (isWhiteSpace(code)) code = input.charCodeAt(++state.position)
  frame.code = code
  if (code === 0x3a) {
    frame.code = input.charCodeAt(++state.position)
    if (!isWsOrEol(frame.code)) {
      throwError(state, "a whitespace character is expected after the key-value separator within a block mapping")
    }
    if (frame.atExplicitKey) storePending(frame)
    frame.detected = true
    frame.atExplicitKey = false
    frame.compact = false
    frame.keyNode = state.result
    return STEP.NEXT
  }
  if (state.position === state.lineStart && testDocumentSeparator(state)) return STEP.BREAK
  if (!frame.detected) return early(state, frame)
  throwError(state, "can not read an implicit mapping pair; a colon is missed")
  return STEP.NEXT
}

/** A key that ran over more than one line: an error in a mapping, the position back to the start of the line. */
const multilineKey = (state: State, frame: Frame): Step => {
  if (!frame.detected) return early(state, frame)
  throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key")
  while (state.position > 0) {
    frame.code = state.input.charCodeAt(--state.position)
    if (isEol(frame.code)) {
      state.position++
      break
    }
  }
  return STEP.NEXT
}

const end = (state: State, frame: Frame): Signal => {
  if (frame.atExplicitKey) storeMappingPair(nodeOf(frame), frame.keyNode, null)
  if (!frame.detected) return SIGNAL.NOT_READ
  state.tag = frame.tag
  state.anchor = frame.anchor
  state.kind = "mapping"
  state.result = nodeOf(frame)
  return SIGNAL.READ
}

/** Continues the loop after an entry's value or indicator. */
const continueAfter = (state: State, frame: Frame, next: Signal | Step): Signal => {
  if (next === SIGNAL.CALL) return SIGNAL.CALL
  if (next === STEP.BREAK) return end(state, frame)
  return loop(state, frame)
}

export const blockMapping = {
  /** `readBlockMapping(state, nodeIndent, flowIndent)`. */
  begin(state: State, frame: Frame): Signal {
    beginCollection(state, frame, null)
    frame.keyNode = null
    frame.valueNode = null
    frame.atExplicitKey = false
    frame.compact = false
    frame.code = state.input.charCodeAt(state.position)
    return loop(state, frame)
  },

  /** After the implicit key's `composeNode`. */
  afterKey(state: State, frame: Frame, returned: boolean): Signal {
    if (!returned) return end(state, frame)
    const step = state.line === frame.line ? keyOnLine(state, frame) : multilineKey(state, frame)
    if (step === STEP.EARLY) return SIGNAL.READ
    if (step === STEP.BREAK) return end(state, frame)
    return continueAfter(state, frame, valuePart(state, frame))
  },

  /** After the value's `composeNode`: store the pair, then the indentation check. */
  afterValue(state: State, frame: Frame, returned: boolean): Signal {
    if (returned) {
      if (frame.atExplicitKey) frame.keyNode = state.result
      else frame.valueNode = state.result
    }
    if (!frame.atExplicitKey) {
      if (frame.keyNode !== null && frame.keyNode !== undefined)
        storeMappingPair(nodeOf(frame), frame.keyNode, frame.valueNode)
      frame.keyNode = null
      frame.valueNode = null
    }
    skipSeparationSpace(state, true)
    frame.code = state.input.charCodeAt(state.position)
    return continueAfter(state, frame, tail(state, frame))
  },
}
