// Folder `scanner/events/`: the event parser: documents, nodes, block and flow collections, fast paths, its state.
// The YAML 1.2 event parser (internal): `createParser(text)` gives an `EventState` whose `next` call produces one
// event at a time into its fields (kind, span, anchor, tag, style, value) and throws a `YamlSyntaxError` at the
// first error. States are dispatched from a byte stack, so no input nests the call stack.

import {
  blockMappingFirstKey,
  blockMappingKey,
  blockMappingTakenValue,
  blockMappingValue,
  blockSequenceEntry,
  blockSequenceFirstEntry,
  indentlessSequenceEntry,
} from "./block-collections.ts"
import { documentContent, documentEnd, documentStart, streamStart } from "./documents.ts"
import {
  BLOCK_MAPPING_FIRST_KEY,
  BLOCK_MAPPING_KEY,
  BLOCK_MAPPING_TAKEN_VALUE,
  BLOCK_MAPPING_VALUE,
  BLOCK_SEQUENCE_ENTRY,
  BLOCK_SEQUENCE_FIRST_ENTRY,
  DOCUMENT_CONTENT,
  DOCUMENT_END,
  DOCUMENT_START,
  EventState,
  FLOW_MAPPING_EMPTY_VALUE,
  FLOW_MAPPING_FIRST_KEY,
  FLOW_MAPPING_KEY,
  FLOW_MAPPING_VALUE,
  FLOW_SEQUENCE_ENTRY,
  FLOW_SEQUENCE_FIRST_ENTRY,
  FLOW_SEQUENCE_PAIR_END,
  FLOW_SEQUENCE_PAIR_KEY,
  FLOW_SEQUENCE_PAIR_VALUE,
  INDENTLESS_SEQUENCE_ENTRY,
  STREAM_START,
} from "./state.ts"
import {
  flowMappingEmptyValue,
  flowMappingFirstKey,
  flowMappingKey,
  flowMappingValue,
  flowSequenceEntry,
  flowSequenceFirstEntry,
  flowSequencePairEnd,
  flowSequencePairKey,
  flowSequencePairValue,
} from "./flow-collections.ts"
import { createScanner } from "../tokens/stream.ts"

export interface ParserOptions {
  /** Record comment spans (`comments()`). */
  readonly comments?: boolean
}

/** An event parser over `text`. */
export const createParser = (text: string, options?: ParserOptions): EventState =>
  new EventState(createScanner(text, options?.comments === true))

/** Produces the next event into `p`'s fields; its kind, or 0 after STREAM-END. */
export const nextEvent = (p: EventState): number => {
  const state = p.state
  if (state >= FLOW_SEQUENCE_FIRST_ENTRY) flowState(p, state)
  else if (state >= BLOCK_SEQUENCE_FIRST_ENTRY) blockState(p, state)
  else if (!documentState(p, state)) return 0
  return p.kind
}

/** The comment spans recorded so far (`start`, `end` pairs), when asked for. */
export const comments = (p: EventState): readonly number[] => p.s.comments ?? []

const documentState = (p: EventState, state: number): boolean => {
  switch (state) {
    case STREAM_START:
      streamStart(p)
      return true
    case DOCUMENT_START:
      documentStart(p)
      return true
    case DOCUMENT_CONTENT:
      documentContent(p)
      return true
    case DOCUMENT_END:
      documentEnd(p)
      return true
    default:
      return false
  }
}

const blockState = (p: EventState, state: number): void => {
  switch (state) {
    case BLOCK_SEQUENCE_FIRST_ENTRY:
      return blockSequenceFirstEntry(p)
    case BLOCK_SEQUENCE_ENTRY:
      return blockSequenceEntry(p)
    case INDENTLESS_SEQUENCE_ENTRY:
      return indentlessSequenceEntry(p)
    case BLOCK_MAPPING_FIRST_KEY:
      return blockMappingFirstKey(p)
    case BLOCK_MAPPING_KEY:
      return blockMappingKey(p)
    case BLOCK_MAPPING_VALUE:
      return blockMappingValue(p)
    case BLOCK_MAPPING_TAKEN_VALUE:
      return blockMappingTakenValue(p)
  }
}

const flowState = (p: EventState, state: number): void => {
  switch (state) {
    case FLOW_SEQUENCE_FIRST_ENTRY:
      return flowSequenceFirstEntry(p)
    case FLOW_SEQUENCE_ENTRY:
      return flowSequenceEntry(p, false)
    case FLOW_SEQUENCE_PAIR_KEY:
      return flowSequencePairKey(p)
    case FLOW_SEQUENCE_PAIR_VALUE:
      return flowSequencePairValue(p)
    case FLOW_SEQUENCE_PAIR_END:
      return flowSequencePairEnd(p)
    case FLOW_MAPPING_FIRST_KEY:
      return flowMappingFirstKey(p)
    case FLOW_MAPPING_KEY:
      return flowMappingKey(p, false)
    case FLOW_MAPPING_VALUE:
      return flowMappingValue(p)
    case FLOW_MAPPING_EMPTY_VALUE:
      return flowMappingEmptyValue(p)
  }
}
