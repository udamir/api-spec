// Lowers a parsed JSONPath expression to the steps the automaton runs, applying nimma 0.2.3's rules: which shapes it
// hands to jsonpath-plus ("bailed"), `..*` compaction, modifier trimming and where its filters are evaluated.

import { errorMessage, itemAt } from "@api-spec/lint-core"
import { compileFilter } from "./filter-compile.ts"
import { member } from "./js-ops.ts"
import { sliceMatches } from "./slice.ts"
import { JsonPathSyntaxError, parseJsonPath, type Modifier, type RawNode, type RawPath } from "./jsonpath-parser.ts"
import { compilePlus } from "./plus.ts"
import type { Dialect, FilterProgram, FilterScope, PathExpression, PlusLink, SliceSpec, Step } from "./types.ts"
import { inversionPoint, zonePlanOf } from "./zones.ts"

interface BailNode {
  readonly deep: boolean
  readonly member: boolean
  readonly wildcard: boolean
}

const bailNode = (node: RawNode): BailNode => ({
  deep: node.deep,
  member: node.type === "member",
  wildcard: node.type === "wildcard",
})
const MODIFIER_NODE: BailNode = { deep: false, member: false, wildcard: false }

const flatAfterDeepMember = (nodes: readonly BailNode[], from: number): boolean => {
  let hadFlat = false
  let deepNodes = 1
  for (let i = from; i < nodes.length - 1; i++) {
    const node = itemAt(nodes, i)
    if (!node.deep) {
      hadFlat ||= node.member || node.wildcard
      continue
    }
    deepNodes++
    if (!(node.member || node.wildcard) || hadFlat) return true
  }
  const last = itemAt(nodes, nodes.length - 1)
  return last.deep ? hadFlat || last.wildcard : deepNodes > 1
}

/** nimma's `isBailable`: the shapes it refuses as unsafe, which Spectral then runs with jsonpath-plus. */
export const isBailable = (nodes: readonly BailNode[]): boolean => {
  let deep = false
  for (const [i, node] of nodes.entries()) {
    if (!node.deep) continue
    if (deep) return true
    if (node.member) return flatAfterDeepMember(nodes, i + 1)
    deep = true
  }
  return false
}

/** nimma's `Iterator.trim`: from the end, `~` resets the parent count and sets the key flag, `^` adds a parent. */
const trimModifiers = (modifiers: readonly Modifier[]): { up: number; key: boolean } => {
  let up = 0
  let key = false
  for (const modifier of modifiers.toReversed()) {
    if (modifier === "~") {
      key = true
      up = 0
    } else up++
  }
  return { up, key }
}

/** nimma's `Iterator.compact`: a deep wildcard that is not last is dropped and makes the next node deep. */
const compact = (nodes: readonly RawNode[]): RawNode[] => {
  const out: RawNode[] = []
  let deepNext = false
  for (const [i, node] of nodes.entries()) {
    if (node.type === "wildcard" && node.deep && i < nodes.length - 1) deepNext = true
    else {
      out.push(deepNext ? { ...node, deep: true } : node)
      deepNext = false
    }
  }
  return out
}

/**
 * nimma evaluates a filter on the node at its position only when it is last, inside the inverted suffix (one deep
 * node, followed by fixed steps), or before any deep node at an index above 0. Elsewhere it reads the matched node.
 */
const filterOnMatchedNode = (nodes: readonly RawNode[], index: number): boolean => {
  const inverseAt = inversionPoint(nodes)
  if ((inverseAt !== -1 && index >= inverseAt) || index === nodes.length - 1) return false
  return index === 0 || nodes.some((node, i) => node.deep && i <= index)
}

interface StepOptions {
  /** Member names compare with key types (nimma's `indexOf`; deep unions that are not last are bailed). */
  readonly exact: boolean
  /** nimma: the depth whose value gives a negative slice its length, -1 for the parent. */
  readonly lengthAt: number
  /** nimma: a deep slice, or a slice inside the inverted suffix that is not last, never matches. */
  readonly dead: boolean
}

const STANDARD: StepOptions = { exact: false, lengthAt: -1, dead: false }

const sliceRule = (dialect: Dialect, dead: boolean): SliceSpec["rule"] => {
  if (dialect === "fallback") return "standard"
  return dead ? "none" : "nimma"
}

const toStep = (node: RawNode, dialect: Dialect, { exact, lengthAt, dead }: StepOptions): Step => {
  switch (node.type) {
    case "member":
      return { kind: "member", deep: node.deep, name: node.value, exact }
    case "union":
      return { kind: "union", deep: node.deep, names: node.values }
    case "wildcard":
      return { kind: "wildcard", deep: node.deep }
    case "filter":
      return { kind: "filter", deep: node.deep, program: compileFilter(node.source, dialect) }
    case "slice": {
      const [start, end, step] = node.values
      return {
        kind: "slice",
        deep: node.deep,
        slice: { start, end, step, rule: sliceRule(dialect, dead), lengthAt },
      }
    }
  }
  /* v8 ignore next -- the switch above is exhaustive */
  throw new Error("unreachable")
}

type Lowered = Pick<PathExpression, "steps" | "finals" | "zone">

/**
 * The position nimma's iterator gives a node (it reverses the steps after the inversion point). A negative slice reads
 * the length of the value at that depth (its parent when the position is 0).
 */
const iterationPosition = (nodes: readonly RawNode[], index: number): number => {
  const inverseAt = inversionPoint(nodes)
  return inverseAt < 0 || index < inverseAt ? index : inverseAt + nodes.length - 1 - index
}

