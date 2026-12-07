// One run of tree rules on one document (design chapter 16 §16.5): the program of the rule list and the document's
// kind tree (compiled once per process, states on first use), one context per rule, `create` in rule order, one walk,
// `finalize` in rule order. Reports go to the sink of the existing result pipeline.

import type { ExampleValidator, SchemaPosition } from "@api-spec/jv/examples"
import {
  errorMessage,
  type BundleFacts,
  type ExamplesOptions,
  type FormatFamily,
  type JsonPath,
  type ModelNode,
  type PathTree,
  type Profile,
  type TreeRule,
  type WrittenReference,
} from "@api-spec/lint-core"
import type { EngineTree } from "@api-spec/lint-kinds"
import { FunctionFailure, Sink, type Tree } from "../sink.ts"
import { Compiler, STATE_LIMIT } from "./compile.ts"
import { RuleCtx, type ReportEnv } from "./context.ts"
import { RunExamples, SCHEMA_POSITIONS } from "./examples.ts"
import { kindIndex, type IndexInput } from "./nodes.ts"
import { FollowWalk, type FollowOptions } from "./follow-walk.ts"
import type { FrameHost } from "./frame.ts"
import { Kernel } from "./kernel.ts"
import { treeRule, type Bound, type RuleRt } from "./rules.ts"
import { View } from "./view.ts"
import { resolveChain, Walker, type WalkerEnv } from "./walker.ts"

/** What a tree run needs. */
export interface TreeRunInput {
  readonly rules: readonly TreeRule[]
  /** The document's kind tree; undefined: no walk (only `create` and `finalize` run). */
  readonly tree: EngineTree | undefined
  /** The data walked: the bundle, or the resolved tree. */
  readonly root: unknown
  readonly sink: Sink
  /** The tree the reports' paths belong to. */
  readonly sinkTree: Tree
  /** OpenAPI tags are `Service`s. */
  readonly tagServices?: boolean
  /** The canonical `description` falls back to `summary`. */
  readonly summaryFallback?: boolean
  readonly profile?: Profile
  readonly sourceDocuments?: ReadonlyMap<string, unknown>
  /** The `$ref` as written in its file at a path of the bundle (for `node.ref()`). */
  readonly writtenRef?: (path: JsonPath) => WrittenReference | undefined
  /** Host data for rules on the v1 adapter (read by `v1.ts`). */
  readonly v1?: unknown
  /** Host data for converted Spectral rules (read by `spectral-route.ts`). */
  readonly spectral?: unknown
  /** The bundle's facts of the document (`RuleContext.bundle`, built-in rules; the walk of the bundle only). */
  readonly bundle?: BundleFacts
  /**
   * `follow: "resolved"` positions continue into `$ref` targets as Spectral's resolved tree has them (design chapter 16
   * §16.5.4); absent: they see every `$ref` object as written (a document that is never dereferenced). Unused by a
   * program without such positions: its walk follows no reference.
   */
  readonly follow?: FollowOptions
}

const KNOWN: ReadonlySet<string> = new Set(["openapi", "asyncapi", "protoapi", "arazzo"])

/** The family of a tree as the frames' `ModelNode.family` names it (`unknown` for GraphAPI and third-party formats). */
const familyOf = (family: string): FormatFamily => (isKnown(family) ? family : "unknown")

const isKnown = (family: string): family is FormatFamily => KNOWN.has(family)

/** The tree of a document of no known API type: no position, so only `create` and `finalize` run. */
const NO_TREE: EngineTree = {
  id: "none",
  family: "unknown",
  version: "",
  prefix: "unknown",
  root: {},
  kinds: new Map(),
  revision: 0,
}

const programs = new WeakMap<readonly TreeRule[], Map<EngineTree, Compiler>>()

/**
 * The program of a rule list for a kind tree (compiled once per process; states grow on first use). `prune`: the walk
 * skips the positions below which no target of the rules can be (a list is always compiled with the same choice).
 */
export const programFor = (rules: readonly TreeRule[], tree: EngineTree, prune = false): Compiler => {
  let byTree = programs.get(rules)
  if (byTree === undefined) programs.set(rules, (byTree = new Map<EngineTree, Compiler>()))
  let compiler = byTree.get(tree)
  if (compiler === undefined) byTree.set(tree, (compiler = new Compiler(rules, tree, { prune })))
  return compiler
}

/** A walk kernel: walks `root` from the program's root state, calling the walker at every node. */
export type WalkKernel = (walker: Walker, compiler: Compiler, root: unknown) => void

const ownKernel: WalkKernel = (walker, compiler, root) => new Kernel(walker, compiler).run(root, compiler.root)

/** The run's state shared by the walker, the view and the contexts. */
export class TreeRun implements ReportEnv, FrameHost, WalkerEnv {
  readonly input: TreeRunInput
  readonly compiler: Compiler
  readonly sink: Sink
  readonly tree: Tree
  readonly view: View
  readonly contexts: RuleCtx[]
  readonly profile: Profile
  readonly sourceDocuments: ReadonlyMap<string, unknown> | undefined
  readonly root: unknown
  readonly tagServices: boolean
  readonly summaryFallback: boolean
  readonly family: FormatFamily
  readonly walker: Walker
  walking = false
  #examples: RunExamples | undefined = undefined

