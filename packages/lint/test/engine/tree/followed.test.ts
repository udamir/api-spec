import { parseDocument } from "../../../src/parse/index.ts"
import {
  defineRule,
  isObjectLike,
  toPointer,
  type JsonPath,
  type NodeView,
  type PathTree,
} from "../../../src/core/index.ts"
import { dereferenceSync } from "api-ref-bundler"
import { GRAPH_OPTIONS } from "../../../src/resolve/bundle.ts"
import { bundle } from "../../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { generatedDocuments } from "../../support/followed-documents.ts"
import { Sink } from "../../../src/engine/sink.ts"
import type { FollowOptions } from "../../../src/engine/tree/follow-walk.ts"
import {
  documentSites,
  isRefNode,
  localTokens,
  pointerLocation,
  referenceLoops,
  References,
  scanSites,
} from "../../../src/engine/tree/followed.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"
import { runTree } from "../../../src/engine/tree/run.ts"

interface Visit {
  readonly path: string
  readonly written: string
  readonly value: unknown
  readonly followed: boolean
}

/** Runs one rule with a path tree on a document of no known API type; returns its visits and the sink. */
const walk = (
  root: unknown,
  paths: (visit: (node: NodeView) => void) => PathTree,
  options: { follow?: FollowOptions; ruleFollow?: "resolved" | "written" } = {},
): { visits: Visit[]; sink: Sink } => {
  const visits: Visit[] = []
  const visit = (node: NodeView): void =>
    void visits.push({
      path: toPointer(node.path),
      written: toPointer(node.writtenPath),
      value: node.value,
      followed: node.followed,
    })
  const rule = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      follow: options.ruleFollow ?? "resolved",
      paths: { unknown: paths(visit) },
    }),
  )
  const sink = new Sink()
  runTree({
    rules: [rule],
    tree: undefined,
    root,
    sink,
    sinkTree: "model-raw",
    ...(options.follow === undefined ? { follow: {} } : { follow: options.follow }),
  })
  return { visits, sink }
}

const everywhere = (visit: (node: NodeView) => void): PathTree => ({
  visit,
  "/*": { visit },
  "/**": { "/*": { visit } },
})

const paths = (visits: readonly Visit[]): string[] => visits.map((v) => v.path)

const leaves = (visit: (node: NodeView) => void): PathTree => ({ "/**": { "/leaf": { visit }, "/n": { visit } } })

const atA = (visit: (node: NodeView) => void): PathTree => ({ "/a": { visit } })

const noSites = (): ReturnType<typeof scanSites> => []

