// `readFlowCollection` of yaml-ast-parser's loader as a state machine: `[…]` and `{…}`, each entry's key read by a
// nested `composeNode` (phase FLOW_KEY), its value after `:` by another (phase FLOW_VALUE).

import { beginCollection, call, nodeOf, PHASE, SIGNAL, storeMappingPair } from "./frame.ts"
import type { Frame, Signal } from "./frame.ts"
import { newItems, newMap, setParent } from "./node.ts"
import { isWsOrEol, skipSeparationSpace } from "./scan.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

/** The closing bracket: the collection is the result. */
const close = (state: State, frame: Frame): Signal => {
  state.position++
  state.tag = frame.tag
  state.anchor = frame.anchor
  state.kind = frame.isMapping ? "mapping" : "sequence"
  const node = nodeOf(frame)
  state.result = node
  node.end = state.position
  return SIGNAL.READ
}

/** The start of an entry: a missing comma, an explicit `? `, then the key's `composeNode`. */
const entry = (state: State, frame: Frame, code: number): Signal => {
  if (!frame.readNext) {
    const position = state.position
    throwError(state, "missed comma between flow collection entries")
    state.position = position + 1
  }
  frame.keyNode = null
  frame.valueNode = null
  frame.isPair = false
  frame.isExplicitPair = false
  if (code === 0x3f && isWsOrEol(state.input.charCodeAt(state.position + 1))) {
    frame.isPair = true
    frame.isExplicitPair = true
    state.position++
    skipSeparationSpace(state, true)
  }
  frame.line = state.line
  return call(state, frame, PHASE.FLOW_KEY)
}

/** The loop of entries, from `frame.code`; at the end of the text an error, and nothing read. */
const loop = (state: State, frame: Frame): Signal => {
  if (frame.code === 0) {
    throwError(state, "unexpected end of the stream within a flow collection")
    return SIGNAL.NOT_READ
  }
  skipSeparationSpace(state, true)
  const code = state.input.charCodeAt(state.position)
  return code === frame.terminator ? close(state, frame) : entry(state, frame, code)
}

/** A pair in a flow sequence becomes a map of one mapping. */
const storePair = (frame: Frame, node: ReturnType<typeof nodeOf>): void => {
  const pair = storeMappingPair(null, frame.keyNode, frame.valueNode)
  if (pair === undefined) throw new TypeError("Cannot set properties of undefined (setting 'parent')")
  pair.parent = node
  node.children.push(pair)
}

/** After an entry: store it, then the comma. */
const store = (state: State, frame: Frame): Signal => {
  const node = nodeOf(frame)
  if (frame.isMapping) {
    storeMappingPair(node, frame.keyNode, frame.valueNode)
  } else if (frame.isPair) {
    storePair(frame, node)
  } else {
    if (frame.keyNode) setParent(frame.keyNode, node)
    node.children.push(frame.keyNode)
  }
  node.end = state.position + 1
  skipSeparationSpace(state, true)
  const code = state.input.charCodeAt(state.position)
  frame.readNext = code === 0x2c
  frame.code = frame.readNext ? state.input.charCodeAt(++state.position) : code
  return loop(state, frame)
}

export const flowCollection = {
  /** `readFlowCollection(state, nodeIndent)`. */
  begin(state: State, frame: Frame): Signal {
    const code = state.input.charCodeAt(state.position)
    if (code !== 0x5b && code !== 0x7b) return SIGNAL.NOT_READ
    frame.isMapping = code === 0x7b
    frame.terminator = frame.isMapping ? 0x7d : 0x5d
    beginCollection(state, frame, frame.isMapping ? newMap() : newItems())
    frame.readNext = true
    frame.code = state.input.charCodeAt(++state.position)
    return loop(state, frame)
  },

  /** After the key: a value after `:` on the key's line (or after an explicit `?`), else the entry is stored. */
  afterKey(state: State, frame: Frame): Signal {
    frame.keyNode = state.result
    skipSeparationSpace(state, true)
    const code = state.input.charCodeAt(state.position)
    if ((frame.isExplicitPair || state.line === frame.line) && code === 0x3a) {
      frame.isPair = true
      state.position++
      skipSeparationSpace(state, true)
      return call(state, frame, PHASE.FLOW_VALUE)
    }
    return store(state, frame)
  },

  afterValue(state: State, frame: Frame): Signal {
    frame.valueNode = state.result
    return store(state, frame)
  },
}
