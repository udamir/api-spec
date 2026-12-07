import { defineRule, getObject, isObject } from "../../../src/core/index.ts"
import { graphapiKinds, kindsOf, type TreeNode, type EngineTree } from "../../../src/kinds/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { modelFixture, protoFixture, runRules, treeOf, walkLines } from "../tree.ts"
import { SCHEMA_POSITIONS } from "../../../src/engine/tree/examples.ts"
import { deadPositions, followsReferences, inert, positionsBelow } from "../../../src/engine/tree/reach.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"
import { programFor, schemaPositions, TreeRun } from "../../../src/engine/tree/run.ts"
import { Sink } from "../../../src/engine/sink.ts"

const treeWith = (root: TreeNode): EngineTree => ({
  id: "test@1",
  family: "unknown",
  version: "1",
  prefix: "test",
  root,
  kinds: new Map(),
  revision: 0,
})

describe("followsReferences", () => {
  it("is false for the trees that only collect references (ProtoAPI, GraphAPI)", () => {
    const proto = treeOf(protoFixture())
    expect(proto?.family).toBe("protoapi")
    if (proto !== undefined) expect(followsReferences(proto)).toBe(false)
    expect(followsReferences(graphapiKinds())).toBe(false)
  })

  it("is true for a tree with a kind node that dereferences, a schema applicator or a value-picked position", () => {
    const openapi = treeOf({ openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {} })
    expect(openapi?.family).toBe("openapi")
    if (openapi !== undefined) expect(followsReferences(openapi)).toBe(true)
    const leaf: TreeNode = { kind: "test:Leaf", deref: false }
    expect(followsReferences(treeWith({ kind: "", "/a": { kind: "test:A" } }))).toBe(true)
    expect(followsReferences(treeWith({ kind: "", "/a": { ...leaf, refSiblings: true } }))).toBe(true)
    expect(followsReferences(treeWith({ "/a": { select: () => leaf } }))).toBe(true)
    // structural positions never follow; the array variant and the base are positions too
    const recursive: {
      kind: string
      onArray: TreeNode
      base: TreeNode
      "/x"?: TreeNode | undefined
      "/self"?: TreeNode
    } = {
      kind: "",
      "/x": undefined,
      onArray: leaf,
      base: leaf,
    }
    recursive["/self"] = recursive
    expect(followsReferences(treeWith(recursive))).toBe(false)
    expect(positionsBelow(recursive)).toEqual([recursive, leaf, leaf])
  })
})

describe("the walk memo", () => {
  it("is not kept for a tree that follows no references: an object at two positions is visited at both", () => {
    const proto = protoFixture()
    const services = getObject(proto, "services") ?? {}
    const [name = "", service] = Object.entries(services)[0] ?? []
    const shared = { ...(isObject(proto) ? proto : {}), services: { ...services, [`${name}Copy`]: service } }
    const copies = walkLines(shared).filter((line) => line.includes(`${name}Copy`))
    expect(copies.length).toBeGreaterThan(0)
  })
})

describe("inert positions", () => {
  it("are structural positions without a kind node at or below them", () => {
    const leaf: TreeNode = { kind: "test:Leaf", deref: false }
    expect(inert({ kind: "", "/a": { kind: "" } })).toBe(true)
    expect(inert({ kind: "", "/a": { kind: "", "/b": leaf } })).toBe(false)
    expect(inert({ kind: "", "/a": { select: () => undefined } })).toBe(false)
  })

  it("end the walk at a kind node whose members are inert: the members of a ProtoAPI field are not read", () => {
    let reads = 0
    const field = new Proxy(
      { type: "string", items: { $ref: "#/components/messages/M" } },
      { ownKeys: (target) => (reads++, Reflect.ownKeys(target)) },
    )
    const doc = { protoapi: "0.1.0", components: { messages: { M: { title: "M", properties: { f: field } } } } }
    expect(walkLines(doc, { tree: treeOf(protoFixture()) })).toContain(
      "proto:Field - Field /components/messages/M/properties/f",
    )
    expect(reads).toBe(0)
    // a path rule still reaches them
    const seen: unknown[] = []
    const every = defineRule({
      id: "every",
      severity: "hint",
      paths: { protoapi: { "/**": { visit: (node) => void seen.push(node.value) } } },
    })
    runRules([every], doc, { tree: treeOf(protoFixture()) })
    expect(seen).toContain(field.items)
  })
})