describe("followed path rules", () => {
  it("continue into a $ref's target at the site's path, written where the target is", () => {
    const root = { a: { $ref: "#/defs/x", description: "ignored" }, defs: { x: { type: "string" } } }
    const { visits } = walk(root, (visit) => ({ "/a": { "/type": { visit } } }))
    expect(visits).toEqual([{ path: "/a/type", written: "/defs/x/type", value: "string", followed: true }])
  })

  it("see a $ref the dereference keeps (an ancestor, a cycle, an external or missing target) as written", () => {
    const root = {
      self: { $ref: "#/self" },
      a: { x: { $ref: "#/b" } },
      b: { y: { $ref: "#/a" } },
      ext: { $ref: "other.json#/a" },
      gone: { $ref: "#/nowhere" },
      bad: { $ref: "#a" },
      root: { $ref: "#" },
    }
    const { visits } = walk(root, (visit) => ({ "/*": { visit, "/*": { visit } } }))
    expect(paths(visits)).toEqual([
      "/self",
      "/self/$ref",
      "/a",
      "/a/x",
      "/b",
      "/b/y",
      "/ext",
      "/ext/$ref",
      "/gone",
      "/gone/$ref",
      "/bad",
      "/bad/$ref",
      "/root",
      "/root/$ref",
    ])
    expect(visits.every((v) => v.path === v.written)).toBe(true)
  })

  it("follow chains of references and keep the raw content of a pointer through a $ref's own members", () => {
    const root = {
      chain: { $ref: "#/c1" },
      c1: { $ref: "#/c2" },
      c2: { v: 1 },
      through: { $ref: "#/sib/inner" },
      sib: { $ref: "#/c2", inner: { $ref: "#/c2" } },
      via: { $ref: "#/c1/v" },
    }
    const { visits } = walk(root, (visit) => ({
      "/chain": { visit },
      "/through": { visit, "/*": { visit } },
      "/via": { visit },
    }))
    expect(visits.map((v) => [v.path, v.written])).toEqual([
      ["/chain", "/c2"],
      // the pointer crosses the `$ref` object `/sib`: its member is raw data, its `$ref` is not followed
      ["/through", "/sib/inner"],
      ["/through/$ref", "/sib/inner/$ref"],
      // the pointer leaves the document through `/c1`: the graph finds the member of the target
      ["/via", "/c2/v"],
    ])
  })

  it("keep the site of a chain of references that loops (no content), as written", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: { $ref: "#/b" } }
    const { visits } = walk(root, (visit) => ({ "/a": { visit, "/$ref": { visit } } }))
    expect(visits.map((v) => [v.path, v.written])).toEqual([
      ["/a", "/a"],
      ["/a/$ref", "/a/$ref"],
    ])
  })

  it("replay what was recorded below a target reached again, as nested recordings", () => {
    const root = {
      p: { $ref: "#/s" },
      q: { $ref: "#/s" },
      r: { $ref: "#/t" },
      s: { inner: { $ref: "#/t" }, n: 1 },
      t: { leaf: true },
    }
    const replayed = walk(root, leaves)
    const walked = walk(root, leaves, { follow: { replay: false } })
    expect(paths(replayed.visits)).toEqual(paths(walked.visits))
    expect(paths(replayed.visits)).toEqual([
      "/p/inner/leaf",
      "/p/n",
      "/q/inner/leaf",
      "/q/n",
      "/r/leaf",
      "/s/inner/leaf",
      "/s/n",
      "/t/leaf",
    ])
    expect(replayed.visits.find((v) => v.path === "/q/inner/leaf")?.written).toBe("/t/leaf")
  })

  it("give each extra root of a rule a position of its own", () => {
    const root = { a: { b: 1, c: 2 } }
    const seen: string[] = []
    const visitor =
      (name: string) =>
      (node: NodeView): void =>
        void seen.push(`${name}${toPointer(node.path)}`)
    const roots = {
      unknown: [{ "/a": { "/b": { visit: visitor("1") } } }, { "/a": { "/*": { visit: visitor("2") } } }],
    }
    const rule = { ...treeRule(defineRule({ id: "r", severity: "hint" })), roots }
    runTree({ rules: [rule], tree: undefined, root, sink: new Sink(), sinkTree: "model-raw" })
    // an exact key of one root does not hide the `"/*"` of the other
    expect(seen).toEqual(["1/a/b", "2/a/b", "2/a/c"])
  })

  it("see every $ref as written without a follow option, and written rules always do", () => {
    const root = { a: { $ref: "#/b" }, b: { k: 1 } }
    const rule = treeRule(
      defineRule({ id: "x", severity: "hint", follow: "resolved", paths: { unknown: { "/a": {} } } }),
    )
    runTree({ rules: [rule], tree: undefined, root, sink: new Sink(), sinkTree: "model-raw" })
    expect(walk(root, atA, { ruleFollow: "written" }).visits[0]?.value).toBe(root.a)
  })

  it("do not see members a bundle hoisted into the entry's own objects", () => {
    const entry = { defs: { own: 1 }, a: { $ref: "other.json" } }
    const data = { defs: { own: 1, hoisted: { $ref: "#/defs/own" } }, a: { k: 2 } }
    const { visits } = walk(data, (visit) => ({ "/**": { "/*": { visit } }, "/*": { visit } }), { follow: { entry } })
    expect(paths(visits)).toEqual(["/defs", "/defs/own", "/a", "/a/k"])
    const only = walk(data, (visit) => ({ "/defs": { "/own": { visit } } }), { follow: { entry } })
    expect(paths(only.visits)).toEqual(["/defs/own"])
  })

  it("split a state with written and followed positions at a $ref object", () => {
    const root = { a: { $ref: "#/b" }, b: { k: 1 }, c: { $ref: "#/c" } }
    const visits: string[] = []
    const probe =
      (name: string) =>
      (node: NodeView): void =>
        void visits.push(`${name} ${toPointer(node.path)} ${toPointer(node.writtenPath)}`)
    const rules = [
      treeRule(
        defineRule({
          id: "w",
          severity: "hint",
          paths: { unknown: { "/*": { visit: probe("w"), "/*": { visit: probe("w") } } } },
        }),
      ),
      treeRule(
        defineRule({
          id: "f",
          severity: "hint",
          follow: "resolved",
          paths: { unknown: { "/*": { visit: probe("f"), "/*": { visit: probe("f") } } } },
        }),
      ),
    ]
    runTree({ rules, tree: undefined, root, sink: new Sink(), sinkTree: "model-raw", follow: {} })
    expect(visits).toEqual([
      "w /a /a",
      "f /a /b",
      "f /a/k /b/k",
      "w /a/$ref /a/$ref",
      "w /b /b",
      "f /b /b",
      "w /b/k /b/k",
      "f /b/k /b/k",
      "w /c /c",
      "f /c /c",
      "w /c/$ref /c/$ref",
      "f /c/$ref /c/$ref",
    ])
  })

  it("apply a path node's `kinds` filter below a followed target, where no node has a kind", () => {
    const root = { a: { $ref: "#/b" }, b: { k: 1 } }
    const { visits } = walk(root, (visit) => ({
      "/a": { "/k": { visit, kinds: ["oas:Schema"] } },
      "/b": { "/k": { visit } },
    }))
    expect(paths(visits)).toEqual(["/b/k"])
  })

  it("report at the written path of a followed node", () => {
    const root = { a: { $ref: "#/b" }, b: { k: 1 } }
    const rule = treeRule(
      defineRule({
        id: "r",
        severity: "warn",
        follow: "resolved",
        paths: { unknown: { "/a": { "/k": { visit: (_node, ctx) => ctx.report({ message: "m" }) } } } },
      }),
    )
    const sink = new Sink()
    runTree({ rules: [rule], tree: undefined, root, sink, sinkTree: "model-raw", follow: {} })
    expect(sink.results.map((r) => r.path)).toEqual([["b", "k"]])
  })

  it("take the stem graph's sites from the host", () => {
    const root = { a: { x: { $ref: "#/b" } }, b: { y: { $ref: "#/a" } } }
    const { visits } = walk(root, (visit) => ({ "/a": { "/x": { visit, "/*": { visit } } } }), {
      follow: { sites: noSites },
    })
    // without the sites the stem graph has no cycle: the dereference in progress stops it one level down
    expect(paths(visits)).toEqual(["/a/x", "/a/x/y"])
  })
})

