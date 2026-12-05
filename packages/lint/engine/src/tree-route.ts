// The tree route of the native rules (`LintOptions.engine: "tree"`, design chapter 16 §16.8.3 T0; loaded only by such a
// run): the v1 native rules of a plan run through the v1 adapter on the tree engine's walk instead of the model crawl
// (`"model"` and `"auto"` crawl the model: `auto` picks the tree engine for tree rules, and v1 rules stay on the model).
// The document's kind tree is the one the model would crawl (same tree key); the model itself is built only if a rule
// reads its index (`NativeRuleContext.nodes`).

import type { Format, JsonPath, NativeRule } from "@aspec/lint-core"
import { builtinTree } from "@aspec/lint-kinds"
import { buildModel, treeKey, type Model } from "@aspec/lint-model"
import type { NativeEnv } from "./native.ts"
import { runTree } from "./tree/run.ts"
import { adaptNatives, V1Host } from "./tree/v1.ts"
import type { LintOptions } from "./types.ts"

export interface TreeRouteEnv extends Omit<NativeEnv, "model"> {
  readonly formats: ReadonlySet<Format>
  readonly modelOptions: NonNullable<LintOptions["model"]>
}

/** Runs native rules on the tree engine (one walk of `env.root`). */
export const runNativeOnTree = (rules: readonly NativeRule[], env: TreeRouteEnv): void => {
  const { root, formats, modelOptions, bundle } = env
  let model: Model | undefined
  const host = new V1Host({
    document: env.document,
    bundle,
    nodes: (kind) => (model ??= buildModel(root, formats, modelOptions)).nodes(kind),
    ...(env.sourceDocuments === undefined ? {} : { sourceDocuments: env.sourceDocuments }),
  })
  runTree({
    rules: adaptNatives(rules),
    tree: builtinTree(treeKey(formats)),
    root,
    sink: env.sink,
    sinkTree: env.tree,
    tagServices: modelOptions.tagServices === true,
    summaryFallback: modelOptions.summaryFallback === true,
    ...(env.sourceDocuments === undefined ? {} : { sourceDocuments: env.sourceDocuments }),
    // `node.ref().written` of tree rules: the `$ref` as written in its file (only in the walk of the bundle)
    ...(env.tree === "model-raw" ? { writtenRef: (path: JsonPath) => bundle.writtenRef(path)?.ref } : {}),
    v1: host,
  })
}
