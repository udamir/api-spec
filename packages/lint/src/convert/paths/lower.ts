// A JSONPath `given` lowered to a path pattern of `aspec-lint.yaml` (`/paths/*/{get,put}/responses`): the root `$`,
// member names (escaped as path-pattern names are), `*`, `..` (`**`, any number of steps), unions of names (`{a,b}`), a
// filter on the last step (`*` with `when` checks), and `~` at the end (the lint target is the member's key). Parent
// selectors, slices, script expressions, filters before the last step and type selectors fail with the reason.

import { escapePathKey } from "../../core/index.ts"
import { pathSegments } from "../mapping/jsonpath.ts"
import { lowerFilter, type Check } from "./filter.ts"

/** A lowered expression: the pattern, the checks the matched node must pass, and whether keys are the lint target. */
export interface LoweredPath {
  readonly pattern: string
  readonly when: readonly Check[]
  readonly keys: boolean
}

export type PathLowering = { readonly path: LoweredPath } | { readonly failure: string }

const SLICE = /^-?\d*:-?\d*(?::-?\d+)?$/

/** One name as a pattern alternative; undefined for a name a pattern cannot hold. */
const nameOf = (name: string): string | undefined =>
  name === "" || name.includes(",") || (name.startsWith("{") && name.endsWith("}")) ? undefined : escapePathKey(name)

/** The names of a union segment (`get,put`, or quoted names the library leaves joined by `','`). */
const unionNames = (segment: string): string[] => segment.split(/['"]?\s*,\s*['"]?/)

/** A member or union segment as a pattern segment; a string failure when it cannot be one. */
const nameSegment = (segment: string): string | { readonly failure: string } => {
  if (segment.startsWith("@")) return { failure: `the type selector "${segment}"` }
  if (!segment.includes(",")) return nameOf(segment) ?? { failure: `the member name "${segment}"` }
  const names = unionNames(segment).map(nameOf)
  if (names.some((name) => name === undefined)) return { failure: `the union "[${segment}]"` }
  return `{${names.join(",")}}`
}

const fail = (expression: string, reason: string): PathLowering => ({
  failure: `"${expression}" uses ${reason}`,
})

/** What lowering has collected so far. */
interface State {
  readonly out: string[]
  when: readonly Check[]
  keys: boolean
}

/** Lowers a filter segment into the state; a failure text when it does not lower. */
const filterStep = (state: State, segment: string): string | undefined => {
  const lowered = lowerFilter(segment.slice(2, -1))
  if ("failure" in lowered) return lowered.failure
  state.out.push("*")
  state.when = lowered.checks
  return undefined
}

type StepFailure = { readonly reason: string } | { readonly message: string }

/** Lowers one segment into the state; a failure (a reason, or a full message) when it does not lower. */
const step = (state: State, segment: string, last: boolean): StepFailure | undefined => {
  if (state.keys || (segment === "~" && !last)) return { reason: `"~" before the last step` }
  if (state.when.length > 0 && segment !== "~") return { reason: "a filter before the last step" }
  if (segment === "~") state.keys = true
  else if (segment === "..") {
    if (state.out.at(-1) !== "**") state.out.push("**")
  } else if (segment === "*") state.out.push("*")
  else return selectorStep(state, segment)
  return undefined
}

/** A parent, filter, script, slice or name segment. */
const selectorStep = (state: State, segment: string): StepFailure | undefined => {
  if (segment === "^") return { reason: `the parent selector "^"` }
  if (segment.startsWith("?(") && segment.endsWith(")")) {
    const failure = filterStep(state, segment)
    return failure === undefined ? undefined : { message: failure }
  }
  return otherStep(state, segment)
}

/** A script, slice or name segment. */
const otherStep = (state: State, segment: string): { reason: string } | undefined => {
  if (segment.startsWith("?(")) return { reason: `the unclosed filter "${segment}"` }
  if (segment.startsWith("(")) return { reason: `the script expression "${segment}"` }
  if (SLICE.test(segment)) return { reason: `the slice "[${segment}]"` }
  const name = nameSegment(segment)
  if (typeof name !== "string") return { reason: name.failure }
  state.out.push(name)
  return undefined
}

/** Lowers one expression (already free of aliases). */
export const lowerPath = (expression: string): PathLowering => {
  const segments = pathSegments(expression)
  if (segments[0] !== "$") return { failure: `"${expression}" does not start at the root "$"` }
  const state: State = { out: [], when: [], keys: false }
  const rest = segments.slice(1)
  for (const [index, segment] of rest.entries()) {
    const failure = step(state, segment, index === rest.length - 1)
    if (failure !== undefined)
      return "reason" in failure ? fail(expression, failure.reason) : { failure: `"${expression}": ${failure.message}` }
  }
  return { path: { pattern: `/${state.out.join("/")}`, when: state.when, keys: state.keys } }
}
