import type { ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { at, listing } from "./load.ts"
import { applyScope } from "../../src/model/crawl.ts"
import { arazzo1_0, jsonSchemaLoose, oas3_1 } from "../../src/model/formats.ts"
import { buildModel } from "../../src/model/model.ts"
import { Node } from "../../src/model/node.ts"
import { internals } from "../../src/model/registry.ts"
import { SCOPE_OP } from "../../src/kinds/index.ts"
import { treeFor, treeKey } from "../../src/model/trees.ts"

describe("scope operations", () => {
  it.each([
    [SCOPE_OP.inherit, [0, 1, 2, 3, 4, 5]],
    [SCOPE_OP.input, [1, 1, 1, 5, 5, 5]],
    [SCOPE_OP.output, [2, 2, 2, 4, 4, 4]],
    [SCOPE_OP.none, [0, 0, 0, 3, 3, 3]],
    [SCOPE_OP.invert, [3, 3, 3, 0, 0, 0]],
    [SCOPE_OP.flip, [0, 2, 1, 3, 5, 4]],
  ])("operation %i maps states 0–5 to %j", (op, next) => {
    expect([0, 1, 2, 3, 4, 5].map((state) => applyScope(op, state, undefined))).toEqual(next)
  })

  it("takes an AsyncAPI 3 operation's scope from its action", () => {
    expect(applyScope(SCOPE_OP.action, 0, { action: "receive" })).toBe(1)
    expect(applyScope(SCOPE_OP.action, 0, { action: "send" })).toBe(2)
    expect(applyScope(SCOPE_OP.action, 1, { action: "other" })).toBe(0)
    expect(applyScope(SCOPE_OP.action, 1, null)).toBe(0)
  })
})

describe("documents without a kind tree", () => {
  it.each([[{ $schema: "http://json-schema.org/draft-07/schema#", type: "object" }], [{ arazzo: "2.0.0" }], [42]])(
    "%j has an empty model",
    (doc) => {
      const model = buildModel(doc)
      const seen: ModelNode[] = []
      model.visit((node) => seen.push(node))
      expect(seen).toEqual([])
      model.visitRoot((node) => seen.push(node))
      expect(seen).toEqual([])
      expect(model.root()).toBeUndefined()
      model.visitRoot((node) => seen.push(node))
      expect(seen).toEqual([])
      expect(model.nodes("Api")).toEqual([])
      expect(model.references().all).toEqual([])
    },
  )

  it("uses the formats it is given", () => {
    expect(buildModel({ openapi: "3.1.0" }, [jsonSchemaLoose]).family).toBe("json-schema")
    expect(buildModel({ openapi: "3.1.0" }, [arazzo1_0]).root()?.kind).toBe("arazzo:Document")
    expect(buildModel({ openapi: "3.1.0" }, [jsonSchemaLoose]).root()).toBeUndefined()
    expect(buildModel({ openapi: "3.1.0" }, new Set([oas3_1])).root()?.kind).toBe("oas:Document")
    expect(treeKey([oas3_1])).toBe("openapi 3.1")
    expect(treeFor("openapi 9.9")).toBeUndefined()
    expect(treeFor("openapi 3.1")).toBe(treeFor("openapi 3.1"))
  })
})

describe("the crawl", () => {
  const doc = {
    openapi: "3.1.0",
    info: "not an object",
    paths: {
      "/a": {
        get: {
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    properties: {
                      tuple: { $ref: "#/x-tuple" },
                      text: { $ref: "#/x-text" },
                      odd: { $ref: "#/paths/~1a" },
                      ext: { $ref: "#/x-schema" },
                      bad: { $ref: "#/x-schema/%zz" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "x-tuple": [{ type: "string" }],
    "x-text": "plain",
    "x-schema": { type: "object", properties: { deep: { type: "string" } } },
  }
  const model = buildModel(doc)

  it("visits the document node alone without the crawl, and the crawl's document node after it", () => {
    const fresh = buildModel(doc)
    const roots: ModelNode[] = []
    fresh.visitRoot((node) => roots.push(node))
    expect(roots.map((node) => `${node.kind} ${node.path.join("/")}`)).toEqual(["oas:Document "])
    expect(roots[0]?.value).toBe(doc)
    // the index still crawls the whole document
    expect(fresh.nodes("oas:Operation")).toHaveLength(1)
    fresh.visitRoot((node) => roots.push(node))
    expect(roots[1]).toBe(fresh.root())
  })

  it("visits every node once in crawl order and replays the same order", () => {
    const first = listing(model)
    expect(listing(model)).toEqual(first)
    expect(first[0]).toBe("oas:Document - Api ")
    expect(first.join("\n")).not.toContain("/info")
  })

  it("visits the target of a reference to a position of another kind, or no position, with the site's rule", () => {
    const odd = at(
      model,
      "oas:Reference",
      "/paths/~1a/get/responses/200/content/application~1json/schema/properties/odd",
      "response",
    )
    const target = model.nodes("oas:Schema").find((node) => node.pointer() === "/paths/~1a")
    expect(target?.parent()).toBe(odd)
    expect(target?.canonical).toEqual([])
    const ext = at(model, "oas:Schema", "/x-schema", "response")
    expect(ext.canonical).toEqual([])
    expect(at(model, "oas:Schema", "/x-schema/properties/deep", "response").parent("Field")?.get("name")).toBe("ext")
  })

  it("leaves references to non-objects, arrays and undecodable pointers without a target", () => {
    for (const name of ["tuple", "text", "bad"]) {
      const node = at(
        model,
        "oas:Reference",
        `/paths/~1a/get/responses/200/content/application~1json/schema/properties/${name}`,
        "response",
      )
      expect(node.get("type")).toBeUndefined()
      expect(internals(node)?.node.target).toBeNull()
    }
  })

  it("keeps the written path, the key and parents of nodes", () => {
    const deep = at(model, "oas:Schema", "/x-schema/properties/deep", "response")
    expect(deep.path).toEqual(["x-schema", "properties", "deep"])
    expect(deep.path).toBe(deep.path)
    expect(deep.key).toBe("deep")
    expect(deep.parent("oas:Operation")?.pointer()).toBe("/paths/~1a/get")
    expect(deep.parent("Api")?.kind).toBe("oas:Document")
    expect(deep.parent("oas:Callback")).toBeUndefined()
    expect(model.root()?.parent()).toBeUndefined()
    expect(model.root()?.key).toBeUndefined()
    const node = internals(deep)?.node
    expect(node?.is("Field")).toBe(true)
    expect(node?.is("oas:Schema")).toBe(true)
    expect(node?.is("Type")).toBe(false)
    expect(node?.deref()).toBe(node)
  })

  it("shares the nodes of an object written at several positions (YAML aliases)", () => {
    const shared = { $ref: "#/components/schemas/S" }
    const plain = { type: "string" }
    const properties = { one: shared, two: shared, three: plain, four: plain }
    const aliased = buildModel({
      openapi: "3.0.0",
      paths: {
        "/a": { get: { responses: { "200": { content: { "application/json": { schema: { properties } } } } } } },
      },
      components: { schemas: { S: { type: "object" } } },
    })
    expect(aliased.nodes("oas:Reference").map((node) => node.pointer())).toEqual([
      "/paths/~1a/get/responses/200/content/application~1json/schema/properties/one",
    ])
    expect(aliased.nodes("Field").map((node) => node.get("name"))).toEqual(["one", "three"])
  })

  it("terminates on long and cyclic reference chains", () => {
    const schemas: Record<string, unknown> = {}
    for (let i = 0; i < 70; i++) schemas[`S${i}`] = { $ref: `#/components/schemas/S${i + 1}` }
    schemas["S70"] = { type: "string" }
    const long = buildModel({
      openapi: "3.0.0",
      paths: {
        "/": { get: { parameters: [{ name: "a", in: "query", schema: { $ref: "#/components/schemas/S0" } }] } },
      },
      components: { schemas },
    })
    const site = at(long, "oas:Reference", "/paths/~1/get/parameters/0/schema", "request")
    expect(internals(site)?.node.target).toBeNull()
    expect(at(long, "oas:Reference", "/components/schemas/S10").get("type")).toBe("string")
  })
})

describe("the registry", () => {
  it("only knows nodes of this package", () => {
    const model = buildModel({ openapi: "3.0.0" })
    const root = model.root()!
    expect(internals(root)?.node).toBeInstanceOf(Node)
    expect(internals({ ...root })).toBeUndefined()
    const stray = new Node({ property: () => undefined }, treeFor("openapi 3.0")!, {}, 0)
    expect(internals(stray)).toBeUndefined()
    expect(stray.get("name")).toBeUndefined()
    expect(stray.pointer()).toBe("")
  })
})
