// `Inventory.entryDereference` against json-ref-resolver 3.1.6 (Spectral's resolver) on source-less documents: the
// refMap of the graph's root node (`graph.getNodeData("root").refMap`, what IBM's rules read through
// `documentInventory.graph.nodes`), and which objects of the entry immer leaves unfrozen after the dereference.

import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { bundle, createInventory } from "../../src/resolve/index.ts"
import { memoryDocument, memoryFiles } from "./memory.ts"
import { parseWithSpectral, readText, spectralInventory } from "./spectral.ts"

const require = createRequire(import.meta.url)

interface Graph {
  getNodeData(node: string): { refMap: Record<string, string> }
}
const { Resolver } = require("@stoplight/spectral-ref-resolver") as {
  Resolver: new () => { resolve(data: unknown): Promise<{ graph: Graph }> }
}

const DOCUMENTS: Record<string, unknown> = {
  "no references": { a: { b: 1 }, c: [1, { d: 2 }] },
  "local references": {
    paths: { "/a": { get: { responses: { 200: { $ref: "#/components/responses/R" } } } } },
    components: {
      responses: { R: { content: { "application/json": { schema: { $ref: "#/components/schemas/S" } } } } },
      schemas: { S: { type: "object", properties: { t: { $ref: "#/components/schemas/T" } } }, T: { type: "string" } },
    },
  },
  "chains, a missing target and a reference to an ancestor": {
    a: { $ref: "#/b" },
    b: { $ref: "#/c" },
    c: { value: 1, self: { $ref: "#/c" } },
    missing: { $ref: "#/nope/deeper" },
    list: [{ $ref: "#/c/value" }, { x: { $ref: "#/a" } }],
  },
  "cycles through two definitions": {
    defs: {
      A: { properties: { b: { $ref: "#/defs/B" } } },
      B: { properties: { a: { $ref: "#/defs/A" }, c: { $ref: "#/defs/C" } } },
      C: { type: "string" },
    },
    use: { $ref: "#/defs/A" },
  },
  "a cycle through numeric and named keys": {
    defs: { "0": { p: { $ref: "#/defs/a" } }, a: { q: { $ref: "#/defs/0" } }, "1": { s: { $ref: "#/defs/0" } } },
  },
  "keys that need escaping": {
    "a/b": { "c~d": { "e f": 1, "%": { $ref: "#/x%20y" } } },
    "x y": { $ref: "#/a~1b/c~0d" },
    z: { $ref: "#/a~1b/c~0d/e%20f" },
    pct: { $ref: "#/%25" },
    badEscape: { $ref: "#/a%ZZ%41" },
    badUtf8: { $ref: "#/a%E9%41" },
    "%": 2,
  },
  // an external reference of a source-less entry names its target relative to the root here (D-06), as written there
  "invalid references": {
    a: { $ref: "#foo" },
    c: { $ref: "#/a/$ref" },
    d: { $ref: "#" },
  },
  "a reference at the root": { $ref: "#/defs/A", defs: { A: { type: "object" } } },
}

/** Every object of a tree, once. */
const objectsOf = (root: unknown): object[] => {
  const seen = new Set<object>()
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) return
    seen.add(value)
    for (const child of Object.values(value)) visit(child)
  }
  visit(root)
  return [...seen]
}

const noFiles = { readFile: () => Promise.reject(new Error("no files")), parse: parseWithSpectral }

describe("entryDereference vs json-ref-resolver (source-less documents)", () => {
  it.each(Object.keys(DOCUMENTS).map((name) => [name] as const))("%s", async (name) => {
    const entry = parseWithSpectral(JSON.stringify(DOCUMENTS[name]), null)
    const inventory = createInventory(await bundle(entry, noFiles))
    const { refMap, frozen } = inventory.entryDereference
    const objects = objectsOf(entry.data)
    const { graph } = await new Resolver().resolve(entry.data)
    expect(refMap).toEqual(graph.getNodeData("root").refMap)
    expect(Object.keys(refMap)).toEqual(Object.keys(graph.getNodeData("root").refMap))
    expect(objects.filter((node) => Object.isFrozen(node))).toEqual(objects.filter((node) => frozen.has(node)))
    expect(inventory.view().graph?.nodes["root"]?.refMap).toEqual(refMap)
  })
})

