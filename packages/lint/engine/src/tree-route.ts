// The native rules' runs on the tree engine (design chapter 16 §16.6.1; the only engine of native rules since stage T7,
// loaded only by a run with native rules): each rule as its tree-rule port (`NativeRule.tree`), else its v1 `check`
// through the v1 adapter, in one walk of the document's kind tree; the rules of the document route (`route:
// "document"`) as their v1 form in a walk pruned to their kinds. A v1 rule that reads the kind index
// (`NativeRuleContext.nodes`) gets it from one more walk of the tree (`tree/nodes.ts`).

import type { AdapterFacts, BundleFacts, DocumentView, Format, JsonPath, NativeRule } from "@aspec/lint-core"
import { builtinTree, type EngineTree } from "@aspec/lint-kinds"
import { treeKey } from "@aspec/lint-model"
import type { Bundle } from "@aspec/lint-resolver"
import type { HostSites } from "./resolved-values.ts"
import type { Sink, Tree } from "./sink.ts"
import type { FollowOptions } from "./tree/follow-walk.ts"
import { nodesOf, runTree, type TreeRunInput } from "./tree/run.ts"
import { adaptNatives, V1Host } from "./tree/v1.ts"
import type { LintOptions } from "./types.ts"

export interface TreeRouteEnv {
  /** The data walked: the bundle, or the resolved tree. */
  readonly root: unknown
  readonly bundle: Bundle
  readonly tree: Tree
  readonly document: DocumentView
  readonly sink: Sink
  /** The documents an Arazzo entry's source descriptions name, by `url` as written (`LintOptions.sourceDocuments`). */
  readonly sourceDocuments?: ReadonlyMap<string, unknown>
  /** The reference graph's `$ref` sites of the bundle, for values by need. */
  readonly sites?: HostSites
  readonly formats: ReadonlySet<Format>
  readonly modelOptions: NonNullable<LintOptions["model"]>
  /** `follow: "resolved"` path rules follow references in this walk (the bundle of a dereferenced document). */
  readonly follow?: FollowOptions
}

/** What the bundle knows of the document (`RuleContext.bundle`), for the walk of the bundle. */
const factsOf = (env: TreeRouteEnv): BundleFacts => ({
  source: env.document.source,
  data: env.document.data,
  root: env.root,
  bundled: env.bundle.bundled,
  writtenRef: (path) => env.bundle.writtenRef(path),
  unresolved: () => env.bundle.unresolved,
  range: (path) => env.document.getRangeForJsonPath(path, false),
  ...adapterFactsOf(env.bundle.document.adapterFacts),
})

/** The adapter's facts of the document, when it has some. */
const adapterFactsOf = (facts: Partial<AdapterFacts> | undefined): Pick<BundleFacts, "adapterFacts"> =>
  facts === undefined ? {} : { adapterFacts: facts }

/** The input of a run of native rules (as tree rules) on the document's kind tree. */
const inputOf = (rules: TreeRunInput["rules"], tree: EngineTree | undefined, env: TreeRouteEnv): TreeRunInput => {
  const { root, modelOptions, bundle } = env
  const tagServices = modelOptions.tagServices === true
  const summaryFallback = modelOptions.summaryFallback === true
  const sourceDocuments = env.sourceDocuments === undefined ? {} : { sourceDocuments: env.sourceDocuments }
  const host = new V1Host({
    document: env.document,
    bundle,
    // the kind index from one walk of the tree, on the first request
    nodes: nodesOf({ root, tree, tagServices, summaryFallback }),
    ...sourceDocuments,
    sites: env.sites,
  })
  return {
    rules,
    tree,
    root,
    sink: env.sink,
    sinkTree: env.tree,
    tagServices,
    summaryFallback,
    ...sourceDocuments,
    // `node.ref()` of tree rules and the bundle's facts: the `$ref` as written in its file (the walk of the bundle only)
    ...(env.tree === "model-raw"
      ? { writtenRef: (path: JsonPath) => bundle.writtenRef(path), bundle: factsOf(env) }
      : {}),
    v1: host,
    ...(env.follow === undefined ? {} : { follow: env.follow }),
  }
}

/** Runs native rules on the tree engine (one walk of `env.root`). */
export const runNativeOnTree = (rules: readonly NativeRule[], env: TreeRouteEnv): void => {
  const tree = builtinTree(treeKey(env.formats))
  runTree(inputOf(adaptNatives(rules), tree, env))
}

/**
 * Runs the rules of the document route (`route: "document"`) as their v1 form in a walk pruned to their kinds: the buf
 * rules subscribe to the document kind alone, so the walk visits the document node and nothing below it.
 */
export const runNativeOnDocument = (rules: readonly NativeRule[], env: TreeRouteEnv): void => {
  const tree = builtinTree(treeKey(env.formats))
  runTree(inputOf(adaptNatives(rules, true), tree, env), true)
}
