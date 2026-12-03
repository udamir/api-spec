// Deterministic ordering. Code-point order for identifiers; the `en` collator where Spectral sorts with `Intl`.

import type { Range } from "./types.ts"

/** Compares strings by UTF-16 code unit, independent of the locale. */
export const codePointCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Spectral sorts sources and paths with `Intl.Collator()`; fast-lint pins the locale to `en` for determinism. */
export const textCollator: Intl.Collator = new Intl.Collator("en")

/** Spectral sorts rule codes with a numeric collator. */
export const numericCollator: Intl.Collator = new Intl.Collator("en", { numeric: true })

export const sign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)

export const compareRanges = (a: Range, b: Range): number =>
  a.start.line - b.start.line ||
  a.start.character - b.start.character ||
  a.end.line - b.end.line ||
  a.end.character - b.end.character
