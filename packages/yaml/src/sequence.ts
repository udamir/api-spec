// `readBlockSequence` of yaml-ast-parser's loader as a state machine: `- ` entries, each item read by a nested
// `composeNode` (phase SEQUENCE_ITEM resumes after it).

import { beginCollection, call, nodeOf, PHASE, SIGNAL } from "./frame.ts"
import type { Frame, Signal } from "./frame.ts"
import { setParent } from "./node.ts"
import { isWsOrEol, skipSeparationSpace } from "./scan.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

/** The loop of entries, from `frame.code` (the character at the position when the loop last read it). */
const loop = (state: State, frame: Frame): Signal => {
  const input = state.input
  let code = frame.code
  while (code !== 0) {
    if (code !== 0x2d || !isWsOrEol(input.charCodeAt(state.position + 1))) break
    frame.detected = true
    state.position++
    if (skipSeparationSpace(state, true) !== 0 && state.lineIndent <= frame.blockIndent) {
      nodeOf(frame).children.push(null)
      code = input.charCodeAt(state.position)
      continue
    }
    frame.line = state.line
    return call(state, frame, PHASE.SEQUENCE_ITEM)
  }
  return end(state, frame)
}

const end = (state: State, frame: Frame): Signal => {
  if (frame.node !== null) frame.node.end = state.position
  if (!frame.detected) return SIGNAL.NOT_READ
  const node = nodeOf(frame)
  state.tag = frame.tag
  state.anchor = frame.anchor
  state.kind = "sequence"
  state.result = node
  return SIGNAL.READ
}

export const blockSequence = {
  /** `readBlockSequence(state, nodeIndent)`; `onlySequence`: called alone for indentation status 0. */
  begin(state: State, frame: Frame, onlySequence: boolean): Signal {
    frame.onlySequence = onlySequence
    beginCollection(state, frame, null)
    frame.code = state.input.charCodeAt(state.position)
    return loop(state, frame)
  },

  /** After an item: store it, then the indentation check of the next entry. */
  afterItem(state: State, frame: Frame): Signal {
    const node = nodeOf(frame)
    const result = state.result
    if (result) {
      setParent(result, node)
      node.children.push(result)
    }
    skipSeparationSpace(state, true)
    const code = state.input.charCodeAt(state.position)
    frame.code = code
    if ((state.line === frame.line || state.lineIndent > frame.blockIndent) && code !== 0) {
      throwError(state, "bad indentation of a sequence entry")
    } else if (state.lineIndent < frame.blockIndent) {
      return end(state, frame)
    }
    return loop(state, frame)
  },
}
