import type { JsonPath } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { QueryPlan } from "../../src/query/plan.ts"
import type { RunOptions } from "../../src/query/types.ts"

interface Hit {
  readonly expression: number
  readonly path: JsonPath
  readonly value: unknown
  readonly replayed: boolean
}

const run = (expressions: string[], root: unknown, options?: RunOptions): Hit[] => {
  const hits: Hit[] = []
  new QueryPlan(expressions).run(
    root,
    (expression, path, value, replayed) => hits.push({ expression, path, value, replayed }),
    options,
  )
  return hits
}
const unflagged = (hit: Hit): Omit<Hit, "replayed"> => ({
  expression: hit.expression,
  path: hit.path,
  value: hit.value,
})
const paths = (expressions: string[], root: unknown, options?: RunOptions): string[] =>
  run(expressions, root, options).map((hit) => `${hit.expression}:${JSON.stringify(hit.path)}`)

const doc = {
  info: { title: "t", version: "1" },
  paths: {
    "/a": { get: { tags: ["x"], parameters: [{ in: "query", name: "q" }] }, post: { tags: [] } },
    "/b": {
      get: {
        parameters: [
          { in: "header", name: "h" },
          { in: "query", name: "r" },
        ],
      },
    },
  },
  list: [{ id: 1 }, { id: 2 }, { id: 3 }],
}

