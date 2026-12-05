// Deterministic ordering. Code-point order for identifiers; the `en` collator where Spectral sorts with `Intl`.

import { lazyCollator, type Collator } from "./collate.ts"
import type { Range } from "./types.ts"

export type { Collator }

/** Compares strings by UTF-16 code unit, independent of the locale. */
export const codePointCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Spectral sorts sources and paths with `Intl.Collator()`; fast-lint pins the locale to `en` for determinism. Equal
 * to `new Intl.Collator("en")`, which is created only for text outside printable ASCII (collate.ts).
 */
export const textCollator: Collator = lazyCollator(false)

/** Spectral sorts rule codes with a numeric collator (`new Intl.Collator("en", { numeric: true })`). */
export const numericCollator: Collator = lazyCollator(true)

export const sign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)

export const compareRanges = (a: Range, b: Range): number =>
  a.start.line - b.start.line ||
  a.start.character - b.start.character ||
  a.end.line - b.end.line ||
  a.end.character - b.end.character
