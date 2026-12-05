import { defineRule, getObject, isObject } from "@aspec/lint-core"
import { graphapiKinds, type KindNode, type KindTree } from "@aspec/lint-kinds"
import { describe, expect, it } from "vite-plus/test"
import { protoFixture, runRules, treeOf, walkLines } from "../../test/tree.ts"
import { followsReferences, inert, positionsBelow } from "./reach.ts"

const treeWith = (root: KindNode): KindTree => ({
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
    const leaf: KindNode = { kind: "test:Leaf", deref: false }
    expect(followsReferences(treeWith({ kind: "", "/a": { kind: "test:A" } }))).toBe(true)
    expect(followsReferences(treeWith({ kind: "", "/a": { ...leaf, refSiblings: true } }))).toBe(true)
    expect(followsReferences(treeWith({ "/a": { select: () => leaf } }))).toBe(true)
    // structural positions never follow; the array variant and the base are positions too
    const recursive: {
      kind: string
      onArray: KindNode
      base: KindNode
      "/x"?: KindNode | undefined
      "/self"?: KindNode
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
    const leaf: KindNode = { kind: "test:Leaf", deref: false }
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