  constructor(input: TreeRunInput, compiler: Compiler) {
    this.input = input
    this.compiler = compiler
    this.sink = input.sink
    this.tree = input.sinkTree
    this.root = input.root
    this.profile = input.profile ?? "native"
    this.sourceDocuments = input.sourceDocuments
    this.tagServices = input.tagServices === true
    this.summaryFallback = input.summaryFallback === true
    this.family = familyOf(compiler.tree.family)
    const follow = compiler.follows ? input.follow : undefined
    this.walker = new Walker(this, follow === undefined ? null : new FollowWalk(input.root, follow))
    const writtenRef = input.writtenRef
    this.view = new View(compiler.tree.family, compiler.tree.version, {
      currentPath: () => this.walker.segs.slice(0, this.walker.depth),
      writtenPath: () => this.walker.writtenPath(),
      followed: () => this.walker.inFollowed,
      writtenRef: (path) => writtenRef?.(path),
    })
    this.contexts = compiler.rules.map((rule) => new RuleCtx(rule, this))
  }

  get v1(): unknown {
    return this.input.v1
  }

  get spectral(): unknown {
    return this.input.spectral
  }

  get bundle(): BundleFacts | undefined {
    return this.input.bundle
  }

  get frames(): FrameHost {
    return this
  }

  examples(options: ExamplesOptions): ExampleValidator {
    this.#examples ??= new RunExamples({
      root: this.root,
      version: this.compiler.tree.version,
      schemaPositions: () => schemaPositions(this.root, this.compiler.tree),
    })
    return this.#examples.validator(options)
  }

  resolveRef(ref: string): unknown {
    return resolveChain(this.root, ref, false)?.value
  }

  failed(bound: Bound, stage: string, error: unknown): void {
    this.fail(bound.rule, stage, error)
  }

  /** A rule's failure at a stage; a hosted Spectral function's failure keeps its own message and lint target. */
  fail(rule: RuleRt, stage: string, error: unknown): void {
    if (error instanceof FunctionFailure) {
      this.sink.fail(rule.ir, this.tree, this.walking ? error.path : [], error.message)
      return
    }
    const path = this.walking ? this.view.path : []
    this.sink.fail(rule.ir, this.tree, path, `Function "${stage}" threw an exception: ${errorMessage(error)}`)
  }

  /** `create` of every rule, the walk (by the engine's kernel unless another is given), `finalize` of every rule. */
  run(walk: WalkKernel = ownKernel): void {
    for (const ctx of this.contexts) this.#stage(ctx, "create")
    this.walking = true
    walk(this.walker, this.compiler, this.root)
    this.walking = false
    this.#guard()
    for (const ctx of this.contexts) this.#stage(ctx, "finalize")
  }

  #stage(ctx: RuleCtx, stage: "create" | "finalize"): void {
    const def = ctx.rule.def
    try {
      if (stage === "finalize") this.#finalize(ctx)
      else {
        // a scoped collector creates its states per owner, on first use
        if (ctx.scoped === undefined) ctx.state = def.create?.(ctx.options)
        ctx.rule.ir.start?.(ctx)
      }
    } catch (error) {
      this.fail(ctx.rule, stage, error)
    }
  }

  #finalize(ctx: RuleCtx): void {
    const def = ctx.rule.def
    if (ctx.scoped === undefined) def.finalize?.(ctx)
    else ctx.scoped.finalizeEach(() => def.finalize?.(ctx))
  }

  /** TR-26: a program above the state limit names the rules whose `"/**"` trees multiply its states. */
  #guard(): void {
    if (this.compiler.stateCount <= STATE_LIMIT) return
    const family = this.compiler.tree.family
    for (const rule of this.compiler.rules)
      if (hasDeep(rule.def.paths?.[family]))
        this.sink.fail(rule.ir, this.tree, [], `Its "/**" path trees make more than ${STATE_LIMIT} states`)
  }
}

/** True when a path tree has a `"/**"` position. */
export const hasDeep = (tree: PathTree | undefined): boolean => {
  const seen = new Set<PathTree>()
  const stack = tree === undefined ? [] : [tree]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    for (const key of Object.keys(node)) {
      if (key === "/**") return true
      const child = key.startsWith("/") ? node[`/${key.slice(1)}`] : undefined
      if (child !== undefined) stack.push(child)
    }
  }
  return false
}

/**
 * The state of the first rule after a run of `rules` on a document (a probe's collection), into a sink of its own. The
 * walk skips the positions below which the probe's kinds cannot be.
 */
const probeState = (rules: readonly TreeRule[], input: IndexInput & { readonly tree: EngineTree }): unknown => {
  const run = new TreeRun(
    {
      rules,
      tree: input.tree,
      root: input.root,
      sink: new Sink(),
      sinkTree: "model-raw",
      tagServices: input.tagServices,
      summaryFallback: input.summaryFallback,
    },
    programFor(rules, input.tree, true),
  )
  run.run()
  return run.contexts[0]?.state
}

const POSITION_RULES: readonly TreeRule[] = [treeRule(SCHEMA_POSITIONS)]

/** The schema nodes of a document: a walk of its kind tree with the collector of `SCHEMA_POSITIONS`. */
export const schemaPositions = (root: unknown, tree: EngineTree): readonly SchemaPosition[] => {
  const state = probeState(POSITION_RULES, { root, tree, tagServices: false, summaryFallback: false })
  /* v8 ignore next -- the collector applies to every tree; its `create` makes the list */
  return isPositions(state) ? state : []
}

const isPositions = (state: unknown): state is readonly SchemaPosition[] => Array.isArray(state)

/**
 * The model's index of a document (`NativeRuleContext.nodes` of v1 rules on the tree engine): one walk with a probe of
 * every kind, on the first request.
 */
export const nodesOf = (input: IndexInput): ((kind: string) => readonly ModelNode[]) => kindIndex(input, probeState)

/** Runs tree rules on one document; `prune`: the walk skips the positions below which no target of the rules can be. */
export const runTree = (input: TreeRunInput, prune = false): void => {
  new TreeRun(input, programFor(input.rules, input.tree ?? NO_TREE, prune)).run()
}
