// The frame of the native ports of Spectral's rules that read the resolved tree: a rule runs once per document (on the
// `Api` node), finds its places with `resolved.ts` and reports at bundle paths. Results are Spectral's (same places,
// closest existing node for a missing member) with fast-lint's wording; a message that names the reported value or
// key keeps Spectral's placeholders (`#{{print("value")}}`, `{{property}}`), which the engine fills from the place the
// result maps to, exactly as for the Spectral rule.

import {
  AspecLintError,
  defineRule,
  getProp,
  isObjectLike,
  type Format,
  type FormatFamily,
  type JsonPath,
  type NativeRule,
  type NativeRuleContext,
  type PathTree,
  type RuleContext,
  type RuleDefinition,
  type Segment,
  type Visitor,
} from "@aspec/lint-core"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { member, rootPlace, type Place } from "./resolved.ts"

/** What a check gets for one document. */
export interface Run {
  /** The bundle (the data the model was built on). */
  readonly root: unknown
  /** The document's place in the resolved tree (the root, followed when it is a reference). */
  readonly document: Place
  /** The entry document as written. */
  readonly entry: unknown
  /** Reports a message at a bundle path. */
  report(path: JsonPath, message: string): void
}

export type Check = (run: Run) => void

/** A step of a Spectral `given` as a member chain: a member name, one of several (`[a,b]`), any (`*`), any depth (`**`). */
export type Step = string | readonly string[]

/**
 * A position of the rule's `given` on Spectral's resolved tree, and the check of each place there (with the place's
 * key in its resolved parent); `when` limits it to some documents (an AsyncAPI major version).
 */
export interface Position {
  readonly steps: readonly Step[]
  readonly check: (run: Run, place: Place, key: Segment | undefined) => void
  readonly when?: (run: Run) => boolean
}

export interface RuleSpec {
  readonly name: string
  readonly families: readonly FormatFamily[]
  /** The formats the rule runs on (Spectral's rules' own: `Arazzo 1.0.x`, `AsyncAPI 2.4.x` … `2.6.x`). */
  readonly formats: readonly Format[]
  readonly options?: Readonly<Record<string, unknown>>
  /** The check on the whole document (the model engine's; on the tree engine too where there are no positions). */
  readonly check: Check
  /**
   * The positions of the rule's `given` (stage T3): on the tree engine the rule is a `follow: "resolved"` path rule
   * that checks each place where the walk of Spectral's resolved tree meets them; without, it checks the document
   * after the walk.
   */
  readonly positions?: readonly Position[]
}

const runOf = (context: NativeRuleContext): Run => {
  const entry = context.document.data
  const root = context.root ?? entry
  return {
    root,
    document: rootPlace(root),
    // without a document as written, the bundle is the entry
    entry: entry ?? root,
    report: (path, message) => {
      context.report({ message, path })
    },
  }
}

/** The run of a tree rule on the walk of the bundle (built once per document, on the first place). */
const treeRunOf = (ctx: RuleContext<PortState>): Run => {
  if (ctx.state.run !== undefined) return ctx.state.run
  const bundle = ctx.bundle
  if (bundle === undefined) throw new AspecLintError("internal", "The ports of Spectral's rules walk the bundle")
  const root = bundle.root ?? bundle.data
  const run: Run = {
    root,
    document: rootPlace(root),
    entry: bundle.data ?? root,
    report: (path, message) => {
      ctx.report({ message, at: path })
    },
  }
  ctx.state.run = run
  return run
}

interface PortState {
  run: Run | undefined
}

type Tree = { -readonly [K in keyof PathTree<PortState>]: PathTree<PortState>[K] }

type ChildKey = `/${string}`

const isChildKey = (key: string): key is ChildKey => key.startsWith("/")

const childKey = (key: string): ChildKey => `/${key}`

/** A member chain as a path tree with the visitor at its end (`*`: any member, `**`: any depth below). */
const chainTree = (steps: readonly Step[], visit: Visitor<PortState>): PathTree<PortState> => {
  let tree: PathTree<PortState> = { visit }
  for (const step of steps.toReversed()) {
    const parent: Tree = {}
    for (const key of typeof step === "string" ? [step] : step)
      parent[childKey(key === "*" || key === "**" ? key : escapeKey(key))] = tree
    tree = parent
  }
  return tree
}

const escapeKey = (key: string): string => key.replaceAll("~", "~0").replaceAll("/", "~1")

/** The visitor of a position: the place where the walk meets it, checked with the document's run. */
const positionVisit =
  (position: Position): Visitor<PortState> =>
  (node, ctx) => {
    const run = treeRunOf(ctx)
    if (position.when === undefined || position.when(run))
      position.check(run, { value: node.value, path: node.writtenPath }, node.key)
  }

