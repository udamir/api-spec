// The tree route of the native rules (`LintOptions.engine: "tree"`, and `"auto"` for every rule not routed to the model,
// design chapter 16 §16.6.1; loaded only by such a run): the native rules of a plan run on the tree engine's walk instead
// of the model crawl, each as its tree-rule port (`NativeRule.tree`), else its v1 `check` through the v1 adapter. The
// document's kind tree is the one the model would crawl (same tree key); a v1 rule that reads the model's index
// (`NativeRuleContext.nodes`) gets it from one more walk of the tree (`tree/nodes.ts`), so no model is built.

import type { AdapterFacts, BundleFacts, Format, JsonPath, NativeRule } from "@aspec/lint-core"
import { builtinTree } from "@aspec/lint-kinds"
import { treeKey } from "@aspec/lint-model"
import type { NativeEnv } from "./native.ts"
import type { FollowOptions } from "./tree/follow-walk.ts"
import { nodesOf, runTree } from "./tree/run.ts"
import { adaptNatives, V1Host } from "./tree/v1.ts"
import type { LintOptions } from "./types.ts"

export interface TreeRouteEnv extends Omit<NativeEnv, "model"> {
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

/** Runs native rules on the tree engine (one walk of `env.root`). */
export const runNativeOnTree = (rules: readonly NativeRule[], env: TreeRouteEnv): void => {
  const { root, formats, modelOptions, bundle } = env
  const tree = builtinTree(treeKey(formats))
  const tagServices = modelOptions.tagServices === true
  const summaryFallback = modelOptions.summaryFallback === true
  const host = new V1Host({
    document: env.document,
    bundle,
    // the model's index from one walk of the tree (no model is built)
    nodes: nodesOf({ root, tree, tagServices, summaryFallback }),
    ...(env.sourceDocuments === undefined ? {} : { sourceDocuments: env.sourceDocuments }),
    ...(env.sites === undefined ? {} : { sites: env.sites }),
  })
  runTree({
    rules: adaptNatives(rules),
    tree,
    root,
    sink: env.sink,
    sinkTree: env.tree,
    tagServices,
    summaryFallback,
    ...(env.sourceDocuments === undefined ? {} : { sourceDocuments: env.sourceDocuments }),
    // `node.ref()` of tree rules and the bundle's facts: the `$ref` as written in its file (the walk of the bundle only)
    ...(env.tree === "model-raw"
      ? { writtenRef: (path: JsonPath) => bundle.writtenRef(path), bundle: factsOf(env) }
      : {}),
    v1: host,
    ...(env.follow === undefined ? {} : { follow: env.follow }),
  })
}
