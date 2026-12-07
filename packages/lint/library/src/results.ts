// Results with their JSON Pointer, grouped by pointer.

import { toPointer, type LintResult } from "@api-spec/lint-core"
import type { Result } from "./types.ts"

/** The results with `pointer` added (the pointer of `path` in the result's own source). */
export const withPointers = (results: readonly LintResult[]): Result[] =>
  results.map((result) => ({ ...result, pointer: toPointer(result.path) }))

/** Results by pointer, in result order. */
export const groupByPointer = (results: readonly Result[]): Map<string, Result[]> => {
  const groups = new Map<string, Result[]>()
  for (const result of results) {
    const group = groups.get(result.pointer)
    if (group === undefined) groups.set(result.pointer, [result])
    else group.push(result)
  }
  return groups
}