/** A JSON pointer of a path. */
const pointer = (path: readonly string[]): string =>
  `#${path.map((key) => `/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`).join("")}`

/** A seeded generator of documents with references to existing, missing, ancestor and root targets. */
const randomDocuments = (count: number, seed: number): string[] => {
  let state = seed
  const random = (n: number): number => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state % n
  }
  const keys = ["a", "b", "c~d", "e/f", "0"]
  const documents: string[] = []
  for (let n = 0; n < count; n++) {
    const paths: string[][] = []
    const node = (depth: number, path: string[]): unknown => {
      paths.push(path)
      if (depth > 3 || random(4) === 0) return random(3) === 0 ? [node(depth + 1, [...path, "0"]), 1] : random(5)
      if (random(3) === 0) return { $ref: "REF" }
      const object: Record<string, unknown> = {}
      for (let i = 0; i < 1 + random(3); i++) {
        const key = keys[random(keys.length)] ?? "a"
        object[key] = node(depth + 1, [...path, key])
      }
      return object
    }
    const text = JSON.stringify({ root: node(0, []) })
    documents.push(
      text.replace(/"REF"/g, () => {
        const choice = random(8)
        return JSON.stringify(choice === 0 ? "#/zz" : choice === 1 ? "#" : pointer(paths[random(paths.length)] ?? []))
      }),
    )
  }
  return documents
}

describe("entryDereference vs json-ref-resolver (random documents)", () => {
  it("gives json-ref-resolver's refMap and freezes what immer freezes", async () => {
    for (const text of randomDocuments(300, 99)) {
      const entry = parseWithSpectral(text, null)
      const { refMap, frozen } = createInventory(await bundle(entry, noFiles)).entryDereference
      const objects = objectsOf(entry.data)
      const { graph } = await new Resolver().resolve(entry.data)
      expect([text, Object.entries(refMap)]).toEqual([text, Object.entries(graph.getNodeData("root").refMap)])
      expect([text, objects.map((node) => frozen.has(node))]).toEqual([
        text,
        objects.map((node) => Object.isFrozen(node)),
      ])
    }
  })
})

describe("entryDereference with files", () => {
  it("maps external references to their graph node, and copies the way to the first one read", async () => {
    const file = join(import.meta.dirname, "fixtures/split/openapi.yaml")
    const entry = parseWithSpectral(await readText(file), file)
    const inventory = createInventory(await bundle(entry, { readFile: readText, parse: parseWithSpectral }))
    const spectral = await spectralInventory(file)
    const graph = (spectral as unknown as { graph: Graph }).graph
    expect(inventory.entryDereference.refMap).toEqual(graph.getNodeData(file).refMap)
    expect(inventory.view().graph?.nodes[file]?.refMap).toEqual(graph.getNodeData(file).refMap)
    const objects = objectsOf(entry.data)
    const { frozen } = inventory.entryDereference
    await spectral.resolve()
    expect(objects.filter((node) => frozen.has(node)).length).toBeGreaterThan(0)
  })

  it("is empty when references are ignored", async () => {
    const data = { a: { $ref: "#/b" }, b: 1 }
    const inventory = createInventory(
      await bundle(memoryDocument(null, data), { ...memoryFiles({}), references: "ignore" }),
    )
    expect(inventory.entryDereference).toEqual({ refMap: {}, frozen: new Set([data, data.a]) })
    expect(inventory.view().graph?.nodes).toEqual({ root: { refMap: {} } })
    expect(inventory.bundle.referenceErrors).toEqual([])
  })
})
