// The validation errors of a document against its schema as findings, one per offending member. The schemas describe
// most positions as alternatives (`oneOf` of a Reference Object and the object itself, or of several object forms), so
// the errors of every alternative arrive together; this keeps the errors of the alternative the value is meant as:
//
// - the aggregate errors of `oneOf`, `anyOf` and `if` are dropped (their branches' errors say what is wrong);
// - a missing `$ref` is dropped: it is the Reference Object alternative of a value written as the object itself;
// - where errors at one value come from several alternatives of one `oneOf`/`anyOf` (their schema paths differ in the
//   branch index), only the alternative with the fewest errors there is kept; where they come from one alternative and
//   the value has errors further down, the value matched another alternative's shape, so they are dropped.

import type { ValidationError } from "@api-spec/jv"
import { fromPointer, type JsonPath } from "../../../core/index.ts"

/** One offending member: unexpected, missing, or with a value the schema does not accept. */
export type Finding =
  | { readonly kind: "unexpected"; readonly path: JsonPath; readonly member: string }
  | { readonly kind: "missing"; readonly path: JsonPath; readonly member: string }
  | { readonly kind: "invalid"; readonly path: JsonPath; readonly error: ValidationError }

const AGGREGATES = new Set(["oneOf", "anyOf", "if"])

const BRANCH = /\/(?:oneOf|anyOf)\/(\d+)(?=\/)/g

/** The alternative an error belongs to: the innermost `oneOf`/`anyOf` of its schema path and the branch index. */
const branchOf = (error: ValidationError): { readonly group: string; readonly index: number } | undefined => {
  const matches = [...error.schemaPath.matchAll(BRANCH)]
  const last = matches.at(-1)
  if (last === undefined) return undefined
  return { group: error.schemaPath.slice(0, last.index), index: Number(last[1]) }
}

const isDeeper = (pointer: string, below: string): boolean => below.startsWith(`${pointer}/`)

/** The errors of the alternatives at one value that are kept. */
const keptAt = (errors: readonly ValidationError[], deeper: boolean): ValidationError[] => {
  const groups = new Map<string, Map<number, ValidationError[]>>()
  for (const error of errors) {
    const branch = branchOf(error)
    if (branch === undefined) continue
    const branches = groups.get(branch.group) ?? new Map<number, ValidationError[]>()
    groups.set(branch.group, branches)
    branches.set(branch.index, [...(branches.get(branch.index) ?? []), error])
  }
  const dropped = new Set<ValidationError>()
  for (const branches of groups.values()) {
    const ordered = [...branches.entries()].sort((a, b) => a[1].length - b[1].length || a[0] - b[0])
    const losers = ordered.length > 1 ? ordered.slice(1) : deeper ? ordered : []
    for (const [, list] of losers) for (const error of list) dropped.add(error)
  }
  return errors.filter((error) => !dropped.has(error))
}

const toFinding = (error: ValidationError): Finding => {
  const path = fromPointer(error.instancePath)
  const member = error.params["additionalProperty"] ?? error.params["missingProperty"]
  if (error.keyword === "additionalProperties" && typeof member === "string")
    return { kind: "unexpected", path: [...path, member], member }
  if (error.keyword === "required" && typeof member === "string") return { kind: "missing", path, member }
  return { kind: "invalid", path, error }
}

/** The findings of a document's validation errors, in the order of the errors. */
export const findingsOf = (errors: readonly ValidationError[]): Finding[] => {
  const relevant = errors.filter(
    (error) =>
      !AGGREGATES.has(error.keyword) && !(error.keyword === "required" && error.params["missingProperty"] === "$ref"),
  )
  const byValue = new Map<string, ValidationError[]>()
  for (const error of relevant) byValue.set(error.instancePath, [...(byValue.get(error.instancePath) ?? []), error])
  const pointers = [...byValue.keys()]
  const kept = new Set(
    [...byValue.entries()].flatMap(([pointer, list]) =>
      keptAt(
        list,
        pointers.some((other) => isDeeper(pointer, other)),
      ),
    ),
  )
  return relevant.filter((error) => kept.has(error)).map(toFinding)
}
