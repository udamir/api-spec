import { getProp, isObjectLike } from "../../src/core/base.ts"
import fc from "fast-check"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { components, findCuts, refTokens } from "../../src/compile/cuts.ts"

const require = createRequire(import.meta.url)
const { pointerToPath } = require("@stoplight/json") as { pointerToPath: (pointer: string) => string[] }
const { Resolver } = require("@stoplight/json-ref-resolver") as {
  Resolver: new () => { resolve: (source: unknown) => Promise<{ result: unknown }> }
}

const valueAt = (root: unknown, path: readonly string[]): unknown => {
  let value = root
  for (const token of path) {
    if (!isObjectLike(value)) return undefined
    value = getProp(value, token)
  }
  return value
}

const exists =
  (root: unknown) =>
  (ref: string): boolean =>
    valueAt(root, refTokens(ref)) !== undefined

/** Locations of the cut and broken sites of a document. */
const cutsOf = (root: unknown): { cut: string[][]; broken: string[][] } => {
  const { cut, broken } = findCuts(root, exists(root))
  const locations = new Map<object, string[]>()
  const walk = (value: unknown, path: string[]): void => {
    if (!isObjectLike(value)) return
    locations.set(value, path)
    for (const key of Object.keys(value)) walk(getProp(value, key), [...path, key])
  }
  walk(root, [])
  const at = (set: ReadonlySet<object>): string[][] => [...set].map((node) => locations.get(node) ?? ["?"])
  return { cut: at(cut), broken: at(broken) }
}

/** The sites json-ref-resolver leaves as `{ $ref }` in the resolved tree. */
const leftByResolver = async (root: unknown, sites: readonly string[][]): Promise<string[][]> => {
  const { result } = await new Resolver().resolve(structuredClone(root))
  return sites.filter((site) => {
    const value = valueAt(result, site)
    return isObjectLike(value) && typeof getProp(value, "$ref") === "string"
  })
}

describe("refTokens", () => {
  it("decodes the tokens of a local reference as Spectral's pointerToPath does", () => {
    const refs = [
      "#",
      "#/",
      "#/a/b",
      "#/a~1b/c~0d",
      "#/~01",
      "#/a%20b",
      "#/%E0%A4%A",
      "#/paths/~1pets~1%7Bid%7D",
      "#//",
    ]
    for (const ref of refs) expect([ref, refTokens(ref)]).toEqual([ref, pointerToPath(ref)])
    expect(refTokens("#/a~1b/c~0d/%25")).toEqual(["a/b", "c~d", "%"])
    expect(refTokens("#/%E0%A4%A")).toEqual(["%E0%A4%A"])
  })
})

describe("components", () => {
  it("numbers strongly connected components in Tarjan's order", () => {
    expect([...components([])]).toEqual([])
    expect([...components([[]])]).toEqual([0])
    expect([...components([[0]])]).toEqual([0])
    expect([...components([[1], [0], [1, 3], []])]).toEqual([0, 0, 2, 1])
    expect([...components([[1], [2], [0, 3], [4], [3]])]).toEqual([1, 1, 1, 0, 0])
  })

  it("puts two vertices in one component exactly when each reaches the other", () => {
    const graph = fc
      .integer({ min: 1, max: 7 })
      .chain((n) => fc.array(fc.uniqueArray(fc.nat(n - 1), { maxLength: 3 }), { minLength: n, maxLength: n }))
    fc.assert(
      fc.property(graph, (edges) => {
        const n = edges.length
        const reach = edges.map((_, from) => {
          const seen = new Set<number>([from])
          const stack = [from]
          for (let v = stack.pop(); v !== undefined; v = stack.pop())
            for (const w of edges[v] ?? [])
              if (!seen.has(w)) {
                seen.add(w)
                stack.push(w)
              }
          return seen
        })
        const comp = components(edges)
        for (let a = 0; a < n; a++)
          for (let b = 0; b < n; b++) {
            const mutual = (reach[a]?.has(b) ?? false) && (reach[b]?.has(a) ?? false)
            expect(comp[a] === comp[b]).toBe(mutual)
          }
      }),
      { seed: 11, numRuns: 300 },
    )
  })
})

describe("findCuts", () => {
  const documents: readonly (readonly [string, unknown, { cut: string[][]; broken: string[][] }])[] = [
    ["a self reference", { a: { $ref: "#/a" } }, { cut: [["a"]], broken: [] }],
    ["a mutual cycle", { a: { $ref: "#/b" }, b: { $ref: "#/a" } }, { cut: [["a"], ["b"]], broken: [] }],
    [
      "a cycle through a member",
      { a: { $ref: "#/b" }, b: { c: { $ref: "#/a" } } },
      { cut: [["a"], ["b", "c"]], broken: [] },
    ],
    [
      "a recursive definition",
      {
        root: { $ref: "#/definitions/node" },
        definitions: { node: { properties: { next: { $ref: "#/definitions/node" } } } },
      },
      { cut: [["definitions", "node", "properties", "next"]], broken: [] },
    ],
    ["an ancestor", { x: { a: { b: { $ref: "#/x" } } } }, { cut: [["x", "a", "b"]], broken: [] }],
    ["the root as the reference", { $ref: "#" }, { cut: [[]], broken: [] }],
    ["a missing target", { a: { $ref: "#/missing" }, b: { $ref: "#/a/c" } }, { cut: [], broken: [["a"], ["b"]] }],
    ["array items", { list: [{ $ref: "#/list/1" }, { type: "x" }] }, { cut: [], broken: [] }],
    [
      "a non-string $ref",
      { a: { $ref: 1, b: { $ref: "#/c" } }, c: { d: { $ref: "#/a" } } },
      {
        cut: [
          ["a", "b"],
          ["c", "d"],
        ],
        broken: [],
      },
    ],
    [
      "acyclic chains",
      { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: { x: 1 }, d: [{ $ref: "#/a" }] },
      { cut: [], broken: [] },
    ],
    ["escaped tokens", { "a/b": { "c~d": { $ref: "#/a~1b" } } }, { cut: [["a/b", "c~d"]], broken: [] }],
    [
      "one target written two ways",
      { a: { b: { $ref: "#/%61" } }, c: { $ref: "#/a" } },
      { cut: [["a", "b"]], broken: [] },
    ],
  ]

  for (const [name, document, expected] of documents)
    it(`finds the references json-ref-resolver leaves in place: ${name}`, async () => {
      const found = cutsOf(document)
      expect(found).toEqual(expected)
      const sites = [...found.cut, ...found.broken]
      expect(await leftByResolver(document, sites)).toEqual(sites)
    })

  it("ignores external references and does not enter reference siblings", () => {
    const document = { a: { $ref: "other.json#/a" }, b: { $ref: "#/b", c: { $ref: "#/missing" } }, d: null }
    expect(cutsOf(document)).toEqual({ cut: [["b"]], broken: [] })
  })

  it("handles non-object roots", () => {
    expect(cutsOf("text")).toEqual({ cut: [], broken: [] })
  })
})
