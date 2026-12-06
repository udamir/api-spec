// `composeNode` of yaml-ast-parser's loader without recursion. yaml-ast-parser descends through `composeNode` →
// `readBlockSequence` / `readBlockMapping` / `readFlowCollection` → `composeNode`, one JavaScript stack frame per
// level. Here each call of `composeNode` is a `Frame` on an explicit stack (pooled per depth), and each reader is a
// state machine whose phases resume where the original's loop called `composeNode`; every side effect (state
// fields, anchors, errors, positions) happens in the original's order.

import { flowCollection } from "./flow.ts"
import { CTX, Frame, PHASE, READER, SIGNAL } from "./frame.ts"
import type { Signal } from "./frame.ts"
import { blockMapping } from "./mapping.ts"
import { setAnchor } from "./node.ts"
import { readAlias, readAnchorProperty, readTagProperty } from "./properties.ts"
import { readBlockScalar } from "./block.ts"
import { readPlainScalar } from "./plain.ts"
import { readDoubleQuotedScalar, readSingleQuotedScalar } from "./quoted.ts"
import { skipSeparationSpace } from "./scan.ts"
import { blockSequence } from "./sequence.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"
import { applyTag } from "./tags.ts"

/** 1, 0 or -1: the line's indentation against the parent's. */
const indentStatusOf = (state: State, parentIndent: number): number =>
  state.lineIndent > parentIndent ? 1 : state.lineIndent === parentIndent ? 0 : -1

/** Tags and anchors before the node, each followed by separation space. */
const readProperties = (state: State, frame: Frame): void => {
  while (readTagProperty(state) || readAnchorProperty(state)) {
    if (skipSeparationSpace(state, true) !== 0) {
      frame.atNewLine = true
      frame.allowBlockCollections = frame.allowBlockStyles
      frame.indentStatus = indentStatusOf(state, frame.parentIndent)
    } else {
      frame.allowBlockCollections = false
    }
  }
}

/** The start of `composeNode`: the state reset, separation space (with `allowToSeek`), the properties. */
const composeProlog = (state: State, frame: Frame): void => {
  state.tag = null
  state.anchor = null
  state.kind = null
  state.result = null
  const block = frame.ctx === CTX.BLOCK_OUT || frame.ctx === CTX.BLOCK_IN
  frame.allowBlockStyles = block
  frame.allowBlockCollections = block
  frame.indentStatus = 1
  frame.atNewLine = false
  frame.hasContent = false
  if (frame.allowToSeek && skipSeparationSpace(state, true) !== 0) {
    frame.atNewLine = true
    frame.indentStatus = indentStatusOf(state, frame.parentIndent)
  }
  frame.tagStart = state.position
  if (frame.indentStatus === 1) readProperties(state, frame)
  if (frame.allowBlockCollections) frame.allowBlockCollections = frame.atNewLine || frame.allowCompact
}

/** `composeNode` up to the first reader it tries. */
const composeStart = (state: State, frame: Frame): Signal => {
  composeProlog(state, frame)
  if (frame.indentStatus !== 1 && frame.ctx !== CTX.BLOCK_OUT) return finish(state, frame)
  const flow = frame.ctx === CTX.FLOW_IN || frame.ctx === CTX.FLOW_OUT
  frame.flowIndent = flow ? frame.parentIndent : frame.parentIndent + 1
  frame.blockIndent = state.position - state.lineStart
  if (frame.indentStatus === 1) {
    return frame.allowBlockCollections ? beginSequence(state, frame, false) : beginFlow(state, frame)
  }
  if (frame.indentStatus === 0 && frame.allowBlockCollections) return beginSequence(state, frame, true)
  return finish(state, frame)
}

const beginSequence = (state: State, frame: Frame, onlySequence: boolean): Signal => {
  frame.reader = READER.SEQUENCE
  return blockSequence.begin(state, frame, onlySequence)
}

const beginFlow = (state: State, frame: Frame): Signal => {
  frame.reader = READER.FLOW
  return flowCollection.begin(state, frame)
}

const beginMapping = (state: State, frame: Frame): Signal => {
  frame.reader = READER.MAPPING
  return blockMapping.begin(state, frame)
}