describe("QueryPlan", () => {
  it("matches every expression in one walk, in document order", () => {
    expect(paths(["$.paths[*][get,post]", "$..parameters[?(@.in === 'query')].name"], doc)).toEqual([
      '0:["paths","/a","get"]',
      '1:["paths","/a","get","parameters",0,"name"]',
      '0:["paths","/a","post"]',
      '0:["paths","/b","get"]',
      '1:["paths","/b","get","parameters",1,"name"]',
    ])
  })

  it("delivers values by identity and a fresh path per match", () => {
    const hits = run(["$.paths[*].get", "$.paths[*].get"], doc)
    expect(hits.map((hit) => hit.value)).toEqual([
      doc.paths["/a"].get,
      doc.paths["/a"].get,
      doc.paths["/b"].get,
      doc.paths["/b"].get,
    ])
    expect(hits[0]?.value).toBe(doc.paths["/a"].get)
    expect(new Set(hits.map((hit) => hit.path)).size).toBe(4)
  })

  it("reports fixed paths first, looked up as nimma does", () => {
    expect(
      paths(["$.paths[*]", "$.info.title", "$", "$.list.0", "$.list[1]", "$.info.none", "$.info.title.x"], doc),
    ).toEqual(['1:["info","title"]', "2:[]", '3:["list","0"]', '4:["list",1]', '0:["paths","/a"]', '0:["paths","/b"]'])
    expect(run(["$.info.title^", "$.info.title~", "$.info^^"], doc)).toEqual([
      { expression: 0, path: ["info"], value: doc.info, replayed: false },
      { expression: 1, path: ["info", "title"], value: "title", replayed: false },
    ])
  })

  it("matches only `$` on a root that is not an object or array, as Spectral's runner does", () => {
    expect(run(["$", "$.a", "$..*"], "text")).toEqual([{ expression: 0, path: [], value: "text", replayed: false }])
    expect(new QueryPlan(["$"]).run(1, () => undefined)).toEqual({ visited: 0, replayed: 0 })
  })

  it("reports the root and every container for `$..`", () => {
    expect(paths(["$.."], { a: { b: 1 }, c: [2, { d: 3 }] })).toEqual(["0:[]", '0:["a"]', '0:["c"]', '0:["c",1]'])
  })

  it("applies ^ and ~ to walked matches", () => {
    expect(run(["$.list[*].id^", "$.list[*]~", "$.list[*]^^^", "$[*]^~"], { list: [{ id: 1 }] })).toEqual([
      { expression: 3, path: [], value: undefined, replayed: false },
      { expression: 1, path: ["list", 0], value: 0, replayed: false },
      { expression: 0, path: ["list", 0], value: { id: 1 }, replayed: false },
    ])
  })

  it("compares member names with keys as strings, except nimma's exact steps", () => {
    const data = { a: [{ b: 1 }], o: { "0": { b: 2 } } }
    expect(paths(["$..[0].b", "$..['0'].b"], data)).toEqual([
      '0:["a",0,"b"]',
      '1:["a",0,"b"]',
      '0:["o","0","b"]',
      '1:["o","0","b"]',
    ])
    expect(paths(["$..[0]..b", "$..['0']..b"], data)).toEqual(['0:["a",0,"b"]', '1:["o","0","b"]'])
    expect(paths(["$..['0'].b"], data)).toEqual(['0:["a",0,"b"]', '0:["o","0","b"]'])
    expect(paths(["$.o[0,'1'].b", "$.o['0'].b", "$.o[0,'2'].b"], data)).toEqual([
      '1:["o","0","b"]',
      '0:["o","0","b"]',
      '2:["o","0","b"]',
    ])
  })

  it("runs jsonpath-plus expressions in their own walk, with string paths and without zones", () => {
    const data = { k: { x: [{ y: 1 }] }, a: { y: 2 } }
    expect(paths(["$['k','a']", "$.k.x..*..y"], data)).toEqual(['1:["k","x","0","y"]', '0:["k"]', '0:["a"]'])
    expect(paths(["$['a','k']"], data)).toEqual(['0:["a"]', '0:["k"]'])
    expect(paths(["$.*..y"], data)).toEqual([])
  })

  it("restricts nimma's walk to its traversal zones except below objects the caller declares frozen", () => {
    const data = { k: { x: 1, y: 2 }, a: 3 }
    const expressions = ["$['a','k']", "$.k['y','x']"]
    expect(new QueryPlan(expressions).zoned).toBe(true)
    expect(new QueryPlan(["$..a", "$.k['y','x']"]).zoned).toBe(false)
    expect(paths(expressions, data)).toEqual(['0:["a"]', '0:["k"]', '1:["k","y"]', '1:["k","x"]'])
    const frozenK = { frozen: (node: object) => node === data.k }
    expect(paths(expressions, data, frozenK)).toEqual(['0:["a"]', '0:["k"]', '1:["k","x"]', '1:["k","y"]'])
    expect(paths(expressions, data, { frozen: () => true })).toEqual([
      '0:["k"]',
      '1:["k","x"]',
      '1:["k","y"]',
      '0:["a"]',
    ])
  })

  it("evaluates filters with nimma's context and pre-checks", () => {
    const data = { a: { b: { c: 1 }, n: null, s: "x" }, z: { b: { c: 2 } } }
    expect(paths(["$..[?(@parent && @parent.b && @parent.b.c === 1)]"], data)).toEqual(['0:["a","b","c"]'])
    expect(paths(["$..[?(@property === 'b' && @.c > 1)]"], data)).toEqual(['0:["z","b"]'])
    expect(paths(["$..[?(@.c)]", "$..[?(@ === 'x')]"], data)).toEqual(['0:["a","b"]', '1:["a","s"]', '0:["z","b"]'])
    expect(paths([`$..[?(@path === "$['z']['b']")]`], data)).toEqual(['0:["z","b"]'])
  })

  it("evaluates nimma's misplaced filters on the matched node", () => {
    const data = { a: { b: { x: 1 } }, k: { b: { y: 1 } } }
    expect(paths(["$[?(@.x)].b", "$[?(@.b)].b"], data)).toEqual(['0:["a","b"]'])
  })

  it("selects slices, with nimma's length source for negative bounds", () => {
    const data = { a: { x: [10, 11, 12] }, b: [1, 2, 3, 4] }
    expect(paths(["$.b[1:3]", "$.b[-1:]", "$.b[::2]"], data)).toEqual([
      '2:["b",0]',
      '0:["b",1]',
      '0:["b",2]',
      '2:["b",2]',
      '1:["b",3]',
    ])
    // nimma reads the length of `a` (the value at the slice's iteration position), not of `x`
    expect(paths(["$.a..x[-1:]"], data)).toEqual([])
    expect(paths(["$.a[0:1]", "$.a[1:]"], { a: { "0": 1, "1": 2 } })).toEqual([])
    // a first-step negative slice followed by more steps: nimma reads the length of the matched node's parent
    expect(
      paths(
        ["$[-1:][1]", "$[(@.length-1)]..*", "$[-1:]"],
        [
          [5, 6, 9],
          [7, 8],
        ],
      ),
    ).toEqual(["2:[1]", "1:[1,0]", "0:[1,1]", "1:[1,1]"])
    expect(paths(["$[-1:].b", "$..[-1:].b"], { a: { b: [1, 2] } })).toEqual([])
    expect(
      paths(
        ["$[0:1][0]"],
        [
          [5, 6, 9],
          [7, 8],
        ],
      ),
    ).toEqual(["0:[0,0]"])
    // nimma: deep slices, and slices inside the inverted suffix that are not last, never match
    expect(
      paths(["$[*]..*[(@.length-1)][1]", "$.b..[0:2]", "$.a..x[0:2].y"], { a: { x: [{ y: 1 }] }, b: [[1, [2, 3]]] }),
    ).toEqual([])
    expect(paths(["$.a..x[-1:]"], { a: [{ x: [1] }] })).toEqual(['0:["a",0,"x",0]'])
    expect(paths(["$.a..x[-1:]"], { a: { x: [1, 2], length: 2 } })).toEqual(['0:["a","x",1]'])
  })

  it("handles more filters at one node than a bit mask holds", () => {
    const expressions = Array.from({ length: 32 }, (_, i) => `$[?(@.v === ${i})]`)
    const data = { a: { v: 3 }, b: { v: 31 }, c: { v: 99 } }
    expect(paths(expressions, data)).toEqual(['3:["a"]', '31:["b"]'])
  })

  it("ignores inherited enumerable members", () => {
    const data: Record<string, unknown> = Object.create({ inherited: { y: 1 } }) as Record<string, unknown>
    data["own"] = { y: 2 }
    expect(paths(["$..y"], data)).toEqual(['0:["own","y"]'])
  })

  it("guards against cycles on request", () => {
    const cyclic: Record<string, unknown> = { name: "root" }
    cyclic["self"] = { back: cyclic, name: "child" }
    expect(paths(["$..name"], cyclic, { circular: true })).toEqual(['0:["name"]', '0:["self","name"]'])
  })

  it("counts visited nodes and builds states lazily", () => {
    const plan = new QueryPlan(["$.paths[*].get", "$.x[?(@)]"])
    expect(plan.stateCount).toBe(0)
    expect(plan.run(doc, () => undefined).visited).toBe(6)
    expect(plan.stateCount).toBeGreaterThan(0)
    expect(plan.expressions.map((expression) => expression.source)).toEqual(["$.paths[*].get", "$.x[?(@)]"])
  })
})

