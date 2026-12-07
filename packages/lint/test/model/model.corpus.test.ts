// The model crawl on every corpus document: no throw, every node at the path where it is written, each (value, kind,
// state) visited once, every reference target where its pointer says.

import { getPath, type ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { detectFormats, familyOf } from "../../src/model/formats.ts"
import { buildModel } from "../../src/model/model.ts"
import { internals } from "../../src/model/registry.ts"
import { corpusAvailable, corpusDocuments } from "./corpus.ts"

const checkNode = (data: unknown, node: ModelNode, problems: string[]): void => {
  const written = getPath(data, node.path)
  if (written !== node.value && !(Number.isNaN(written) && Number.isNaN(node.value)))
    problems.push(`${node.kind} ${node.pointer()}: value is not the one written at its path`)
  const target = internals(node)?.node.target
  if (target !== null && target !== undefined && getPath(data, target.path) !== target.value)
    problems.push(`${node.kind} ${node.pointer()}: target not at its path`)
}

describe.skipIf(!corpusAvailable())("the model on the corpus", () => {
  it("crawls every document", () => {
    const documents = corpusDocuments()
    const problems: string[] = []
    const families = new Map<string, number>()
    let nodes = 0
    let bytes = 0
    let crawl = 0
    for (const { name, data, bytes: size } of documents) {
      const formats = detectFormats(data)
      const family = familyOf(formats)
      families.set(family, (families.get(family) ?? 0) + 1)
      const start = performance.now()
      const model = buildModel(data, formats)
      const seen = new Map<unknown, Set<string>>()
      model.visit((node) => {
        nodes++
        checkNode(data, node, problems)
        const state = `${node.kind} ${String(internals(node)?.node.state)}`
        if (typeof node.value !== "object" || node.value === null) return
        const states = seen.get(node.value) ?? new Set<string>()
        if (states.has(state)) problems.push(`${name} ${node.pointer()}: ${state} visited twice`)
        states.add(state)
        seen.set(node.value, states)
      })
      crawl += performance.now() - start
      bytes += size
      if (family === "openapi" || family === "asyncapi") {
        if (model.root()?.canonical.includes("Api") !== true) problems.push(`${name}: no Api root`)
      }
    }
    console.log(
      `model: ${documents.length} documents (${[...families].map(([f, n]) => `${f} ${n}`).join(", ")}), ` +
        `${(bytes / 1e6).toFixed(1)} MB, ${nodes} nodes, crawl and checks ${crawl.toFixed(0)} ms`,
    )
    expect(problems.slice(0, 20)).toEqual([])
  }, 120_000)
})