/**
 * What follows a reader that finished: `readBlockSequence` → `readBlockMapping` (unless called alone) →
 * `readFlowCollection` → the scalar readers, the first that reads a node ending the chain.
 */
const afterReader = (state: State, frame: Frame, read: boolean): Signal => {
  if (read) {
    frame.hasContent = true
    return finish(state, frame)
  }
  if (frame.reader === READER.SEQUENCE) return frame.onlySequence ? finish(state, frame) : beginMapping(state, frame)
  if (frame.reader === READER.MAPPING) return beginFlow(state, frame)
  readScalar(state, frame)
  return finish(state, frame)
}

/** Runs the frame's continuations until it calls a nested `composeNode` or returns. */
const settle = (state: State, frame: Frame, signal: Signal): Signal => {
  while (signal === SIGNAL.READ || signal === SIGNAL.NOT_READ)
    signal = afterReader(state, frame, signal === SIGNAL.READ)
  return signal
}

/** A block or quoted scalar (block scalars only in a block context). */
const readStyledScalar = (state: State, frame: Frame): boolean =>
  (frame.allowBlockStyles && readBlockScalar(state, frame.flowIndent)) ||
  readSingleQuotedScalar(state) === true ||
  readDoubleQuotedScalar(state) === true

/** An alias, or a plain scalar (tag `?`, resolved implicitly). */
const readAliasOrPlain = (state: State, frame: Frame): void => {
  if (readAlias(state)) {
    frame.hasContent = true
    if (state.tag !== null || state.anchor !== null) throwError(state, "alias node should not have any properties")
  } else if (readPlainScalar(state, frame.flowIndent, frame.ctx === CTX.FLOW_IN)) {
    frame.hasContent = true
    if (state.tag === null) state.tag = "?"
  }
}

/** The scalar readers, then the anchor on what they read. */
const readScalar = (state: State, frame: Frame): void => {
  if (readStyledScalar(state, frame)) frame.hasContent = true
  else readAliasOrPlain(state, frame)
  if (state.anchor !== null) {
    state.anchorMap[state.anchor] = state.result
    setAnchor(state.result, state.anchor)
  }
}

/** The end of `composeNode`: the tag, then whether a node (or a property) was read. */
const finish = (state: State, frame: Frame): Signal => {
  applyTag(state, frame.tagStart)
  state.returned = state.tag !== null || state.anchor !== null || frame.hasContent
  return SIGNAL.RETURN
}

const step = (state: State, frame: Frame, returned: boolean): Signal => {
  switch (frame.phase) {
    case PHASE.SEQUENCE_ITEM:
      return blockSequence.afterItem(state, frame)
    case PHASE.MAPPING_KEY:
      return blockMapping.afterKey(state, frame, returned)
    case PHASE.MAPPING_VALUE:
      return blockMapping.afterValue(state, frame, returned)
    case PHASE.FLOW_KEY:
      return flowCollection.afterKey(state, frame)
    case PHASE.FLOW_VALUE:
      return flowCollection.afterValue(state, frame)
    default:
      return composeStart(state, frame)
  }
}

const resume = (state: State, frame: Frame, returned: boolean): Signal =>
  settle(state, frame, step(state, frame, returned))

/**
 * `composeNode(state, parentIndent, nodeContext, allowToSeek, allowCompact)`: the node at the position into
 * `state.result`; true when a node or a property was read.
 */
export const composeNode = (state: State, parentIndent: number, context: number, allowCompact: boolean): boolean => {
  const stack: Frame[] = []
  let frame = new Frame()
  frame.enter(parentIndent, context, false, allowCompact)
  let returned = false
  for (;;) {
    if (resume(state, frame, returned) === SIGNAL.CALL) {
      stack.push(frame)
      frame = pool.pop() ?? new Frame()
      frame.enter(state.callIndent, state.callContext, state.callSeek, state.callCompact)
      returned = false
      continue
    }
    returned = state.returned
    frame.release()
    if (pool.length < POOL_SIZE) pool.push(frame)
    const parent = stack.pop()
    if (parent === undefined) return returned
    frame = parent
  }
}

/**
 * Frames of finished calls, reused across calls and documents (parsing is synchronous, and a released frame holds
 * no node); a deep document's frames beyond this many are left to the collector.
 */
const pool: Frame[] = []
const POOL_SIZE = 1024
