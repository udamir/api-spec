// The tree form of a declarative rule (design chapter 16 §16.4.6): `paths` (path trees per API type, nested json-crawl
// keys or compact patterns), `follow`, and the kind targets beside them. Each position runs its compiled checks on the
// node view (`view.ts`); `definedAt` reports after the walk. Positions of one rule are merged into one path tree per
// API type that runs every matching position (`mergeTrees`).

import { isPlainObject, type NodeView, type PathTree, type RuleContext, type RuleDefinition } from "@api-spec/lint-core"
import { failuresOf, passes } from "./compile.ts"
import { mergeTrees, parsePattern, patternTree } from "./patterns.ts"
import { definedFailures } from "./structure.ts"
import { AssertionDefinitionError, type Check, type RunState } from "./types.ts"
import { checkEnv } from "./view.ts"
import { CANONICAL_KINDS, FORMAT_KINDS, PATH_FAMILIES } from "./vocabulary.ts"

type DefinitionPath = readonly (string | number)[]

/** The checks a target runs: `when` filters, `then` reports; `kinds` limits a path position to nodes of those kinds. */
export interface Checks {
  readonly when: readonly Check[]
  readonly then: readonly Check[]
  readonly kinds?: readonly string[]
}

/** What compiling a rule's checks needs: ids for stateful assertions, shared by the whole rule. */
export interface CheckCompiler {
  checks(value: unknown, key: "when" | "then", path: DefinitionPath): readonly Check[]
}

const KINDS: ReadonlySet<string> = new Set<string>([...CANONICAL_KINDS, ...FORMAT_KINDS])
const FAMILIES: ReadonlySet<string> = new Set<string>(PATH_FAMILIES)
const POSITION_MEMBERS: ReadonlySet<string> = new Set(["when", "then", "kinds"])

const fail = (message: string, path: DefinitionPath): AssertionDefinitionError =>
  new AssertionDefinitionError(message, path)

/** A kind or a list of kinds (`on`, `kinds`), each known. */
export const kindList = (value: unknown, path: DefinitionPath): readonly string[] => {
  const kinds: readonly unknown[] = Array.isArray(value) ? value : [value]
  if (kinds.length === 0) throw fail(`"${String(path.at(-1))}" must name at least one kind`, path)
  return kinds.map((kind, index) => {
    if (typeof kind === "string" && KINDS.has(kind)) return kind
    throw fail(`unknown kind ${JSON.stringify(kind)}`, Array.isArray(value) ? [...path, index] : path)
  })
}

const matchesKind = (node: NodeView, kinds: readonly string[]): boolean =>
  kinds.some((kind) => node.kind === kind || node.labels.includes(kind))

/** The visitor of a target: its filters, then its checks' failures reported below the node. */
export const checksVisitor =
  (checks: Checks) =>
  (node: NodeView, ctx: RuleContext<RunState>): void => {
    if (checks.kinds !== undefined && !matchesKind(node, checks.kinds)) return
    const env = checkEnv(node, ctx)
    if (!passes(checks.when, env)) return
    for (const failure of failuresOf(checks.then, env)) ctx.report({ message: failure.message, path: failure.path })
  }

interface PositionInput {
  readonly value: unknown
  readonly path: DefinitionPath
  /** The rule's `when`/`then`, which a position without its own uses. */
  readonly inherited: Checks
  readonly compiler: CheckCompiler
}

/** A position's own checks of one key, else the rule's. */
const ownChecks = (input: PositionInput, members: Readonly<Record<string, unknown>>, key: "when" | "then") =>
  key in members ? input.compiler.checks(members[key], key, [...input.path, key]) : input.inherited[key]

const positionChecks = (input: PositionInput, members: Readonly<Record<string, unknown>>): Checks => {
  const { path } = input
  const checks = ownChecks(input, members, "then")
  if (checks.length === 0) throw fail(`a position needs "then" checks (its own or the rule's)`, path)
  const kinds = "kinds" in members ? kindList(members["kinds"], [...path, "kinds"]) : undefined
  // oxlint-disable-next-line unicorn/no-thenable -- the checks' `then`
  const result: Checks = { when: ownChecks(input, members, "when"), then: checks }
  return kinds === undefined ? result : { ...result, kinds }
}

/** A position's subtree: its checks (when it holds any) and its child patterns. */
const positionTree = (input: PositionInput): PathTree => {
  const { value, path } = input
  if (!isPlainObject(value)) throw fail("a path position must be an object", path)
  const members = Object.keys(value)
  const unknown = members.find((key) => !key.startsWith("/") && !POSITION_MEMBERS.has(key))
  if (unknown !== undefined) throw fail(`unknown member "${unknown}" of a path position`, [...path, unknown])
  const children = childTrees({ ...input, value })
  const own = members.some((key) => POSITION_MEMBERS.has(key)) || children.length === 0
  return mergeTrees(own ? [{ visit: checksVisitor(positionChecks(input, value)) }, ...children] : children)
}

/** The trees of an object's pattern keys (`"/paths/*"`: compact patterns and nested keys alike). */
const childTrees = (input: PositionInput & { readonly value: Readonly<Record<string, unknown>> }): PathTree[] =>
  Object.keys(input.value)
    .filter((key) => key.startsWith("/"))
    .map((key) => {
      const path = [...input.path, key]
      const pattern = parsePattern(key, path)
      return patternTree(pattern, positionTree({ ...input, value: input.value[key], path }))
    })

/** `paths`: a path tree per API type. */
export const pathTargets = (
  paths: unknown,
  inherited: Checks,
  compiler: CheckCompiler,
): Readonly<Record<string, PathTree>> => {
  if (!isPlainObject(paths) || Object.keys(paths).length === 0)
    throw fail(`"paths" must map API types to path positions`, ["paths"])
  const trees: Record<string, PathTree> = {}
  for (const [family, value] of Object.entries(paths)) {
    const path = ["paths", family]
    if (!FAMILIES.has(family)) throw fail(`unknown API type "${family}" (${PATH_FAMILIES.join(", ")})`, path)
    if (!isPlainObject(value) || !Object.keys(value).every((key) => key.startsWith("/")))
      throw fail(`"paths.${family}" must map path patterns to positions`, path)
    trees[family] = mergeTrees(childTrees({ value, path, inherited, compiler }))
  }
  return trees
}

/** The run's state, then the `definedAt` failures after the walk (in the path space of the visits). */
const finalize = (ctx: RuleContext<RunState>): void => {
  const root = ctx.state.root ?? ctx.bundle?.root ?? ctx.bundle?.data
  for (const failure of definedFailures(ctx.state, root)) ctx.report({ message: failure.message, at: failure.path })
}

/** What the tree form of a rule is built from. */
export interface TreeTargets {
  readonly id: string
  readonly kinds: readonly string[] | undefined
  readonly rule: Checks
  readonly paths: Readonly<Record<string, PathTree>> | undefined
  readonly follow: "written" | "resolved"
  readonly create: () => RunState
}

/** The tree rule of a declarative rule with path targets (kind targets visit every node of their kinds, as v1 rules). */
export const treeDefinition = (targets: TreeTargets): RuleDefinition<RunState> => {
  const { id, kinds, rule, paths, follow, create } = targets
  return {
    id,
    // results take the declarative rule's severity (its IR's)
    severity: "warn",
    follow,
    once: false,
    ...(kinds === undefined ? {} : { kinds, visit: checksVisitor(rule) }),
    ...(paths === undefined ? {} : { paths }),
    create,
    finalize,
  }
}