describe("References", () => {
  it("parse local pointers as api-ref-bundler does", () => {
    expect(localTokens("#")).toEqual([])
    expect(localTokens("#/a~1b/c~0d/%7Be%7D")).toEqual(["a/b", "c~d", "{e}"])
    expect(localTokens("#/%E0%A4%A")).toBeUndefined()
    expect(localTokens("#/a~2")).toBeUndefined()
    expect(localTokens("#a")).toBeUndefined()
    expect(localTokens("other.json#/a")).toBeUndefined()
    expect(isRefNode({ $ref: 1 })).toBe(false)
    expect(isRefNode([])).toBe(false)
  })

  it("stop at array indexes out of range and at unsafe keys", () => {
    const root = { list: [{ k: 1 }], o: { constructor: 1 } }
    const refs = new References({ root, active: () => false })
    expect(refs.follow({ $ref: "#/list/0" }, ["x"])?.written).toEqual(["list", "0"])
    expect(refs.follow({ $ref: "#/list/1" }, ["x"])).toBeNull()
    expect(refs.follow({ $ref: "#/list/a" }, ["x"])).toBeNull()
    expect(refs.follow({ $ref: "#/o/constructor" }, ["x"])).toBeNull()
  })

  it("keep a $ref to an object whose dereference is in progress", () => {
    const root = { a: { k: 1 } }
    const refs = new References({ root, active: (value) => value === root.a })
    expect(refs.follow({ $ref: "#/a" }, ["x"])).toBeNull()
  })

  it("follow pointers through $ref objects with siblings as the graph resolves them", () => {
    const root = {
      s: { $ref: "#/t", own: { v: 1 } },
      t: { other: 2 },
      loop: { $ref: "#/loop/own", own: { w: 3 } },
      deep: { $ref: "#/loop", x: 1 },
      knot: { $ref: "#/knot/own/v", own: { v: 5 } },
      loop2: { $ref: "#/loop2/x" },
      ext: { $ref: "x.json" },
      miss: { $ref: "#/nothing" },
    }
    const refs = new References({ root, active: () => false })
    expect(refs.follow({ $ref: "#/s/other" }, ["x"])?.written).toEqual(["t", "other"])
    expect(refs.follow({ $ref: "#/s/missing" }, ["x"])).toBeNull()
    // api-ref-bundler's dereference gives `3` there (checked with `dereferenceSync`)
    expect(refs.follow({ $ref: "#/deep/own/w" }, ["x"])).toEqual({
      value: 3,
      written: ["loop", "own", "w"],
      raw: true,
      chain: null,
    })
    expect(refs.follow({ $ref: "#/deep/x/y" }, ["x"])).toBeNull()
    // a `$ref` that loops back through itself: its sibling member is the content
    expect(refs.follow({ $ref: "#/knot/own/v" }, ["x"])?.value).toBe(5)
    expect(refs.follow({ $ref: "#/knot/other" }, ["x"])).toBeNull()
    for (const ref of ["#/loop2/y", "#/ext/k", "#/miss/k"]) expect(refs.follow({ $ref: ref }, ["x"])).toBeNull()
  })

  it("keep a site under a pointer reachable from its target (the stem graph)", () => {
    const root = {
      a: { x: { $ref: "#/a/x/y" }, z: { $ref: "#/b" } },
      b: { w: { $ref: "#/a/z" } },
      s: { $ref: "#/s/t" },
    }
    const refs = new References({ root, active: () => false })
    expect(refs.follow(root.a.z, ["a", "z"])).toBeNull()
    // a chain to a kept `$ref` object: that object, raw
    expect(refs.follow(root.b.w, ["b", "w"])).toEqual({ value: root.a.z, written: ["a", "z"], raw: true, chain: null })
  })

  it("walk the stem graph from a target through shared successors once", () => {
    const root = {
      x: { s1: { $ref: "#/a" }, s2: { $ref: "#/b" } },
      a: { s: { $ref: "#/c" } },
      b: { s: { $ref: "#/c" } },
      c: { k: 1 },
      z: { w: { $ref: "#/c" } },
    }
    const refs = new References({ root, active: () => false })
    expect(refs.follow({ $ref: "#/x" }, ["z"])?.written).toEqual(["x"])
  })

  it("resolve pointers as the reference graph does, and find chains that loop", () => {
    const root = { a: { $ref: "#/b" }, b: { k: 1 }, l1: { $ref: "#/l2" }, l2: { $ref: "#/l1" } }
    expect(pointerLocation(root, ["a", "k"])).toEqual(["b", "k"])
    expect(pointerLocation(root, ["l1", "x"])).toBeUndefined()
    expect(referenceLoops(root, root.l1)).toBe(true)
    expect(referenceLoops(root, root.a)).toBe(false)
  })

  it("cache the pointers of local references and the sites of a document", () => {
    for (let i = 0; i < 5000; i++) localTokens(`#/x${i}`)
    expect(localTokens("#/x1")).toEqual(["x1"])
    expect(documentSites(1)).toEqual([])
    const root = { a: { b: { $ref: "#/c" } }, c: {}, d: { e: 1 } }
    expect(documentSites(root, () => [{ location: ["a", "b"], ref: "#/c" }])).toBe(documentSites(root))
  })

  it("scan every $ref site once", () => {
    const shared = { $ref: "#/a" }
    expect(scanSites({ a: [shared, shared], b: { c: { $ref: "#/b" } } })).toEqual([
      { location: ["a", "0"], ref: "#/a" },
      { location: ["b", "c"], ref: "#/b" },
    ])
  })
})

