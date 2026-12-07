import { describe, expect, it } from "vite-plus/test"
import { BUILTIN_TREES, kindRuleFor } from "../../src/kinds/builders.ts"
import { BUILTIN_REVISION, builtinTree, graphapiKinds, kindsOf } from "../../src/kinds/catalog.ts"
import { emitKinds, picksOf } from "../../src/kinds/emit.ts"
import { rule } from "../../src/kinds/rules.ts"
import type { TreeNode } from "../../src/kinds/internal-types.ts"

const tree = (key: string) => {
  const found = builtinTree(key)
  if (found === undefined) throw new Error(key)
  return found
}

describe("built-in kind trees", () => {
  it("name each tree by id, catalog version and prefix, built once", () => {
    expect(tree("openapi 3.1")).toMatchObject({
      id: "openapi@3.1",
      family: "openapi",
      version: "oas3_1",
      prefix: "oas",
    })
    expect(tree("openapi 2.0")).toMatchObject({ id: "openapi@2.0", version: "oas2", revision: BUILTIN_REVISION })
    expect(tree("asyncapi 2.3")).toMatchObject({ id: "asyncapi@2.3", version: "async2", prefix: "asyncapi" })
    expect(tree("arazzo 1.0")).toMatchObject({ id: "arazzo@1.0", version: "arazzo1", prefix: "arazzo" })
    expect(tree("protoapi 0")).toMatchObject({ id: "protoapi@0", version: "protoapi", prefix: "proto" })
    expect(tree("openapi 3.1")).toBe(tree("openapi 3.1"))
    expect(builtinTree("json-schema draft7")).toBeUndefined()
    expect(kindRuleFor("unknown ")).toBeUndefined()
  })

  it("share the tree of the newest known minor for a later minor", () => {
    expect(tree("openapi 3")).toBe(tree("openapi 3.2"))
    expect(tree("asyncapi 2")).toBe(tree("asyncapi 2.6"))
    expect(tree("asyncapi 3.1")).toBe(tree("asyncapi 3.0"))
    expect(tree("arazzo 1")).toBe(tree("arazzo 1.1"))
    expect(kindRuleFor("openapi 3")).toBe(kindRuleFor("openapi 3.2"))
    expect(BUILTIN_TREES.size).toBe(20)
  })

  it("list every kind with the labels it can carry, reference kinds included", () => {
    const kinds = tree("openapi 3.1").kinds
    expect(kinds.get("oas:Operation")).toEqual(["Operation"])
    expect(kinds.get("oas:Schema")).toEqual(expect.arrayContaining(["Enum", "Field", "Type"]))
    expect(kinds.get("oas:Tag")).toEqual(["Service"])
    expect(kinds.get("oas:Reference")).toEqual(expect.arrayContaining(["Field", "Output"]))
    expect(tree("asyncapi 2.6").kinds.get("asyncapi:Message")).toEqual(expect.arrayContaining(["Input", "Output"]))
    // a kind reachable only through `select` (Arazzo's reusable objects)
    expect(tree("arazzo 1.1").kinds.has("arazzo:ReusableObject")).toBe(true)
    expect(tree("protoapi 0").kinds.has("proto:Reference")).toBe(false)
  })
})

describe("emitKinds", () => {
  it("writes children as path keys, `any` as `/*` and extension skipping as `/x-*`", () => {
    const root = tree("openapi 3.1").root
    const paths = root["/paths"]
    expect(paths?.kind).toBe("oas:Paths")
    expect(Object.hasOwn(paths ?? {}, "/x-*")).toBe(true)
    expect(paths?.["/x-*"]).toBeUndefined()
    expect(paths?.["/*"]?.kind).toBe("oas:PathItem")
    expect(paths?.["/*"]?.pathKey).toBe(true)
    expect(root.base).toBe(root)
    expect(root.props).toEqual({ name: "infoTitle", type: "none", required: "none", deprecated: false })
    expect(root.scope).toBe("inherit")
    expect(paths?.["/*"]?.scope).toBe("none")
  })

  it("carries `select` (emitted picks), `onArray` and the dynamic labels", () => {
    const channel = tree("asyncapi 2.6").root["/channels"]?.["/*"]
    const site = channel?.["/subscribe"]?.["/message"]
    expect(site?.select).toBeTypeOf("function")
    expect(picksOf(site ?? {})).toHaveLength(2)
    expect(site?.select?.({ oneOf: [] }, {})?.kind).toBe("")
    expect(site?.select?.({}, {})?.kind).toBe("asyncapi:Message")
    const payload = site?.select?.({}, {})?.["/payload"]
    expect(payload?.select?.({}, { schemaFormat: "application/vnd.apache.avro;version=1.9.0" })).toBeUndefined()
    const items = tree("openapi 3.0").root["/components"]?.["/schemas"]?.["/*"]?.["/items"]
    expect(items?.onArray?.kind).toBe("")
    expect(items?.dynamicLabels).toEqual({ enumLike: true, ioByScope: false, tagService: false })
    expect(picksOf({})).toEqual([])
  })

  it("emits a rule once, so shared and recursive positions stay shared", () => {
    const leaf = rule("x:Leaf", "unknown")
    const node = rule("x:Node", "unknown", { children: { a: leaf, b: leaf } })
    const emitted = emitKinds(node)
    expect(emitted["/a"]).toBe(emitted["/b"])
    expect(emitKinds(node)).toBe(emitted)
    const schema = tree("openapi 3.1").root["/components"]?.["/schemas"]?.["/*"]
    expect(schema?.["/properties"]?.["/*"]?.["/properties"]).toBe(schema?.["/properties"])
  })
})

describe("kindsOf and graphapiKinds", () => {
  it("lists the kinds of a hand-written tree", () => {
    const node: TreeNode = {
      kind: "x:A",
      labels: ["Api"],
      "/b": { kind: "x:B", deref: false },
      "/c": undefined,
      "/d": { "/e": { kind: "x:B", labels: ["Type"] } },
    }
    expect([...kindsOf(node, "x")]).toEqual([
      ["x:A", ["Api"]],
      ["x:Reference", []],
      ["x:B", ["Type"]],
    ])
  })

  it("builds the GraphAPI tree once", () => {
    const gql = graphapiKinds()
    expect(gql).toBe(graphapiKinds())
    expect(gql).toMatchObject({ id: "graphapi@1.0", family: "graphapi", version: "graphapi", prefix: "gql" })
    expect(gql.kinds.get("gql:Argument")).toEqual(["Field", "Input"])
    expect(gql.kinds.has("gql:Reference")).toBe(false)
    expect(gql.root["/components"]?.["/objects"]?.["/*"]?.["/methods"]?.["/*"]?.kind).toBe("gql:Field")
  })
})
