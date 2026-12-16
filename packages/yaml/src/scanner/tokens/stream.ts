// Folder `scanner/tokens/`: the token scanner: token queue, state, simple keys, white space, properties, dispatch.
// The token stream: tokens are fetched on demand, and while a possible simple key is pending at the head of the
// queue more tokens are fetched (a `:` may still turn it into a key).

import { fetchMoreTokens } from "./dispatch.ts"
import { nextKey } from "./simple-keys.ts"
import { ScanState } from "./state.ts"
import { STREAM_START } from "./queue.ts"

/** A scanner over `text`: its queue holds STREAM-START. `comments` records comment spans. */
export const createScanner = (text: string, comments = false): ScanState => {
  const s = new ScanState(text, comments)
  if (text.charCodeAt(0) === 0xfeff) s.pos = s.lineStart = 1
  s.queue.push(STREAM_START, s.pos, s.pos)
  return s
}

/** Makes sure the head token is final; the head's queue index. */
export const peek = (s: ScanState): number => {
  if (s.ready) return s.queue.head
  while (needMoreTokens(s)) fetchMoreTokens(s)
  s.ready = true
  return s.queue.head
}

const needMoreTokens = (s: ScanState): boolean => {
  if (s.done) return false
  if (s.queue.head === s.queue.tail) return true
  return nextKey(s) === s.tokensTaken
}

/** Drops the head token (after `peek`). */
export const take = (s: ScanState): void => {
  s.queue.shift()
  s.tokensTaken++
  s.ready = false
}
