// QueryPlan: compiles many JSONPath expressions once and matches all of them in one walk per document.

import { hasOwn, isObjectLike, type Segment } from "@api-spec/lint-core"
import { type Accept, Automaton, type State } from "./automaton.ts"
import { compileJsonPath } from "./expression.ts"
import { CONTAINERS } from "./filter-compile.ts"
import { PlusRun } from "./plus.ts"
import type { MatchHandler, PathExpression, PlusLink, RunOptions, RunStats, Step } from "./types.ts"
import { matchOutput, Walk } from "./walk.ts"
import { buildZones, type Zone, type ZoneStep, zoneCovers } from "./zones.ts"

const ALL_CONTAINERS: readonly Step[] = [{ kind: "filter", deep: true, program: CONTAINERS }]

const acceptOf = (expression: PathExpression, index: number): Accept => ({
  expression: index,
  up: expression.up,
  key: expression.key,
  finals: expression.finals,
  stringPath: expression.dialect === "fallback",
})

const readsContext = (expression: PathExpression): boolean =>
  expression.finals.some((program) => program.usesContext) ||
  expression.steps.some((step) => step.kind === "filter" && step.program.usesContext)

/** nimma's `fixed` fast path: every step a member of an object or array, looked up without walking. */
const lookUp = (root: unknown, names: readonly Segment[]): unknown[] | undefined => {
  const values = [root]
  let value = root
  for (const name of names) {
    if (!isObjectLike(value) || !hasOwn(value, name)) return undefined
    value = Reflect.get(value, name)
    values.push(value)
  }
  return values
}

interface FixedLookup {
  readonly index: number
  readonly names: readonly Segment[]
  readonly accept: Accept
}

const fixedLookup = (expression: PathExpression, index: number): FixedLookup => ({
  index,
  names: expression.steps
    .filter((step): step is Step & { kind: "member" } => step.kind === "member")
    .map((step) => step.name),
  accept: acceptOf(expression, index),
})

const runFixed = (lookup: FixedLookup, root: unknown, onMatch: MatchHandler): void => {
  const values = lookUp(root, lookup.names)
  const output =
    values === undefined ? undefined : matchOutput(lookup.accept, lookup.names, values, lookup.names.length)
  if (output !== undefined) onMatch(lookup.index, output.path, output.value, false)
}

/** Options of a plan. */
export interface PlanOptions {
  /** Evaluate every expression as jsonpath-plus does (Spectral's `then.field`) instead of as nimma. */
  readonly jsonPathPlus?: boolean
  /**
   * The expressions nimma's traversal zones are built from (default: the plan's own): Spectral's whole runner group,
   * when the plan runs only part of it (the rest is on the tree route, design chapter 16 TR-09), so the zones of the
   * expressions it runs do not change.
   */
  readonly zones?: readonly string[]
}

/** A step as the zones read it: its member names as strings, none for a wildcard or a filter. */
const zoneStep = (step: Step): ZoneStep => {
  if (step.kind === "member") return { deep: step.deep, names: [String(step.name)] }
  if (step.kind === "union") return { deep: step.deep, names: step.names.map(String) }
  return { deep: step.deep, names: undefined }
}

/** nimma's zones of a group: one plan per distinct expression. */
const zoneOf = (expressions: readonly PathExpression[]): Zone | undefined => {
  const bySource = new Map<string, PathExpression>()
  for (const expression of expressions)
    if (!bySource.has(expression.source)) bySource.set(expression.source, expression)
  return buildZones([...bySource.values()].map((expression) => expression.zone))
}

const zoneExpressions = new Map<string, PathExpression>()

const zoneExpression = (source: string): PathExpression => {
  let expression = zoneExpressions.get(source)
  if (expression === undefined) zoneExpressions.set(source, (expression = compileJsonPath(source)))
  return expression
}

/** The walked expressions of one engine: an automaton and its start state. */
class WalkGroup {
  readonly automaton = new Automaton()
  private start: State | undefined

  get rootState(): State {
    return (this.start ??= this.automaton.intern([this.automaton.root], []))
  }
}

