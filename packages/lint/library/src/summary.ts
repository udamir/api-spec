// `summarize` and `resultsUnder` (design 02 §2.12): counts per entry by longest-prefix match of each result's pointer,
// per severity and per rule, document totals and the results outside every entry.

import { fromPointer, toPointer } from "@api-spec/lint-core"
import type { Counts, EntryMap, LintSummary, Result, SeverityCounts } from "./types.ts"

const SEVERITY_KEYS = ["error", "warn", "info", "hint"] as const

type MutableCounts = { total: number; bySeverity: Record<keyof SeverityCounts, number>; byRule: Map<string, number> }

const emptyCounts = (): MutableCounts => ({
  total: 0,
  bySeverity: { error: 0, warn: 0, info: 0, hint: 0 },
  byRule: new Map(),
})

const add = (counts: MutableCounts, result: Result): void => {
  counts.total++
  counts.bySeverity[SEVERITY_KEYS[result.severity]]++
  counts.byRule.set(result.code, (counts.byRule.get(result.code) ?? 0) + 1)
}

/** Plain counts; rule codes become own members whatever their name (`__proto__` included). */
const frozen = (counts: MutableCounts): Counts => ({
  total: counts.total,
  bySeverity: counts.bySeverity,
  byRule: Object.fromEntries(counts.byRule),
})

/** The counts of a set of results. */
export const countResults = (results: readonly Result[]): Counts => {
  const counts = emptyCounts()
  for (const result of results) add(counts, result)
  return frozen(counts)
}

/** The pointer and each of its ancestors, deepest first (`/a/b`, `/a`, ``). */
const ancestors = function* (pointer: string): Generator<string> {
  const path = fromPointer(pointer)
  for (let length = path.length; length >= 0; length--) yield toPointer(path.slice(0, length))
}

/** The counts of each entry, and pointer → the counts of the first entry that lists it. */
const indexEntries = (
  entries: EntryMap,
): { perEntry: Map<string, MutableCounts>; owners: Map<string, MutableCounts> } => {
  const perEntry = new Map<string, MutableCounts>()
  const owners = new Map<string, MutableCounts>()
  for (const [id, pointers] of Object.entries(entries)) {
    const counts = emptyCounts()
    perEntry.set(id, counts)
    for (const pointer of pointers) if (!owners.has(pointer)) owners.set(pointer, counts)
  }
  return { perEntry, owners }
}

/** The counts of the entry whose pointer is the longest prefix of `pointer`. */
const ownerOf = (pointer: string, owners: ReadonlyMap<string, MutableCounts>): MutableCounts | undefined => {
  for (const candidate of ancestors(pointer)) {
    const owner = owners.get(candidate)
    if (owner !== undefined) return owner
  }
  return undefined
}

/**
 * Counts of the results per entry (an entry is a list of pointers; each result counts for the entry with the longest
 * pointer prefix of its own, the first listed on ties), document totals, and the results outside every entry.
 */
export const summarize = (results: readonly Result[], entries: EntryMap): LintSummary => {
  const { perEntry, owners } = indexEntries(entries)
  const outside: Result[] = []
  for (const result of results) {
    const counts = ownerOf(result.pointer, owners)
    if (counts === undefined) outside.push(result)
    else add(counts, result)
  }
  return {
    document: countResults(results),
    entries: Object.fromEntries([...perEntry].map(([id, counts]) => [id, frozen(counts)])),
    outside: countResults(outside),
    outsideResults: outside,
  }
}

/** The results at or below one of the pointers. */
export const resultsUnder = (results: readonly Result[], pointers: Iterable<string>): Result[] => {
  const set = new Set(pointers)
  return results.filter((result) => [...ancestors(result.pointer)].some((pointer) => set.has(pointer)))
}
