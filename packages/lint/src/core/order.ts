// Deterministic ordering: code-point order for results and identifiers; the `en` collation for the order of lint targets.

import { lazyCollator, type Collator } from "./collate.ts"
import type { Range } from "./types.ts"

export type { Collator }

/** Compares strings by UTF-16 code unit, independent of the locale. */
export const codePointCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The `en` collation (the locale pinned for determinism), for the order of file targets. Equal to
 * `new Intl.Collator("en")`, which is created only for text outside printable ASCII (collate.ts).
 */
export const textCollator: Collator = lazyCollator()

export const sign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)

export const compareRanges = (a: Range, b: Range): number =>
  a.start.line - b.start.line ||
  a.start.character - b.start.character ||
  a.end.line - b.end.line ||
  a.end.character - b.end.character