describe("shared-subtree replay", () => {
  const shared = { s: { x: { y: 1 }, z: [{ y: 2 }] } }
  const tree = { a: shared, b: { c: shared }, d: shared }
  const isShared = (node: object): boolean => node === shared || node === shared.s

  it("replays the matches below shared nodes, flagged", () => {
    const expressions = ["$..y", "$..x^", "$..z[*]~", "$..s"]
    const walked = run(expressions, tree)
    const replayed = run(expressions, tree, { shared: isShared })
    expect(replayed.map(unflagged)).toEqual(walked.map(unflagged))
    expect(replayed.filter((hit) => hit.replayed).length).toBeGreaterThan(0)
    expect(replayed.filter((hit) => hit.replayed).every((hit) => JSON.stringify(hit.path).startsWith('["'))).toBe(true)
    expect(new QueryPlan(expressions).run(tree, () => undefined, { shared: isShared }).replayed).toBe(10)
  })

  it("does not record matches that reach above the shared node", () => {
    const expressions = ["$..y^^^", "$..x^^~", "$..s~", "$..y^^^^"]
    const walked = run(expressions, tree)
    const replayed = run(expressions, tree, { shared: isShared })
    expect(replayed.map(unflagged)).toEqual(walked.map(unflagged))
  })

  it("replays string paths of jsonpath-plus expressions", () => {
    const expressions = ["$..s.x..y"]
    const replayed = run(expressions, tree, { shared: isShared })
    expect(replayed.map((hit) => hit.path)).toEqual(run(expressions, tree).map((hit) => hit.path))
    expect(replayed.some((hit) => hit.replayed)).toBe(true)
  })

  it("records a node once per automaton state", () => {
    const expressions = ["$..y", "$.b.c[*].y"]
    const replayed = run(expressions, tree, { shared: isShared })
    expect(replayed.map(unflagged)).toEqual(run(expressions, tree).map(unflagged))
  })

  it("is off when a filter reads where the node is", () => {
    const hits = run(["$..[?(@parentProperty === 's')]"], tree, { shared: isShared })
    expect(hits.every((hit) => !hit.replayed)).toBe(true)
  })

  it("drops recordings cut by the cycle guard", () => {
    const loop: Record<string, unknown> = { y: 0 }
    loop["self"] = loop
    const cyclic = { a: loop, b: loop }
    const options = { shared: (node: object) => node === loop, circular: true }
    expect(paths(["$..y"], cyclic, options)).toEqual(['0:["a","y"]', '0:["b","y"]'])
  })
})