const fixtures: readonly (readonly [string, unknown, EngineTree | undefined])[] = [
  "oas2.yaml",
  "oas30.yaml",
  "oas31.yaml",
  "oas32.yaml",
  "asyncapi2.yaml",
  "asyncapi3.yaml",
].map((name): readonly [string, unknown, EngineTree | undefined] => {
  const data = modelFixture(name)
  return [name, data, treeOf(data)]
})

describe("probe walks", () => {
  it("skip the positions below which no target kind can be, with the same schema positions", () => {
    const unpruned = [treeRule(SCHEMA_POSITIONS)]
    for (const [name, data, tree] of fixtures) {
      if (tree === undefined) throw new Error(`no tree for ${name}`)
      const run = new TreeRun(
        { rules: unpruned, tree, root: data, sink: new Sink(), sinkTree: "model-raw" },
        programFor(unpruned, tree),
      )
      run.run()
      const expected = run.contexts[0]?.state
      const got = schemaPositions(data, tree)
      expect(got.length, name).toBeGreaterThan(0)
      expect(
        got.map((p) => [p.path, p.value]),
        name,
      ).toEqual(
        (Array.isArray(expected) ? expected : []).map((p: { path: unknown; value: unknown }) => [p.path, p.value]),
      )
    }
  })

  it("never skip a value-picked position, and skip the rest of a tree no visited kind can be in", () => {
    const leaf: TreeNode = { kind: "test:Leaf", deref: false }
    const site: TreeNode = { kind: "test:Site", "/x": leaf }
    const picked: TreeNode = { kind: "", "/p": { select: () => leaf }, "/q": { "/r": leaf }, "/s": site }
    const tree = { ...treeWith(picked), kinds: kindsOf(picked, "test") }
    const dead = deadPositions(tree, new Set(["test:Other"]))
    expect(dead.has(picked)).toBe(false)
    expect(dead.has(leaf)).toBe(true)
    expect(dead.has(site)).toBe(true)
    expect(deadPositions(tree, new Set(["test:Leaf"])).size).toBe(0)
    // a `$ref` site is visited when the reference kind is
    expect(deadPositions(tree, new Set(["test:Reference"])).has(site)).toBe(false)
  })
})

const plain = treeRule(defineRule({ id: "plain", severity: "hint", paths: { unknown: { "/a": {} } } }))
const followed = treeRule(
  defineRule({ id: "followed", severity: "hint", follow: "resolved", paths: { unknown: { "/a": {} } } }),
)

const followingRun = (rules: Parameters<typeof programFor>[0]): TreeRun =>
  new TreeRun(
    {
      rules,
      tree: undefined,
      root: { a: { $ref: "#/b" }, b: {} },
      sink: new Sink(),
      sinkTree: "model-raw",
      follow: {},
    },
    programFor(rules, treeWith({})),
  )

describe("references followed in a walk", () => {
  it('only for a program with `follow: "resolved"` positions', () => {
    expect(followingRun([plain]).walker.followWalk).toBeNull()
    expect(followingRun([plain, followed]).walker.followWalk).not.toBeNull()
  })
})

describe("a tree run", () => {
  it("keeps the host data of converted Spectral rules", () => {
    const host = { converted: true }
    const run = new TreeRun(
      { rules: [plain], tree: undefined, root: {}, sink: new Sink(), sinkTree: "resolved", spectral: host },
      programFor([plain], treeWith({})),
    )
    expect(run.spectral).toBe(host)
  })
})
