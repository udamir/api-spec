// Test support of the tree engine: fixture documents (the model's), runs of tree rules into a sink, and the probe that
// lists every visit of a walk as the model lists its nodes.

import { readFileSync } from "node:fs"
import {
  defineRule,
  toPointer,
  type Format,
  type NodeView,
  type RuleDefinition,
  type TreeRule,
} from "../../src/core/index.ts"
import { builtinTree, type EngineTree } from "../../src/kinds/index.ts"
import { buildModel, detectFormats, treeKey, type ModelOptions } from "../../src/model/index.ts"
import { Sink } from "../../src/engine/sink.ts"
import { runTree, type TreeRunInput } from "../../src/engine/tree/run.ts"
import { treeRule } from "../../src/engine/tree/rules.ts"
import { parseYaml } from "../../src/parse/index.ts"

/** A fixture document of the model's tests (`model/test/fixtures/docs`). */
export const modelFixture = (name: string): unknown =>
  parseYaml(readFileSync(new URL(`../model/fixtures/docs/${name}`, import.meta.url), "utf8"), name).data

/** The model's ProtoAPI fixture. */
export const protoFixture = (): unknown =>
  JSON.parse(readFileSync(new URL("../model/fixtures/protoapi/shop.protoapi.json", import.meta.url), "utf8"))

/** The kind tree of a document, by its detected formats. */
export const treeOf = (data: unknown, formats: Iterable<Format> = detectFormats(data)): EngineTree | undefined =>
  builtinTree(treeKey(formats))

const line = (kind: string, labels: readonly string[], path: readonly (string | number)[], scope: string | null) =>
  `${kind} ${scope ?? "-"} ${labels.join(",") || "-"} ${toPointer(path)}`

/** The model's nodes of a document as lines. */
export const modelLines = (
  data: unknown,
  options: ModelOptions = {},
  formats: Iterable<Format> = detectFormats(data),
): string[] => {
  const lines: string[] = []
  buildModel(data, formats, options).visit((node) => {
    lines.push(line(node.kind, node.canonical, node.path, node.scope))
  })
  return lines
}

/** Runs tree rules (definitions or IR) on a document into a fresh sink. */
export const runRules = (
  rules: readonly (RuleDefinition | TreeRule)[],
  data: unknown,
  extra: Partial<TreeRunInput> = {},
): Sink => {
  const sink = new Sink()
  const ir = rules.map((rule) => ("type" in rule ? rule : treeRule(rule)))
  runTree({ rules: ir, tree: treeOf(data), root: data, sink, sinkTree: "model-raw", ...extra })
  return sink
}

/** The tree walk's visits of every kind of the document's tree, as lines. */
export const walkLines = (data: unknown, extra: Partial<TreeRunInput> = {}): string[] => {
  const tree = extra.tree ?? treeOf(data)
  const lines: string[] = []
  const probe = defineRule({
    id: "probe",
    severity: "hint",
    kinds: [...(tree?.kinds.keys() ?? [])],
    once: false,
    visit: (node: NodeView) => void lines.push(line(node.kind, node.labels, node.path, node.scope)),
  })
  runRules([probe], data, { tree, ...extra })
  return lines
}

/** The results of a sink as `code path message` lines. */
export const results = (sink: Sink): string[] =>
  sink.results.map((r) => `${r.rule.name} ${toPointer(r.path)} ${r.message}`)