/** The rule's tree port: a `follow: "resolved"` path rule of its positions, else a check after the walk. */
const portOf = (spec: RuleSpec): RuleDefinition<PortState> => {
  const base = { id: spec.name, severity: "warn" as const, families: spec.families, create: () => ({ run: undefined }) }
  const positions = spec.positions
  if (positions === undefined) return defineRule<PortState>({ ...base, finalize: (ctx) => spec.check(treeRunOf(ctx)) })
  const trees = positions.map((position) => chainTree(position.steps, positionVisit(position)))
  return defineRule<PortState>({
    ...base,
    follow: "resolved",
    paths: Object.fromEntries(spec.families.map((family) => [family, mergeTrees(trees)])),
  })
}

/** Path trees merged by position (the visitors of the trees that end at one position run in order). */
const mergeTrees = (trees: readonly PathTree<PortState>[]): PathTree<PortState> => {
  const visits = trees.flatMap((tree) => (tree.visit === undefined ? [] : [tree.visit]))
  const merged: Tree = {}
  if (visits.length > 0)
    merged.visit = (node, ctx) => {
      for (const visit of visits) visit(node, ctx)
    }
  const keys = new Set(trees.flatMap((tree) => Object.keys(tree).filter(isChildKey)))
  for (const key of keys) merged[key] = mergeTrees(trees.flatMap((tree) => tree[key] ?? []))
  return merged
}

/**
 * The IR rule of a check that runs once per document. It subscribes to no kind and runs when the crawl is done (as
 * a finalizer), so it runs also where the model has no document node (a root written as a `$ref`); its reports'
 * paths are bundle paths.
 */
export const documentRule = (spec: RuleSpec): NativeRule<undefined> => ({
  type: "native",
  name: spec.name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: spec.formats,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: spec.options ?? {},
  families: spec.families,
  finalize: (_state, context) => {
    spec.check(runOf(context))
  },
  tree: portOf(spec),
})

/** An implementation of the native profile (these rules have no vendor profile of their own). */
export const implementation = (
  families: readonly FormatFamily[],
  defaults: Readonly<Record<string, unknown>>,
  create: (request: NativeRuleRequest) => NativeRule,
): NativeRuleImplementation => ({ profiles: ["native"], families, defaults, pins: {}, create })

/** The options of a request over the defaults (names and types are checked by the native entry, `options.ts`). */
export const optionsOf = (request: NativeRuleRequest, defaults: Readonly<Record<string, unknown>>) => ({
  ...defaults,
  ...request.options,
})

/** Throws `ruleset-invalid` for an option value the rule cannot use. */
export const invalidOption = (rule: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${rule}" options: ${message}`)

/** A regular expression option (Spectral's `pattern` syntax: a source, or `/source/flags`). */
export const regExpOption = (rule: string, name: string, value: unknown): RegExp => {
  const text = String(value)
  const parts = /^\/(.+)\/([a-z]*)$/.exec(text)
  try {
    return parts === null ? new RegExp(text) : new RegExp(String(parts[1]), parts[2])
  } catch {
    throw invalidOption(rule, `"${name}" must be a regular expression`)
  }
}

/**
 * What a Spectral rule's `field` gives its function on a place the rule's `given` reached (spectral-core
 * `getLintTargets`): the member, resolved, where the place is an object or array (a missing member: undefined, at the
 * place, the closest node); the place itself where it is not.
 */
export const fieldOf = (run: Run, place: Place, name: string): Place => {
  if (!isObjectLike(place.value)) return place
  return member(run.root, place, name) ?? { value: undefined, path: place.path }
}

/** Spectral's `truthy` on a field of a place (see `fieldOf`). */
export const requireTruthy = (run: Run, place: Place, name: string, message: string): void => {
  const target = fieldOf(run, place, name)
  if (!target.value) run.report(target.path, message)
}

/**
 * Spectral's `truthy` on a member of a member of the document (`info.description` given at the root): lodash's `get`
 * reads nothing below a value that is not an object, so the member is missing there.
 */
export const requireNestedTruthy = (run: Run, owner: string, name: string, message: string): void => {
  const found = member(run.root, run.document, owner)
  if (found === undefined) return run.report(run.document.path, message)
  const target = isObjectLike(found.value) ? fieldOf(run, found, name) : { value: undefined, path: found.path }
  if (!target.value) run.report(target.path, message)
}

/** The version member of an AsyncAPI document starts with `3`. */
export const isAsyncApi3 = (run: Run): boolean => String(getProp(run.document.value, "asyncapi")).startsWith("3")
