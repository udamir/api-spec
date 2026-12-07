import type { ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { buildModel } from "../../src/model/model.ts"
import { firstOfKinds, nodesOfKinds } from "../../src/model/order.ts"

const S = { type: "object", properties: { a: { type: "string", enum: ["x"] } } }
const content = { "application/json": { schema: { $ref: "#/components/schemas/S" } } }
const DOC = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: { "/a": { post: { requestBody: { content }, responses: { "200": { description: "", content } } } } },
  components: { schemas: { S } },
}

const crawled = (): ModelNode[] => {
  const nodes: ModelNode[] = []
  buildModel(DOC).visit((node) => nodes.push(node))
  return nodes
}

describe("crawl order", () => {
  it("tells the first node of a value among kinds, as a set of checked values would", () => {
    const nodes = crawled()
    const kinds = new Set(["oas:Schema"])
    const seen = new Set<unknown>()
    for (const node of nodes) {
      const first = node.kind === "oas:Schema" && !seen.has(node.value)
      if (node.kind === "oas:Schema") seen.add(node.value)
      if (node.kind === "oas:Schema") expect(firstOfKinds(node, kinds)).toBe(first)
    }
    const schemas = nodes.filter((node) => node.value === S)
    expect(schemas.map((node) => node.scope)).toEqual(["request", "response", null])
    expect(schemas.map((node) => firstOfKinds(node, kinds))).toEqual([true, false, false])
  })

  it("matches canonical kinds and ignores nodes of other kinds", () => {
    const schemas = crawled().filter((node) => node.value === S)
    expect(schemas.map((node) => firstOfKinds(node, new Set(["Type"])))).toEqual([true, false, false])
    expect(schemas.map((node) => firstOfKinds(node, new Set(["oas:MediaType"])))).toEqual([true, true, true])
  })

  it("answers nodes of primitive values and has no answer for nodes of another implementation", () => {
    const values = crawled().filter((node) => node.value === "x")
    expect(values.map((node) => [node.kind, firstOfKinds(node, new Set([node.kind]))])).toEqual([
      ["oas:EnumValue", true],
      ["oas:EnumValue", true],
      ["oas:EnumValue", true],
    ])
    const foreign = { kind: "oas:Schema", value: S } as unknown as ModelNode
    expect(firstOfKinds(foreign, new Set(["oas:Schema"]))).toBeUndefined()
  })

  it("lists the nodes of several kinds in crawl order, each once", () => {
    const model = buildModel(DOC)
    const all: ModelNode[] = []
    model.visit((node) => all.push(node))
    const kinds = new Set(["oas:Schema", "oas:MediaType", "Type"])
    const expected = all.filter((node) => kinds.has(node.kind) || node.canonical.some((label) => kinds.has(label)))
    expect(nodesOfKinds(model, kinds)).toEqual(expected)
    expect(nodesOfKinds(model, new Set(["oas:Schema"]))).toBe(model.nodes("oas:Schema"))
    expect(nodesOfKinds(model, new Set())).toEqual([])
  })
})
