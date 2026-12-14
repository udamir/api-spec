// One call of `composeNode` on the explicit stack: its parameters, its locals and those of the collection reader it is
// running (yaml-ast-parser's `readBlockSequence`, `readBlockMapping`, `readFlowCollection` locals), and where it
// resumes after a nested `composeNode` returns. Frames are pooled per depth: a deep document allocates one frame per
// level once, a wide one reuses the same few.

import {
  asOffset,
  AstNode,
  endOf,
  KIND,
  newItems,
  newMap,
  newMapping,
  plusOne,
  setParent,
  startOf,
  withChildren,
} from "./node.ts"
import type { State } from "./state.ts"

/** `nodeContext` of `composeNode`. */
export const CTX = { FLOW_IN: 1, FLOW_OUT: 2, BLOCK_IN: 3, BLOCK_OUT: 4 } as const

/** Where a frame resumes. */
export const PHASE = {
  START: 0,
  SEQUENCE_ITEM: 1,
  MAPPING_KEY: 2,
  MAPPING_VALUE: 3,
  FLOW_KEY: 4,
  FLOW_VALUE: 5,
} as const

/** Which reader the frame runs. */
export const READER = { SEQUENCE: 0, MAPPING: 1, FLOW: 2 } as const

/**
 * What a step asks of the driver: run a nested `composeNode` (`CALL`, parameters in `state.call*`), the frame's
 * `composeNode` returned (`RETURN`, its value in `state.returned`), or the frame's reader finished and read a node
 * (`READ`) or not (`NOT_READ`).
 */
export const SIGNAL = { CALL: 0, RETURN: 1, READ: 2, NOT_READ: 3 } as const
export type Signal = (typeof SIGNAL)[keyof typeof SIGNAL]

export class Frame {
  phase = 0
  reader = 0
  // composeNode
  parentIndent = 0
  ctx = 0
  allowToSeek = false
  allowCompact = false
  allowBlockStyles = false
  allowBlockCollections = false
  indentStatus = 1
  atNewLine = false
  hasContent = false
  flowIndent = 0
  blockIndent = 0
  tagStart = 0
  /** `readBlockSequence` called alone (indentation status 0): no other reader follows it. */
  onlySequence = false
  /** Where the collection starts. */
  start = 0
  // the readers
  line = 0
  code = 0
  tag: string | null | undefined = null
  anchor: string | null = null
  node: AstNode | null = null
  detected = false
  keyNode: unknown = null
  valueNode: unknown = null
  atExplicitKey = false
  compact = false
  readNext = false
  terminator = 0
  isMapping = false
  isPair = false
  isExplicitPair = false

  enter(parentIndent: number, ctx: number, allowToSeek: boolean, allowCompact: boolean): void {
    this.phase = PHASE.START
    this.parentIndent = parentIndent
    this.ctx = ctx
    this.allowToSeek = allowToSeek
    this.allowCompact = allowCompact
  }

  /** Drops the references of a finished call, so a pooled frame keeps no nodes alive. */
  release(): void {
    this.node = null
    this.keyNode = null
    this.valueNode = null
  }
}

/**
 * Asks the driver for the nested `composeNode` of a phase, with the readers' arguments: a sequence item
 * `(nodeIndent, BLOCK_IN, false, true)`, an implicit mapping key `(flowIndent, FLOW_OUT, false, true)`, a mapping
 * value `(nodeIndent, BLOCK_OUT, true, allowCompact)`, a flow entry's key or value `(nodeIndent, FLOW_IN, false, true)`.
 */
export const call = (state: State, frame: Frame, phase: number): Signal => {
  frame.phase = phase
  state.callSeek = false
  state.callCompact = true
  if (phase === PHASE.SEQUENCE_ITEM) {
    state.callIndent = frame.blockIndent
    state.callContext = CTX.BLOCK_IN
  } else if (phase === PHASE.MAPPING_KEY) {
    state.callIndent = frame.flowIndent
    state.callContext = CTX.FLOW_OUT
  } else if (phase === PHASE.MAPPING_VALUE) {
    state.callIndent = frame.blockIndent
    state.callContext = CTX.BLOCK_OUT
    state.callSeek = true
    state.callCompact = frame.compact
  } else {
    state.callIndent = frame.flowIndent
    state.callContext = CTX.FLOW_IN
  }
  return SIGNAL.CALL
}

/**
 * A reader's start: `_tag`, `_anchor`, the new collection (`node`, or a block collection created on first use),
 * its anchor. yaml-ast-parser creates a block sequence and a block mapping at the start of every attempt to read
 * one, also for each scalar value it then reads instead; such a node is observable only through an anchor, so
 * without one it is created when the reader first uses it.
 */
export const beginCollection = (state: State, frame: Frame, node: AstNode | null): void => {
  frame.tag = state.tag
  frame.anchor = state.anchor
  frame.node = node
  frame.start = state.position
  frame.detected = false
  if (node !== null) node.start = state.position
  if (state.anchor !== null) {
    const anchored = nodeOf(frame)
    anchored.anchor = state.anchor
    state.anchorMap[state.anchor] = anchored
  }
}

/** The collection a frame builds, created on first use for a block sequence or mapping. */
export const nodeOf = (frame: Frame): AstNode => {
  let node = frame.node
  if (node === null) {
    node = frame.reader === READER.SEQUENCE ? newItems() : newMap()
    node.start = frame.start
    frame.node = node
  }
  return node
}

/** `storeMappingPair(state, _result, keyTag, keyNode, valueNode)`: undefined when there is no key. */
export const storeMappingPair = (map: AstNode | null, keyNode: unknown, valueNode: unknown): AstNode | undefined => {
  if (keyNode === null || keyNode === undefined) return undefined
  const result = map ?? pairMap(keyNode, valueNode)
  const mapping = newMapping(keyNode, valueNode)
  mapping.parent = result
  setParent(keyNode, mapping)
  if (valueNode !== null && valueNode !== undefined) setParent(valueNode, mapping)
  result.children.push(mapping)
  result.end = asOffset(valueNode ? endOf(valueNode) : plusOne(endOf(keyNode)))
  return result
}

/** The map of a pair in a flow sequence (`[a: b]`): it starts at the key and ends at the value. */
const pairMap = (keyNode: unknown, valueNode: unknown): AstNode => {
  if (valueNode === null || valueNode === undefined) {
    throw new TypeError(
      `Cannot read properties of ${valueNode === null ? "null" : "undefined"} (reading 'endPosition')`,
    )
  }
  return withChildren(new AstNode(KIND.MAP, asOffset(startOf(keyNode)), asOffset(endOf(valueNode)), undefined))
}
