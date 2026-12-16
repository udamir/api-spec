// Possible simple keys and block indentation (YAML 1.2: implicit keys in 7.4, block collections in 8.2). A plain,
// quoted, alias or flow node may turn out to be an implicit key when a `:` follows it on the same line within 1,024
// characters; its position is saved per flow level and the KEY (and BLOCK-MAPPING-START) tokens are inserted before it
// when the `:` arrives.
//
// Live keys are ordered by flow level (a key at a deeper level was saved later, at a larger offset), so the keys
// that go stale first are the lowest ones: `keyFloor` marks the lowest level that may still hold a live key and the
// staleness check walks up from it, amortised O(1) per token even at a million flow levels.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the per-level key arrays are sized past the flow level */
import { BLOCK_END, BLOCK_MAPPING_START, KEY, VALUE } from "./queue.ts"
import { MAX_KEY } from "./state.ts"
import type { ScanState } from "./state.ts"

/** Saves a possible simple key at the current position (when one is allowed here). */
export const saveKey = (s: ScanState): void => {
  if (!s.allowSimpleKey) return
  removeKey(s)
  const level = s.flowLevel
  s.keyToken[level] = s.tokensTaken + s.queue.tail - s.queue.head
  s.keyPos[level] = s.pos
  s.keyLine[level] = s.lineStart
  s.keyRequired[level] = level === 0 && s.indent === s.pos - s.lineStart ? 1 : 0
  s.keyCompact[level] = s.compact ? 1 : 0
  if (level < s.keyFloor) s.keyFloor = level
}

/** Drops the current level's possible key; a required one (a block mapping's next key) is an error. */
export const removeKey = (s: ScanState): void => {
  const level = s.flowLevel
  if (s.keyToken[level] === -1) return
  if (s.keyRequired[level] === 1) missingColon(s, level)
  s.keyToken[level] = -1
}

const missingColon = (s: ScanState, level: number): never =>
  s.fail("missing-colon", "could not find the ':' of an implicit key", s.keyPos[level] as number)

/** Drops the keys that can no longer be keys: on an earlier line, or more than 1,024 characters back. */
export const staleKeys = (s: ScanState): void => {
  let level = s.keyFloor
  const top = s.flowLevel
  while (level <= top) {
    if (s.keyToken[level] !== -1) {
      if (s.keyLine[level] === s.lineStart && (s.keyPos[level] as number) + MAX_KEY >= s.pos) break
      if (s.keyRequired[level] === 1) missingColon(s, level)
      s.keyToken[level] = -1
    }
    level++
  }
  s.keyFloor = level
}

/** The token number of the earliest live possible key, or -1. */
export const nextKey = (s: ScanState): number => {
  if (s.keyFloor > s.flowLevel) return -1
  staleKeys(s)
  return s.keyFloor <= s.flowLevel ? (s.keyToken[s.keyFloor] as number) : -1
}

/** Opens a block collection at `column` when it is deeper than the current indentation. */
export const addIndent = (s: ScanState, column: number): boolean => {
  if (s.indent >= column) return false
  s.pushIndent(column)
  return true
}

/** Closes the block collections deeper than `column` (in block context: the callers check). */
export const unwindIndent = (s: ScanState, column: number): void => {
  while (s.indent > column) {
    s.queue.push(BLOCK_END, s.pos, s.pos)
    s.popIndent()
  }
}

/**
 * A scalar at `start` that a `:` at `colon` follows on its line is a key: when its possible key was saved at the
 * scalar itself, KEY (and BLOCK-MAPPING-START) are queued before the scalar now instead of inserted when the `:`
 * is fetched (the common case; the `:` then only adds VALUE).
 */
export const earlyKey = (s: ScanState, start: number, colon: number): void => {
  const level = s.flowLevel
  const queue = s.queue
  if (s.keyToken[level] !== s.tokensTaken + queue.tail - queue.head || s.keyPos[level] !== start) return
  if (colon - start > MAX_KEY || s.keyLine[level] !== s.lineStart) return
  if (level === 0 && addIndent(s, start - s.lineStart)) {
    if (s.keyCompact[level] === 0) s.fail("unexpected-indicator", "a block mapping cannot start here", start)
    queue.push(BLOCK_MAPPING_START, start, start)
  }
  queue.push(KEY, start, start)
  s.keyToken[level] = -1
  s.pendingValue = colon
}

/**
 * After a key's scalar in block context: the VALUE token of the `:` that `earlyKey` found, queued at once instead of
 * by the next fetch (one fetch fewer per key; `fetchValue` does the same for a pending `:`).
 */
export const keyValue = (s: ScanState): void => {
  const colon = s.pendingValue
  s.pendingValue = -1
  s.queue.push(VALUE, colon, colon + 1)
  s.pos = colon + 1
  s.allowSimpleKey = false
  s.compact = false
  s.tokensFetched++
}
