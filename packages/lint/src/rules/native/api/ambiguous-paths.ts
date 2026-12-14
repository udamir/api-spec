// The check of `no-ambiguous-paths` (productized from the design 13 PoC; its port is `./tree/paths.ts`'): two path keys
// with the same number of segments and path variables that every request could match both of, segment by segment (a
// variable matches any segment). Reported at the later key, with the first key before it that it is ambiguous with.
// Redocly's behaviour under both profiles (chapter 15: `behaviour: redocly`). Redocly 2.87.0
// `rules/oas3/no-ambiguous-paths.ts` (MIT, see NOTICE).
//
// Redocly compares every key with every key before it (6,000 paths: 18 million comparisons). Here keys are grouped by
// segment count and variable count, as Redocly groups them, and within a group by the positions of their variables
// (the mask). Two keys are ambiguous when they hold the same literals outside the variables of both: for each mask
// seen in the group, the key's literals outside the union of the two masks are looked up in an index of the earlier
// keys of that mask, built once per union. A key without variables is never ambiguous (its partner would be the same
// string, and keys are unique). The algorithm comes from `@api-spec/cli`'s engine stage, which ran it as a Redocly
// plugin rule.

import { quote } from "../messages.ts"
import { isRedocly, keysOf } from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"

/** Redocly's variable test, per segment. */
const VARIABLE = /^{.+?}$/

interface ParsedPath {
  /** Position in key order. */
  readonly index: number
  readonly path: string
  readonly segments: readonly string[]
  /** The positions of the variables. */
  readonly variables: readonly number[]
}

/** The earlier keys of one variable mask in a group, and their literal indexes by the union with another mask. */
interface MaskEntry {
  readonly variables: readonly number[]
  readonly paths: ParsedPath[]
  /** Union mask → the positions it covers and, by the literals outside them, the first key. */
  readonly indexes: Map<string, LiteralIndex>
}

interface LiteralIndex {
  readonly covered: ReadonlySet<number>
  readonly first: Map<string, ParsedPath>
}

const parse = (path: string, index: number): ParsedPath => {
  const segments = path.split("/")
  const variables: number[] = []
  segments.forEach((segment, position) => {
    if (VARIABLE.test(segment)) variables.push(position)
  })
  return { index, path, segments, variables }
}

/** The literals outside the covered positions (a segment holds no `/`, so the joined key is unambiguous). */
const literalKey = (parsed: ParsedPath, covered: ReadonlySet<number>): string =>
  parsed.segments.filter((_, position) => !covered.has(position)).join("/")

const remember = (index: LiteralIndex, parsed: ParsedPath): void => {
  const key = literalKey(parsed, index.covered)
  if (!index.first.has(key)) index.first.set(key, parsed)
}

/** The first key of `entry` that holds the literals of `parsed` outside the variables of both. */
const firstIn = (entry: MaskEntry, parsed: ParsedPath): ParsedPath | undefined => {
  const covered = new Set([...parsed.variables, ...entry.variables])
  const unionKey = [...covered].sort((a, b) => a - b).join(",")
  let index = entry.indexes.get(unionKey)
  if (index === undefined) {
    index = { covered, first: new Map() }
    for (const seen of entry.paths) remember(index, seen)
    entry.indexes.set(unionKey, index)
  }
  return index.first.get(literalKey(parsed, index.covered))
}

const add = (entry: MaskEntry, parsed: ParsedPath): void => {
  entry.paths.push(parsed)
  for (const index of entry.indexes.values()) remember(index, parsed)
}

/** The earliest key before `parsed` in its group that it is ambiguous with. */
const earliest = (group: ReadonlyMap<string, MaskEntry>, parsed: ParsedPath): ParsedPath | undefined => {
  let best: ParsedPath | undefined
  for (const entry of group.values()) {
    const found = firstIn(entry, parsed)
    if (found !== undefined && (best === undefined || found.index < best.index)) best = found
  }
  return best
}

/** A key that is ambiguous with an earlier one. */
export interface AmbiguousPath {
  readonly path: string
  /** The first key before it that it is ambiguous with. */
  readonly earlier: string
}

/** Every key ambiguous with a key before it, with the first such key; in key order. */
export const findAmbiguousPaths = (paths: readonly string[]): AmbiguousPath[] => {
  const groups = new Map<string, Map<string, MaskEntry>>()
  const found: AmbiguousPath[] = []
  paths.forEach((path, position) => {
    const parsed = parse(path, position)
    if (parsed.variables.length === 0) return
    // Redocly's grouping: segment count and variable count
    const groupKey = `${String(parsed.segments.length)}:${String(parsed.variables.length)}`
    const group = groups.get(groupKey) ?? new Map<string, MaskEntry>()
    groups.set(groupKey, group)
    const earlier = earliest(group, parsed)
    if (earlier !== undefined) found.push({ path, earlier: earlier.path })
    const mask = parsed.variables.join(",")
    const entry = group.get(mask) ?? { variables: parsed.variables, paths: [], indexes: new Map() }
    group.set(mask, entry)
    add(entry, parsed)
  })
  return found
}

const message = (request: NativeRuleRequest, other: string, key: string): string =>
  isRedocly(request)
    ? `Paths should resolve unambiguously. Found two ambiguous paths: \`${other}\` and \`${key}\`.`
    : `Path ${quote(key)} is ambiguous with path ${quote(other)}`

/** The keys of a `paths` object ambiguous with an earlier one. */
export const ambiguousPaths = (
  request: NativeRuleRequest,
  paths: unknown,
  report: (key: string, message: string) => void,
): void => {
  for (const { path, earlier } of findAmbiguousPaths(keysOf(paths))) report(path, message(request, earlier, path))
}