const describeValue = (value: unknown): string =>
  isObjectLike(value) ? (Array.isArray(value) ? `[${value.length}]` : Object.keys(value).join(",")) : String(value)

/** Every node of the resolved tree, in pre-order. */
const resolvedNodes = (value: unknown, path: JsonPath, out: string[]): string[] => {
  out.push(`${toPointer(path)} ${describeValue(value)}`)
  if (isObjectLike(value))
    for (const key of Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value))
      resolvedNodes(Reflect.get(value, key), [...path, key], out)
  return out
}

describe("the followed walk against a dereference of the bundle", () => {
  it("meets every node of the dereferenced document on generated documents", async () => {
    for (const [name, data] of generatedDocuments(150)) {
      const id = `/g/${name}.json`
      const bundled = await bundle(parseDocument(JSON.stringify(data), id), {
        readFile: () => Promise.reject(new Error("no files")),
        parse: (text, uri) => parseDocument(text, uri),
      })
      const dereferenced = dereferenceSync(id, new Map([[id, bundled.document.data]]), GRAPH_OPTIONS)
      const expected = resolvedNodes(dereferenced, [], [])
      const got = walk(bundled.document.data, everywhere).visits.map((v) => `${v.path} ${describeValue(v.value)}`)
      expect(got, name).toEqual(expected)
    }
  })
})
