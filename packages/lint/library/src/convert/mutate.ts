// Generated mutations for the verification (design chapter 16 §16.7.5, the PoC's `make-mutations`): at the first
// places a converted rule's path patterns match in a document, its subject (the checked member, or the matched value)
// is removed, emptied or replaced by an odd value, so assertions that pass on the document fail on a mutation and
// both configurations are compared where the rule reports.

import { isObjectLike, pathToPointer, type JsonPath, type Segment } from "@api-spec/lint-core"
import { matchPattern, parsePattern } from "@api-spec/lint-functions/assert"

/** Where a converted rule checks: its result code, its path patterns and the fields its checks read. */
export interface MutationTarget {
  /** The rule's result code. */
  readonly code: string
  /** The rule's path patterns (compact patterns of the declarative `paths`). */
  readonly patterns: readonly string[]
  /** The fields of its checks (`undefined`: the matched value itself; `@key` is not mutated). */
  readonly fields: readonly (string | undefined)[]
}

/** A mutated document: its text (JSON, which YAML parsers read too) under the original's name. */
export interface Mutation {
  readonly code: string
  readonly name: string
  readonly source: string
  readonly text: string
}

/** Places mutated per pattern, at most. */
const PLACES = 2

const REPLACEMENTS: readonly (readonly [string, unknown])[] = [
  ["remove", undefined],
  ["empty", ""],
  ["odd", "Mutated Value_1/"],
]

/** The path below a place a field names (a lodash dot path); none for `@key` and JSONPath fields. */
const fieldPath = (field: string | undefined): readonly JsonPath[] | undefined => {
  if (field === undefined) return [[]]
  if (field === "@key" || field.startsWith("$")) return undefined
  return [field.split(".")]
}

/** The data with the value at `path` (not empty) replaced (`undefined`: removed); unchanged when the path is not there. */
const replaced = (data: unknown, path: JsonPath, value: unknown): unknown => {
  const copy: unknown = structuredClone(data)
  let parent: unknown = copy
  for (const segment of path.slice(0, -1)) parent = isObjectLike(parent) ? Reflect.get(parent, segment) : undefined
  const last: Segment | undefined = path.at(-1)
  if (last === undefined || !isObjectLike(parent)) return data
  if (value === undefined) {
    if (Array.isArray(parent) && typeof last === "number") parent.splice(last, 1)
    else Reflect.deleteProperty(parent, last)
  } else Reflect.set(parent, last, value)
  return copy
}

/** The mutations at one matched place for one field of a target. */
const placeMutations = (data: unknown, source: string, code: string, path: JsonPath): Mutation[] =>
  REPLACEMENTS.map(([kind, value]): Mutation => ({
    code,
    name: `${code}: ${kind} ${pathToPointer(path)}`,
    source,
    text: JSON.stringify(replaced(data, path, value), null, 2),
  }))

/** The paths a target's subjects are at in a document: its first places, below each by each field. */
const subjectPaths = (data: unknown, target: MutationTarget): JsonPath[] => {
  const places = target.patterns.flatMap((pattern) => matchPattern(data, parsePattern(pattern), PLACES))
  const fields = target.fields.flatMap((field) => fieldPath(field) ?? [])
  // the root is not mutated (that would replace the document)
  return places.flatMap((place) => fields.map((below) => [...place.path, ...below])).filter((path) => path.length > 0)
}

/** The mutations of a document for the targets. */
export const mutationsOf = (data: unknown, source: string, targets: readonly MutationTarget[]): Mutation[] =>
  targets.flatMap((target) =>
    subjectPaths(data, target).flatMap((path) => placeMutations(data, source, target.code, path)),
  )