export class QueryPlan {
  readonly expressions: readonly PathExpression[]
  /** nimma's walk, inside its traversal zones. */
  private readonly nimma = new WalkGroup()
  /** jsonpath-plus expressions: Spectral runs them separately, before nimma's walk, on the whole document. */
  private readonly fallback = new WalkGroup()
  private readonly hasFallback: boolean
  /** Expressions only jsonpath-plus' tokenizer reads, run by the port of its trace after the fallback walk. */
  private readonly plus: readonly { readonly index: number; readonly expr: PlusLink }[]
  private readonly fixed: readonly FixedLookup[]
  private readonly contextual: boolean
  private readonly zone: Zone | undefined

  /**
   * Compiles the expressions; throws `JsonPathSyntaxError` or `ExpressionSyntaxError` for an invalid one.
   * `jsonPathPlus` evaluates every expression as jsonpath-plus does (Spectral's `then.field`) instead of as nimma.
   */
  constructor(sources: readonly string[], options: PlanOptions = {}) {
    this.expressions = sources.map((source) => compileJsonPath(source, options.jsonPathPlus === true))
    const fixed: FixedLookup[] = []
    const plus: { index: number; expr: PlusLink }[] = []
    this.expressions.forEach((expression, index) => {
      const accept = acceptOf(expression, index)
      if (expression.plus !== undefined) plus.push({ index, expr: expression.plus })
      else if (expression.fixed) fixed.push(fixedLookup(expression, index))
      else if (expression.allParents) {
        this.nimma.automaton.root.accepts.push(accept)
        this.nimma.automaton.add(ALL_CONTAINERS, accept)
      } else (expression.dialect === "nimma" ? this.nimma : this.fallback).automaton.add(expression.steps, accept)
    })
    this.hasFallback = this.expressions.some(
      (expression) => expression.dialect === "fallback" && expression.plus === undefined,
    )
    this.fixed = fixed
    this.plus = plus
    this.contextual = this.expressions.some(readsContext)
    this.zone = zoneOf(options.zones === undefined ? this.expressions : options.zones.map(zoneExpression))
  }

  /** Whether nimma's walk of these expressions has traversal zones (no walked expression starts with a deep step). */
  get zoned(): boolean {
    return this.zone !== undefined
  }

  /**
   * True when nimma's traversal zones of the plan cannot cut the expression's matches (no zones, a fixed path, or a
   * walked path the zones cover, `zoneCovers`).
   */
  covers(expression: PathExpression): boolean {
    if (this.zone === undefined || expression.fixed) return true
    return zoneCovers(this.zone, expression.steps.map(zoneStep))
  }

  /** Number of automaton states built so far (they are built lazily, on first use). */
  get stateCount(): number {
    return this.nimma.automaton.stateCount + this.fallback.automaton.stateCount
  }

  /**
   * Reports every match of every expression in `root`. Fixed-path expressions are reported first, in expression
   * order, then the walk reports matches in document order (expression order at one node). A root that is not an
   * object or array matches only `$`, as in Spectral's runner. Each reported path is a fresh array.
   */
  run(root: unknown, onMatch: MatchHandler, options: RunOptions = {}): RunStats {
    if (!isObjectLike(root)) {
      this.expressions.forEach((expression, index) => {
        if (expression.source === "$") onMatch(index, [], root, false)
      })
      return { visited: 0, replayed: 0 }
    }
    for (const lookup of this.fixed) runFixed(lookup, root, onMatch)
    const stats = { visited: 0, replayed: 0 }
    const walkGroup = (group: WalkGroup, zone: Zone | undefined): void => {
      const walk = new Walk(root, onMatch, { ...options, contextual: this.contextual, zone })
      walk.visit(group.rootState, 0)
      stats.visited += walk.visited
      stats.replayed += walk.replayed
    }
    if (this.hasFallback) walkGroup(this.fallback, undefined)
    for (const { index, expr } of this.plus)
      new PlusRun(root, (path, value) => onMatch(index, path, value, false), options.circular === true).run(expr)
    walkGroup(this.nimma, this.zone)
    return stats
  }
}
