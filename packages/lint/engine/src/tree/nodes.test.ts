// The model's index from a walk (`NativeRuleContext.nodes` of v1 rules on the tree engine): the model's nodes per kind
// and label, in the same order.

import { describe, expect, it } from "vite-plus/test"
import { toPointer } from "@api-spec/lint-core"
import { buildModel, detectFormats } from "@api-spec/lint-model"
import { modelFixture, treeOf } from "../../test/tree.ts"
import { nodesOf } from "./run.ts"

const KINDS = [
  "oas:Schema",
  "oas:Operation",
  "oas:Parameter",
  "asyncapi:Message",
  "Schema",
  "Operation",
  "Input",
  "Service",
]

const lines = (nodes: readonly { readonly path: readonly (string | number)[]; readonly scope: unknown }[]): string[] =>
  nodes.map((node) => `${toPointer(node.path)} ${String(node.scope)}`)

describe("the model's index from a walk", () => {
  it.each(["oas2.yaml", "oas30.yaml", "oas31.yaml", "oas32.yaml", "asyncapi2.yaml", "asyncapi3.yaml"])(
    "gives the model's nodes of each kind and label, in order (%s)",
    (name) => {
      const data = modelFixture(name)
      for (const tagServices of [false, true]) {
        const model = buildModel(data, detectFormats(data), { tagServices })
        const nodes = nodesOf({ root: data, tree: treeOf(data), tagServices, summaryFallback: false })
        for (const kind of KINDS) expect(lines(nodes(kind))).toEqual(lines(model.nodes(kind)))
      }
    },
  )

  it("is empty for a document without a kind tree", () => {
    const nodes = nodesOf({ root: { title: "plain" }, tree: undefined, tagServices: false, summaryFallback: false })
    expect(nodes("oas:Schema")).toEqual([])
    expect(nodes("Schema")).toEqual([])
  })
})
