// The certified subset of Spectral's JSONPath dialect (design chapter 16 §16.6.2) and its compilation to path trees
// in json-crawl syntax, for the tree engine's Spectral route. An expression is certified when its matches do not
// depend on how nimma walks: nimma dialect, member, union, wildcard and deep steps, a filter only as the last step and
// reading `@` and `@property` only, a trailing `~`; no `^`, slices, misplaced filters, `$..` alone, jsonpath-plus
// syntax, nimma's exact (`indexOf`) member steps, names json-crawl reads as patterns, a fixed path whose names would be
// reported as written instead of as keys, and nothing the group's traversal zones could cut (`QueryPlan#covers`). Certification is
// evidence, not reasoning: the query corpus and randomized expressions compare the compiled trees with the automaton
// (`scripts/certify.ts`), and an expression class enters the subset only with zero differences there.

import { escapePathKey, type PathNode, type PathTree, type Segment } from "@api-spec/lint-core"
import type { FilterProgram, PathExpression, Step } from "./types.ts"

/** Why an expression is not certified (it stays on the fallback route). */
export type Uncertified =
  | "jsonpath-plus"
  | "parent"
  | "slice"
  | "misplaced-filter"
  | "all-parents"
  | "exact-member"
  | "filter-not-last"
  | "filter-context"
  | "pattern-name"
  | "fixed-index-name"
  | "zone"

/** A certified expression: its steps, and whether the match is the key (`~`). */
export interface Certified {
  readonly steps: readonly Step[]
  readonly key: boolean
  /** The filter of the last step, if any: it decides at the matched node (`when`). */
  readonly filter: FilterProgram | undefined
}

const INDEX = /^(?:0|[1-9]\d*)$/

/**
 * A member name json-crawl reads as a pattern (`*`, `**`, a prefix ending in `*`), or one nimma reads its own way in a
 * union (`$ref`: the differential found unions with it matching nothing).
 */
const patternName = (name: Segment): boolean => typeof name === "string" && (name.endsWith("*") || name.startsWith("$"))

const names = (step: Step): readonly Segment[] =>
  step.kind === "member" ? [step.name] : step.kind === "union" ? step.names : []

/** nimma's fixed lookup reports names as written: an index name would be a string where the walk has a number. */
const fixedIndexName = (expression: PathExpression): boolean =>
  expression.fixed &&
  expression.steps.some((step) => names(step).some((name) => typeof name === "number" || INDEX.test(name)))

const shapeReason = (expression: PathExpression): Uncertified | undefined => {
  if (expression.dialect !== "nimma" || expression.plus !== undefined) return "jsonpath-plus"
  if (expression.up > 0) return "parent"
  if (expression.allParents) return "all-parents"
  if (expression.finals.length > 0) return "misplaced-filter"
  return fixedIndexName(expression) ? "fixed-index-name" : undefined
}

/** nimma's exact (`indexOf`) member step of an index name matches indexes only, where the tree matches keys too. */
const exactIndex = (step: Step): boolean =>
  step.kind === "member" && step.exact && (typeof step.name === "number" || INDEX.test(step.name))

const stepReason = (step: Step, last: boolean): Uncertified | undefined => {
  if (step.kind === "slice") return "slice"
  if (exactIndex(step)) return "exact-member"
  if (names(step).some(patternName)) return "pattern-name"
  if (step.kind !== "filter") return undefined
  if (!last) return "filter-not-last"
  return step.program.usesContext || step.program.usesRoot ? "filter-context" : undefined
}

/**
 * Certifies an expression of a group (Spectral's runner group: the `given`s of one tree). `covered`: the group's
 * traversal zones cannot cut its matches (`QueryPlan#covers` of the plan of the whole group).
 */
export const certify = (expression: PathExpression, covered: boolean): Certified | Uncertified => {
  const reason = shapeReason(expression)
  if (reason !== undefined) return reason
  const { steps } = expression
  for (const [i, step] of steps.entries()) {
    const found = stepReason(step, i === steps.length - 1)
    if (found !== undefined) return found
  }
  if (!covered) return "zone"
  const last = steps.at(-1)
  return { steps, key: expression.key, filter: last?.kind === "filter" ? last.program : undefined }
}

/** The path-tree keys of a step (its node is reached under each). */
const keysOf = (step: Step): readonly `/${string}`[] => {
  if (step.kind === "wildcard" || step.kind === "filter") return ["/*"]
  // a name is an escaped key segment: `~`, `/` and `*` in names read as themselves, never as patterns
  return names(step).map((name): `/${string}` => `/${escapePathKey(String(name))}`)
}

/** One level of a path tree: the step's keys to `below`, and `"/**"` to the same for a deep step. */
const level = (step: Step, below: PathTree): PathTree => {
  const tree: Record<`/${string}`, PathTree> = {}
  for (const key of keysOf(step)) tree[key] = below
  if (step.deep) tree["/**"] = { ...tree }
  return tree
}

/**
 * The path tree of a certified expression: `leaf` (its visitor and filter) at the matched node. A deep step `..x`
 * is `{ "/x": …, "/**": { "/x": … } }`: the member at any depth below.
 */
export const pathTreeOf = (certified: Certified, leaf: PathNode): PathTree => {
  let tree: PathTree = { ...leaf }
  for (const step of certified.steps.toReversed()) tree = level(step, tree)
  return tree
}