const nimmaStepOptions = (nodes: readonly RawNode[], index: number): StepOptions => {
  const node = itemAt(nodes, index)
  const deepCount = nodes.filter((other) => other.deep).length
  const last = index === nodes.length - 1
  const inverseAt = inversionPoint(nodes)
  const position = node.type === "slice" && node.values.some((value) => value < 0) ? iterationPosition(nodes, index) : 0
  return {
    exact: node.deep && deepCount > 1 && !last,
    lengthAt: position > 0 ? position : -1,
    dead: node.deep || (inverseAt >= 0 && index > inverseAt && !last),
  }
}

/**
 * A first-step slice with a negative value, followed by more steps: nimma takes the length from the parent of the
 * matched node instead of from the root. It becomes a wildcard and a check on the matched node.
 */
const sliceOnMatchedNode = (node: RawNode & { type: "slice" }): FilterProgram => {
  const [start, end, step] = node.values
  const spec: SliceSpec = { start, end, step, rule: "nimma", lengthAt: -1 }
  const run = (scope: FilterScope): boolean => {
    const index = scope.path()[0]
    return typeof index === "number" && sliceMatches(spec, index, Number(member(scope.ancestor(1), "length")))
  }
  // a misplaced check is never certified, so the tree route never asks for its resolving variant
  /* v8 ignore next 9 */
  return {
    source: `[${node.values.join(":")}]`,
    run,
    objectOnly: false,
    keyEq: undefined,
    usesContext: true,
    usesRoot: false,
    resolving: () => run,
  }
}

const misplacedCheck = (nodes: readonly RawNode[], index: number): FilterProgram | undefined => {
  const node = itemAt(nodes, index)
  if (node.type === "filter") return filterOnMatchedNode(nodes, index) ? compileFilter(node.source, "nimma") : undefined
  if (node.type !== "slice" || index > 0 || node.deep || index === nodes.length - 1) return undefined
  return node.values.some((value) => value < 0) ? sliceOnMatchedNode(node) : undefined
}

const lowerNimma = (nodes: readonly RawNode[], up: number): Lowered => {
  const compacted = compact(nodes)
  const finals: FilterProgram[] = []
  const steps = compacted.map((node, i) => {
    const check = misplacedCheck(compacted, i)
    if (check === undefined) return toStep(node, "nimma", nimmaStepOptions(compacted, i))
    finals.push(check)
    return { kind: "wildcard", deep: node.deep } satisfies Step
  })
  return { steps, finals, zone: zonePlanOf(nodes, compacted, up) }
}

const checkShape = (source: string, raw: RawPath): void => {
  const invalid = (reason: string): never => {
    throw new JsonPathSyntaxError(`Invalid JSONPath "${source}": ${reason}`)
  }
  if (raw.nodes.some((node) => node.type === "union" && node.values.length === 0)) invalid("empty member list")
  if (raw.nodes.length === 0 && raw.modifiers.length > 0) invalid("~ and ^ need a node to apply to")
}

const plusOrThrow = (source: string, error: unknown): PlusLink => {
  if (!source.startsWith("$")) throw error
  try {
    return compilePlus(source)
  } catch {
    throw error
  }
}

type Parsed = { readonly raw: RawPath; readonly strict: boolean } | { readonly plus: PlusLink }

/** nimma's grammar, else the lenient one, else jsonpath-plus' tokenizer; the error is nimma's grammar's. */
const parseEither = (source: string): Parsed => {
  try {
    return { raw: parseJsonPath(source, false), strict: true }
  } catch (error) {
    try {
      return { raw: parseJsonPath(source, true), strict: false }
    } catch {
      return { plus: plusOrThrow(source, error) }
    }
  }
}

const plusExpression = (source: string, plus: PlusLink): PathExpression => ({
  source,
  dialect: "fallback",
  steps: [],
  up: 0,
  key: false,
  fixed: false,
  allParents: false,
  finals: [],
  zone: { kind: "none" },
  plus,
})

/**
 * Parses and lowers one expression. `jsonPathPlus` forces jsonpath-plus semantics (Spectral's `then.field`).
 * Throws `JsonPathSyntaxError` or `ExpressionSyntaxError` when it is invalid.
 */
export const compileJsonPath = (source: string, jsonPathPlus = false): PathExpression => {
  const parsed = parseEither(source)
  if ("plus" in parsed) return plusExpression(source, parsed.plus)
  const { raw, strict } = parsed
  checkShape(source, raw)
  const bailed = isBailable([...raw.nodes.map(bailNode), ...raw.modifiers.map(() => MODIFIER_NODE)])
  const dialect: Dialect = strict && !bailed && !jsonPathPlus ? "nimma" : "fallback"
  const { up, key } = trimModifiers(raw.modifiers)
  const lowered: Lowered =
    dialect === "nimma"
      ? lowerNimma(raw.nodes, up)
      : { steps: raw.nodes.map((node) => toStep(node, dialect, STANDARD)), finals: [], zone: { kind: "none" } }
  const fixed =
    dialect === "nimma" && !raw.allParents && raw.nodes.every((node) => node.type === "member" && !node.deep)
  return { source, dialect, up, key, fixed, allParents: raw.allParents, ...lowered, plus: undefined }
}

/** `null` when the expression is valid in Spectral's JSONPath dialect, else the reason. */
export const validateJsonPath = (source: string): string | null => {
  try {
    compileJsonPath(source)
    return null
  } catch (error) {
    return errorMessage(error)
  }
}
